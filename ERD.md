# Technical Design & ERD — TERATUR Backend

| Field | Value |
|---|---|
| **Judul** | TERATUR Backend — Technical Design & ERD (v1) |
| **Produk** | TERATUR (`teratur.id`) |
| **Dokumen** | ERD & Technical Design Backend (bukan implementasi frontend) |
| **Penulis** | Backend Engineering |
| **Tanggal** | 2026-12-08 |
| **Status** | Implemented (v1) |
| **Stack wajib** | Cloudflare Workers + Hono + Cloudflare D1 (SQLite) + Drizzle ORM + Zod + OpenAPI |
| **PRD** | [`backend/PRD.md`](./PRD.md) |

Dokumen ini adalah spesifikasi implementasi. Sumber kebenaran utama tetap **kode** di `backend/src/`; dokumen ini menjelaskan kontrak dan keputusan desain yang berlaku. Jika terjadi perbedaan, kode menang dan dokumen harus diperbarui.

---

## 1. Overview

Backend menyediakan REST JSON di bawah `/api/v1` (dengan alias `/api`) di atas **Cloudflare Workers + Hono + Cloudflare D1 (SQLite) + Drizzle ORM**. Setiap request tenant-scoped (`organizationId` di JWT + filter Drizzle wajib). Stok memakai **ledger append-only** (`stock_movements`) plus snapshot `inventory_balances`; penjualan `made_to_order`/`pre_order` meledakkan BOM dalam satu batch D1.

Client yang sudah ada (`frontend/src/api/client.ts`) memakai konfigurasi dari `frontend/src/utils/constants.ts`:

- `baseURL = "https://teratur-system-production.up.railway.app/api"` (hardcoded; belum memakai `VITE_API_URL`)
- `Authorization: Bearer` dari `localStorage.auth_token`
- Header `X-Outlet-Id` dari `localStorage.active_outlet_id`
- 401 → mencoba refresh token, lalu redirect `/login` bila gagal

**Keputusan base path:** server Hono (`src/worker.ts`) me-mount router di `/api/v1` serta alias `/api`. Dokumentasi OpenAPI tersedia di `/openapi.json`, dan health check di `/healthz` serta `/health`.

Load asumsi v1: ~100 org, 1–20 outlet, <50 kasir konkuren, POS p95 < 300 ms, dashboard p95 < 500 ms.

---

## 2. Background & Motivation

Backend diimplementasikan penuh di `backend/` dengan Workers + D1. UI web sudah ada (auth 3 langkah, master bahan/produk/inventory, persediaan transfer/opname/waste, pengeluaran, karyawan+shift, laporan, chat AI, profil). Aplikasi kasir (Flutter) juga sudah ada dengan mode offline terbatas.

Keputusan produk yang mengikat:

- Plan canonical: `free_trial`, `starter`, `growth`, `pro`, `business`.
- Timezone operasional `Asia/Makassar` (WITA, UTC+8).
- Money integer rupiah; qty dan unit cost memakai `REAL` (SQLite) untuk presisi pecahan.
- Stok tidak boleh negatif; COGS dari snapshot ledger.
- D1 tidak mendukung `SELECT ... FOR UPDATE`; konsistensi stok dijaga dengan **`db.batch()` atomik** (lihat §7.4).

---

## 3. Goals & Non-Goals

### 3.1 Goals teknis v1

1. Runtime Cloudflare Workers, TypeScript strict, npm.
2. Layering: route → middleware (requestId, auth, rbac, plan, outlet, idempotency) → service → repo Drizzle.
3. Schema lengkap (34 tabel) + migrasi drizzle-kit + seed demo multi-org.
4. Isolasi tenant teruji (test negatif: org A tidak baca org B).
5. POS + stok konsisten di bawah beban kasir konkuren (batch atomik).
6. Observability: logger JSON + `requestId`.
7. Kontrak error `{ error: { code, message, details? }, requestId }`.

### 3.2 Non-goals

NestJS, Prisma, session cookie sebagai auth primer, LLM production-grade, payment gateway, job queue berat, frontend.

---

## 4. Proposed Design

### 4.1 Runtime & tooling

| Item | Nilai |
|---|---|
| Runtime | Cloudflare Workers (`wrangler`, `nodejs_compat`), Node `>=22 <23` untuk tooling |
| Package manager | npm |
| Language | TypeScript 5.5+, `"strict": true` |
| HTTP | `hono@^4.13.23` |
| DB | Cloudflare D1 (SQLite) |
| ORM | `drizzle-orm@^0.33.0` + `drizzle-kit@^0.24.2` |
| Validasi & OpenAPI | `zod@^3.23.8` + `@asteasolutions/zod-to-openapi@^7.3.4` |
| ID | `crypto.randomUUID()`; `ulid@^2.3.0` tersedia untuk kebutuhan lain |
| JWT | `jose@^5.8.0` |
| Email | Mailjet REST API (`src/lib/mailer.ts`) |
| AI / RAG | External RAG service (`RAG_SERVICE_URL`) + fallback |
| Test | `vitest@^2.0.5` |
| Dev & Deploy | `wrangler dev`, `wrangler deploy` |

Scripts `package.json`:

```json
{
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc --noEmit",
    "db:generate": "tsx node_modules/drizzle-kit/bin.cjs generate",
    "db:migrate:local": "wrangler d1 migrations apply teratur-db --local",
    "db:migrate:remote": "wrangler d1 migrations apply teratur-db --remote",
    "db:studio": "tsx node_modules/drizzle-kit/bin.cjs studio",
    "test": "vitest run",
    "test-watch": "vitest",
    "test-coverage": "vitest run --coverage"
  }
}
```

Konfigurasi `wrangler.jsonc` & secrets (`.dev.vars` lokal / `wrangler secret put` produksi):

```
# Vars (wrangler.jsonc)
NODE_ENV=development
APP_TZ=Asia/Makassar
CORS_ORIGINS=http://localhost:5173
APP_URL=http://localhost:5173
MAIL_FROM_NAME=Teratur
SEED_DEMO=true
LOG_LEVEL=info

# Secrets (.dev.vars / wrangler secret)
JWT_ACCESS_SECRET=          (min 32 chars)
JWT_REFRESH_SECRET=
OTP_PEPPER=
MAILJET_API_KEY=
MAILJET_SECRET_KEY=
MAIL_FROM_EMAIL=
RAG_SERVICE_URL=
RAG_SERVICE_API_KEY=
```

Binding D1: `DB` → database `teratur-db`, `migrations_dir: "drizzle/migrations"`.

### 4.2 Folder structure

```
backend/
  package.json
  tsconfig.json
  drizzle.config.ts
  wrangler.jsonc
  .dev.vars.example
  .env.example                # legacy; tidak dipakai runtime Workers
  docker-compose.yml          # legacy PostgreSQL; tidak dipakai D1
  drizzle/
    migrations/
      0000_whole_red_wolf.sql
      meta/
  src/
    worker.ts                 # entrypoint Hono: middleware global + mount /api/v1 & /api
    config/
      constants.ts
    db/
      client.ts               # drizzle-orm/d1 + AsyncLocalStorage
      schema/
        index.ts              # re-export
        enums.ts
        identity.ts
        catalog.ts
        inventory.ts
        sales.ts
        expenses.ts
        staff.ts
        ops.ts
        ai.ts
      seed.ts
    middleware/
      requestId (inline di worker.ts)
      errorHandler.ts
      authenticate.ts
      requireOutlet.ts
      authorize.ts            # RBAC
      requirePlan.ts
      idempotency.ts
      rateLimit.ts            # tersedia, belum dipasang
    lib/
      logger.ts
      money.ts
      time.ts                 # WITA helpers (Intl)
      jwt.ts
      password.ts             # PBKDF2-SHA256
      otp.ts
      sku.ts
      documentNo.ts           # INV/, TRANSFERS/
      mailer.ts
      pagination.ts
    modules/
      auth/  me/  organizations/  outlets/  warehouses/  suppliers/
      ingredients/  products/  inventory/  transfers/  opnames/
      wastes/  sales/  pos/  expenses/  staff/  shifts/  payroll/
      dashboard/  reports/  billing/  ai/
    docs/
      openapi.ts
      zodOpenapi.ts
  tests/
    auth-plan.test.ts
    pos-idempotency.test.ts
    sales-stock.test.ts
    tenant-isolation.test.ts
```

Satu modul = `*.routes.ts` (wiring), `*.schemas.ts` (Zod), `*.service.ts` (aturan bisnis), `*.repo.ts` (SQL Drizzle). Tidak ada query di routes.

### 4.3 Layering & request lifecycle

Urutan middleware global di `src/worker.ts`:

1. `secureHeaders()`
2. `cors()` (origin allowlist dari `CORS_ORIGINS`)
3. Request ID & request-scoped D1 (`createDb(c.env.DB)` + `dbStorage.run`), header `x-request-id`
4. Health check (`/healthz`, `/health`)
5. OpenAPI (`/openapi.json`)
6. Router `/api/v1` (module routers)
7. Alias `/api`
8. 404 handler
9. `errorHandler` global (`HttpError`, `ZodError` → 400 `VALIDATION_ERROR`, sisanya 500)

Per route terproteksi:

`authenticate` → `requirePlan?` → `authorize(...)` / `authorizeStaff(...)` → `requireOutlet?` → `requireIdempotencyKey?` → controller → service → repo.

`authenticate` memverifikasi access JWT, lalu memuat user + membership + subscription ke `ctx`:

```ts
type RequestContext = {
  requestId: string;
  userId: string;
  organizationId: string;
  orgRole: 'owner' | 'admin' | 'staff';
  staffRole: StaffRole | null;
  staffId: string | null;
  outletIds: string[];           // yang diizinkan
  activeOutletId: string | null;  // dari X-Outlet-Id
  planCode: PlanCode;
  planStatus: 'trialing' | 'active' | 'expired';
};
```

Repo **wajib** menerima `organizationId` sebagai argumen pertama; dilarang baca `req` di repo.

### 4.4 Multi-tenant isolation

- Setiap tabel tenant-owned punya `organization_id text not null references organizations(id)`.
- Unique bisnis: `(organization_id, sku)`, `(organization_id, outlet_id, no_nota)`, dll.
- Index leading column: `organization_id`.
- `authenticate` gagal jika user `disabled` atau membership tidak ada.
- Write outlet-scoped: `activeOutletId` harus ∈ `outletIds` (owner/admin: semua outlet org; staff: outlet yang ditugaskan).
- Tes wajib: seed 2 org, request token A ke resource B → 404 (bukan 403) agar tidak enumeration.

Tidak memakai row-level security karena D1/SQLite tidak menyediakannya; isolasi ditegakkan di layer query.

---

## 5. Architecture diagrams

### 5.1 System context

```mermaid
flowchart LR
  FE["Frontend React\nconstants.ts → /api\nlocalStorage auth_token"]
  APK["APK Flutter (kasir)\n/api/v1\nshared_preferences + sqflite"]
  API["Hono on Cloudflare Workers\nsrc/worker.ts"]
  D1[("Cloudflare D1\nSQLite")]
  MAIL["Mailjet API"]
  RAG["External RAG service"]

  FE -->|HTTPS JSON| API
  APK -->|HTTPS JSON| API
  API --> D1
  API --> MAIL
  API --> RAG
```

### 5.2 Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant W as worker.ts
  participant A as authenticate
  participant Z as zod / service
  participant R as repo
  participant D as D1

  C->>W: HTTP /api/v1/...
  W->>W: secureHeaders, cors, requestId, createDb
  W->>A: Bearer token
  A->>D: load user, membership, staff, subscription
  A-->>W: ctx
  W->>Z: validate body/query
  Z->>R: business call (organizationId)
  R->>D: Drizzle query
  R-->>Z: rows
  Z-->>C: { data, requestId }
```

### 5.3 Sale → recipe explosion → stock movement

```mermaid
flowchart TD
  S["POST /api/v1/pos/sales"] --> I["requireIdempotencyKey"]
  I --> V["posSaleSchema.parse"]
  V --> L["salesService.createSale"]
  L --> P["load products + recipe_lines"]
  P --> K{"kind?"}
  K -->|made_to_order / pre_order| M["kurangi ingredient per resep"]
  K -->|finished_good| F["kurangi finished_good qty"]
  M --> B["db.batch(): insert sales + sale_items + inventory_balances + stock_movements + shift summary"]
  F --> B
  B --> N["generateDocumentNo → INV/YYYYMMDD/NNN"]
  N --> O["simpan response idempotency"]
  O --> C["201 { data, requestId }"]
```

### 5.4 ER diagram (inti)

```mermaid
erDiagram
  organizations ||--o{ organization_members : has
  organizations ||--o{ outlets : has
  organizations ||--o{ suppliers : has
  organizations ||--o{ ingredients : has
  organizations ||--o{ products : has
  organizations ||--|| subscriptions : has
  outlets ||--o{ warehouses : has
  products ||--o{ recipe_lines : has
  warehouses ||--o{ inventory_balances : stores
  warehouses ||--o{ stock_movements : logs
  sales ||--o{ sale_items : contains
  outlets ||--o{ sales : records
  outlets ||--o{ cash_shifts : opens
  staff ||--o{ cash_shifts : operates
  staff ||--o{ payroll_stubs : paid
  stock_transfers ||--o{ stock_transfer_lines : contains
```

---

## 6. Data model (Drizzle SQLite)

Total **34 tabel** di migrasi `drizzle/migrations/0000_whole_red_wolf.sql`, dikelompokkan per file schema:

| File | Jumlah | Tabel |
|---|---:|---|
| `identity.ts` | 11 | `users`, `organizations`, `organization_members`, `outlets`, `warehouses`, `subscriptions`, `notification_preferences`, `refresh_tokens`, `email_otps`, `password_reset_tokens`, `registrations` |
| `catalog.ts` | 4 | `suppliers`, `ingredients`, `products`, `recipe_lines` |
| `inventory.ts` | 6 | `inventory_balances`, `stock_movements`, `stock_transfers`, `stock_transfer_lines`, `stock_opnames`, `waste_logs` |
| `sales.ts` | 2 | `sales`, `sale_items` |
| `staff.ts` | 3 | `staff`, `cash_shifts`, `payroll_stubs` |
| `expenses.ts` | 1 | `expenses` |
| `ops.ts` | 5 | `idempotency_keys`, `audit_logs`, `export_jobs`, `daily_metrics`, `document_counters` |
| `ai.ts` | 2 | `ai_conversations`, `ai_messages` |

### 6.1 Konvensi SQLite/Drizzle

- Nama tabel `snake_case` jamak; kolom `snake_case`.
- PK `text('id').primaryKey().$defaultFn(() => crypto.randomUUID())`.
- Timestamp `integer(..., { mode: 'timestamp_ms' })`; tanggal bisnis (`date`, `joined_on`, `period_start`) disimpan sebagai `text` `YYYY-MM-DD`.
- Uang total → `integer` (rupiah utuh). Qty, unit cost, avg cost, rating, min stock → `real`.
- Boolean → `integer(..., { mode: 'boolean' })`.
- JSON → `text(..., { mode: 'json' }).$type<...>()`.
- Soft delete `deleted_at` hanya pada master (`outlets`, `suppliers`, `ingredients`, `products`, `staff`, `ai_conversations`). Ledger **tanpa** delete.
- Enum disimpan sebagai `text` dengan `{ enum: ... }`; nilai enum kanonik ada di `src/db/schema/enums.ts`.

### 6.2 Enums kanonik

`src/db/schema/enums.ts`:

```ts
export const userStatusEnum = ['pending', 'active', 'disabled'] as const;
export const planCodeEnum = ['free_trial', 'starter', 'growth', 'pro', 'business'] as const;
export const subscriptionStatusEnum = ['trialing', 'active', 'expired'] as const;
export const registerBusinessTypeEnum = ['restaurant', 'retail', 'service'] as const;
export const outletBusinessTypeEnum = [
  'coffee_bakery', 'restaurant', 'warung', 'retail', 'catering', 'food_manufacture',
] as const;
export const orgRoleEnum = ['owner', 'admin', 'staff'] as const;
export const staffRoleEnum = [
  'store_manager', 'head_barista', 'barista', 'cashier', 'cook', 'helper',
] as const;
export const employmentTypeEnum = ['full_time', 'part_time', 'contract'] as const;
export const ingredientCategoryEnum = [
  'dairy', 'coffee_bean', 'syrup', 'packaging', 'flavor_powder', 'other',
] as const;
export const productKindEnum = ['made_to_order', 'finished_good', 'pre_order'] as const;
export const stockItemTypeEnum = ['ingredient', 'finished_good'] as const;
export const movementTypeEnum = [
  'purchase_in', 'adjustment_in', 'adjustment_out', 'sale_out', 'sale_void_in',
  'transfer_out', 'transfer_in', 'opname', 'waste_out',
] as const;
export const transferStatusEnum = ['in_transit', 'completed', 'cancelled'] as const;
export const opnameStatusEnum = ['pending_review', 'approved', 'rejected'] as const;
export const wasteReasonEnum = ['expired', 'damaged', 'trial_fail', 'lost'] as const;
export const orderTypeEnum = ['dine_in', 'takeaway', 'delivery'] as const;
export const paymentMethodEnum = ['qris', 'cash', 'debit', 'bank_transfer'] as const;
export const saleStatusEnum = ['paid', 'pending', 'cancelled'] as const;
export const expenseCategoryEnum = [
  'raw_material', 'packaging', 'operational', 'salary', 'utilities',
  'equipment', 'transport', 'other',
] as const;
export const payStatusEnum = ['paid', 'unpaid', 'credit'] as const;
export const shiftNameEnum = ['morning', 'evening'] as const;
export const shiftStatusEnum = ['open', 'balanced', 'variance'] as const;
export const uomEnum = [
  'ml', 'gram', 'kg', 'pcs', 'liter', 'botol', 'karton', 'pouch', 'pack', 'orang', 'bulan',
] as const;
export const recipeComponentTypeEnum = ['ingredient', 'product'] as const;
export const otpPurposeEnum = ['register', 'email_change'] as const;
```

### 6.3 Identity (11 tabel)

- **users** — `full_name`, `email` (unique), `phone`, `password_hash` (PBKDF2), `avatar_url`, `job_title`, `status` (`pending|active|disabled`), `email_verified_at`.
- **organizations** — `name`, `country`, `province`, `city`, `register_business_type`, `accepted_terms_at`.
- **organization_members** — `organization_id`, `user_id`, `org_role` (`owner|admin|staff`), `default_outlet_id`; unique `(organization_id, user_id)`.
- **outlets** — `organization_id`, `name`, `business_type`, `address`, `city`, `phone`, `is_active`, `deleted_at`.
- **warehouses** — `organization_id`, `outlet_id`, `name`, `code`, `is_default`; unique `(organization_id, outlet_id, code)`.
- **subscriptions** — `organization_id` (unique), `plan_code`, `status`, `trial_ends_at`, `current_period_end`, `outlet_limit`.
- **notification_preferences** — `user_id` (PK), `low_stock`, `daily_report`, `new_transaction`, `unpaid_reminder`.
- **refresh_tokens** — `user_id`, `organization_id`, `token_hash` (unique), `expires_at`, `revoked_at`, `user_agent`, `ip`, `last_used_at`.
- **email_otps** — `email`, `user_id?`, `purpose`, `code_hash`, `attempts`, `max_attempts`, `locked_until`, `expires_at`, `consumed_at`, `last_sent_at`.
- **password_reset_tokens** — `user_id`, `token_hash` (unique), `expires_at`, `consumed_at`.
- **registrations** — `user_id`, `onboarding_token_hash`, `onboarding_expires_at`, `completed_at`.

### 6.4 Catalog (4 tabel)

- **suppliers** — `organization_id`, `name`, `phone`, `email`, `notes`, `is_active`, `deleted_at`.
- **ingredients** — `organization_id`, `sku`, `name`, `category`, `uom`, `purchase_price_idr` (integer, pembulatan UI), `last_purchase_unit_cost` (real presisi), `min_stock` (real), `lead_time_days`, `supplier_id`, `supplier_name`, `is_active`, `deleted_at`; unique `(organization_id, sku)`.
- **products** — `organization_id`, `sku`, `name`, `category`, `selling_price_idr`, `kind` (`made_to_order|finished_good|pre_order`), `is_active`, `deleted_at`; unique `(organization_id, sku)`.
- **recipe_lines** — `organization_id`, `product_id`, `component_type` (`ingredient|product`), `component_id`, `qty` (real), `sort_order`; unique `(product_id, component_type, component_id)`.

Catatan harga: `purchase_price_idr` integer per 1 UOM dasar adalah pembulatan untuk UI; HPP memakai `last_purchase_unit_cost` / `inventory_balances.avg_unit_cost` yang bertipe `real`.

### 6.5 Inventory (6 tabel)

- **inventory_balances** — `organization_id`, `outlet_id`, `warehouse_id`, `item_type`, `item_id`, `qty_on_hand` (real), `qty_reserved` (real), `avg_unit_cost` (real); unique `(warehouse_id, item_type, item_id)`; CHECK `qty_on_hand >= 0`, `qty_reserved >= 0`, `qty_on_hand >= qty_reserved`.
- **stock_movements** — append-only: `organization_id`, `outlet_id`, `warehouse_id`, `item_type`, `item_id`, `type`, `qty` (signed), `unit_cost`, `amount_idr`, `ref_type`, `ref_id`, `notes`, `actor_user_id`, `occurred_at`.
- **stock_transfers** — `no_transfer`, `from_warehouse_id`, `to_warehouse_id`, `status`, `actor_user_id`, `notes`, `completed_at`, `cancelled_at`; unique `(organization_id, no_transfer)`.
- **stock_transfer_lines** — `transfer_id`, `item_type`, `item_id`, `qty`, `uom`, `unit_cost`.
- **stock_opnames** — `outlet_id`, `warehouse_id`, `item_type`, `item_id`, `system_qty`, `physical_qty`, `variance_qty`, `uom`, `notes`, `status`, `actor_user_id`, `approved_by_user_id`, `decided_at`.
- **waste_logs** — `outlet_id`, `warehouse_id`, `item_type`, `item_id`, `qty`, `uom`, `reason`, `loss_idr`, `actor_user_id`.

### 6.6 Sales (2 tabel)

- **sales** — `organization_id`, `outlet_id`, `warehouse_id`, `no_nota`, `sold_at`, `cashier_user_id`, `cashier_staff_id?`, `cash_shift_id?`, `order_type`, `payment_method`, `customer_name`, `subtotal_idr`, `discount_idr`, `tax_idr`, `total_idr`, `cogs_idr`, `status`, `cancelled_at`, `cancelled_by_user_id`; unique `(organization_id, outlet_id, no_nota)`.
- **sale_items** — `sale_id`, `product_id`, `name_snapshot`, `qty` (real), `unit_price_idr`, `line_total_idr`, `unit_cogs_idr`, `line_cogs_idr`.

Tidak ada kolom `amount_received_idr` atau `change_idr` di server; uang diterima/kembalian adalah urusan klien/struk dan tidak dipersistensi.

### 6.7 Expenses (1 tabel)

- **expenses** — `outlet_id`, `date` (text), `name`, `category`, `qty`, `uom`, `unit_price_idr`, `total_idr`, `supplier_id?`, `supplier_name?`, `payment_method`, `pay_status`, `notes`, `counted_in_cogs`, `input_method`, `receipt_image_url`, `receipt_confidence`, `receipt_number`.

### 6.8 Staff (3 tabel)

- **staff** — `outlet_id`, `user_id?`, `name`, `staff_role`, `phone`, `email`, `employment_type`, `joined_on`, `base_salary_idr`, `allowance_idr`, `current_shift_label`, `rating_score`, `is_active`, `deleted_at`.
- **cash_shifts** — `outlet_id`, `staff_id`, `opened_by_user_id`, `shift_name`, `starting_cash_idr`, `cash_sales_idr`, `qris_sales_idr`, `actual_physical_cash_idr`, `difference_idr`, `notes`, `status`, `opened_at`, `closed_at`.
- **payroll_stubs** — `outlet_id`, `staff_id`, `period_start`, `period_end`, `base_salary_idr`, `bonus_idr`, `deductions_idr`, `total_net_idr`, `notes`.

### 6.9 Ops (5 tabel)

- **idempotency_keys** — `organization_id`, `user_id`, `method`, `path`, `key`, `request_hash`, `response_status`, `response_body`, `expires_at`; unique `(organization_id, user_id, method, path, key)`.
- **audit_logs** — `organization_id`, `actor_user_id`, `action`, `entity`, `entity_id`, `metadata` (json), `ip`, `request_id`.
- **export_jobs** — `organization_id`, `user_id`, `type`, `status`, `params` (json), `file_path`, `error`, `finished_at`.
- **daily_metrics** — `organization_id`, `outlet_id`, `date`, `omset_net_idr`, `omset_gross_idr`, `cogs_idr`, `opex_idr`, `waste_idr`, `trx_count`; unique `(outlet_id, date)`.
- **document_counters** — `organization_id`, `outlet_id`, `kind`, `yyyymmdd`, `last_value`; unique `(organization_id, outlet_id, kind, yyyymmdd)`.

### 6.10 AI (2 tabel)

- **ai_conversations** — `organization_id`, `user_id`, `deleted_at`.
- **ai_messages** — `conversation_id`, `role`, `text`, `suggestions` (json), `client_message_id`.

---

## 7. Money, stok, HPP

### 7.1 Money

| Konsep | Tipe | Contoh |
|---|---|---|
| Harga jual, total, gaji, loss, omset | `integer` rupiah | `28000` |
| Qty resep/stok | `real` | `180.0` ml |
| Unit cost / avg cost | `real` | `18.5` Rp/ml |
| `amount_idr` movement | `integer` (hasil pembulatan) | `3330` |

JSON API selalu mengirim number; tidak ada string desimal.

### 7.2 Weighted average

Saat `purchase_in` / `adjustment_in`:

```
newQty   = oldQty + qty
newAvg   = ((oldQty * oldAvg) + (qty * unitCost)) / newQty   // newQty > 0
```

Saat `sale_out` / `waste_out` / `transfer_out`: qty berkurang, `avg_unit_cost` **tidak berubah**. COGS dihitung dari avg cost saat transaksi.

### 7.3 HPP produk (preview)

`POST /api/v1/products/preview-hpp` menjumlahkan `recipe_lines.qty * avg_unit_cost` (atau `last_purchase_unit_cost` bila saldo belum ada) untuk semua komponen. Untuk `component_type = 'product'`, resep diekspansi rekursif.

### 7.4 Konkurensi stok

D1/SQLite tidak mendukung `SELECT ... FOR UPDATE`. Implementasi memakai **`db.batch()`** yang dieksekusi atomik oleh D1:

- `sales.service.ts` — insert header/items, update `inventory_balances`, insert `stock_movements`, update `cash_shifts` dalam satu batch.
- `inventory.service.ts`, `transfers.service.ts`, `opnames.service.ts`, `wastes.service.ts` — pola yang sama.
- Validasi ketersediaan (`qty_on_hand - qty_reserved`) dilakukan sebelum batch; CHECK constraint menjadi pengaman terakhir.
- Untuk kebutuhan yang membutuhkan transaksi multi-statement di luar request (seed), dipakai `db.transaction()`.

---

## 8. Auth design

### 8.1 Password

- Hash **PBKDF2-SHA256**, 100.000 iterasi, salt 16 byte, key 32 byte (`src/lib/password.ts`).
- Format tersimpan: `pbkdf2_sha256$iterations$saltHex$derivedHex`.
- Verifikasi memakai `crypto.subtle` + perbandingan timing-safe.
- Tidak memakai argon2/bcrypt (kompatibilitas Web Crypto di Workers).

### 8.2 JWT & refresh

- Access token: JWT HS256 (`jose`), payload `{ sub, org, role, sid, typ: 'access' }`, TTL **15 menit**.
- Refresh token: opaque random token, **disimpan ter-hash** di `refresh_tokens`; TTL 12 jam (default) atau 30 hari bila `rememberMe`.
- Onboarding token: JWT `typ: 'onboarding'`, TTL 15 menit.
- Endpoint: `POST /auth/refresh`, `POST /auth/logout`.

### 8.3 OTP

- Kode 6 digit, dikirim via Mailjet; disimpan sebagai hash (`code_hash`) dengan `OTP_PEPPER`.
- TTL 10 menit; maksimum 5 percobaan; lock 15 menit setelah melewati batas.
- Endpoint: `POST /auth/otp/verify`, `POST /auth/otp/resend`.

### 8.4 Forgot password

- `POST /auth/forgot-password` membuat token di `password_reset_tokens` (hash, TTL 10 menit) dan mengirim email.
- `POST /auth/reset-password` memverifikasi token lalu mengganti `password_hash`.

---

## 9. Error envelope, pagination, idempotency

### 9.1 Error

```json
{
  "error": { "code": "VALIDATION_ERROR", "message": "Data request tidak valid", "details": [] },
  "requestId": "…"
}
```

Status yang dipakai: `400` validasi/bisnis, `401` unauthenticated, `403` forbidden/plan, `404` not found, `409` konflik stok/idempotency, `500` internal. `422` dan `501` hanya untuk kasus khusus (roster/performance = 501).

### 9.2 Pagination

`paginationSchema`: `page ≥ 1` (default 1), `limit` 1–100 (default 20). Response: `{ data, meta: { page, limit, total }, requestId }`.

### 9.3 Idempotency

- Header `Idempotency-Key` wajib (UUID) pada `POST /pos/sales` dan `POST /transfers`.
- Scope: `organization_id + user_id + method + path + key`.
- Body di-hash SHA-256 (canonical JSON). Key sama + body sama → response tersimpan dikembalikan dengan header `X-Idempotent-Replay: true` dan status asli (201).
- Key sama + body beda → `409 IDEMPOTENCY_CONFLICT`.
- Record in-flight (`response_status = 0`) → `409 REQUEST_IN_PROGRESS`.
- TTL 24 jam.

---

## 10. Zod schemas (inti)

### Auth

```ts
registerStartSchema = z.object({
  fullName: z.string().min(1).max(120),
  email: z.string().email(),
  phone: z.string().min(11).max(20),
  password: z.string().min(8).max(128),
});

otpVerifySchema = z.object({
  registrationId: z.string().uuid(),
  otp: z.string().regex(/^\d{6}$/),
});

registerCompleteSchema = z.object({
  onboardingToken: z.string().min(1),
  businessName: z.string().min(1).max(160),
  businessType: z.enum(['restaurant', 'retail', 'service']),
  country: z.string().min(1).default('Indonesia'),
  province: z.string().min(1),
  city: z.string().min(1),
  plan: z.enum(['Teratur Free','Teratur Pro','free_trial','starter','growth','pro','business']),
  acceptedTerms: z.literal(true),
});

loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  rememberMe: z.boolean().default(false),
});
```

### POS

```ts
posSaleSchema = z.object({
  orderType: z.enum(['dine_in', 'takeaway', 'delivery']).default('dine_in'),
  paymentMethod: z.enum(['qris', 'cash', 'debit', 'bank_transfer']),
  discountIdr: z.number().int().min(0).default(0),
  taxIdr: z.number().int().min(0).default(0),
  customerName: z.string().max(120).optional(),
  cashierStaffId: z.string().uuid().optional(),
  items: z.array(z.object({
    productId: z.string().uuid(),
    qty: z.number().positive(),
    unitPriceIdr: z.number().int().min(0).optional(),
  })).min(1),
});
```

Override `unitPriceIdr` hanya diizinkan untuk `owner`, `admin`, atau `store_manager`.

---

## 11. REST API catalog

Semua path di bawah `/api/v1` (alias `/api`). Semua endpoint terproteksi memakai `Authorization: Bearer`; endpoint outlet-scoped memerlukan `X-Outlet-Id`.

### 11.1 Public / health

| Method | Path | Keterangan |
|---|---|---|
| GET | `/healthz`, `/health` | Health check |
| GET | `/openapi.json` | OpenAPI 3.1 |
| GET | `/api/v1/meta` | `{ timezone, currency, apiVersion }` |

### 11.2 Auth

| Method | Path |
|---|---|
| POST | `/auth/register` |
| POST | `/auth/otp/verify` |
| POST | `/auth/register/complete` |
| POST | `/auth/login` |
| POST | `/auth/refresh` |
| POST | `/auth/logout` |
| POST | `/auth/change-password` |
| POST | `/auth/otp/resend` |
| POST | `/auth/forgot-password` |
| POST | `/auth/reset-password` |

### 11.3 Me / org / outlets / warehouses / billing

| Method | Path |
|---|---|
| GET/PATCH | `/me` |
| PATCH | `/me/notification-preferences` |
| GET | `/me/sessions` |
| DELETE | `/me/sessions/:id` |
| POST | `/me/disable` |
| GET/PATCH | `/organizations/current` |
| GET/POST | `/outlets` |
| GET/PATCH | `/outlets/:id` |
| GET/POST | `/outlets/:outletId/warehouses` |
| PATCH | `/warehouses/:id` |
| GET | `/billing/subscription` |

### 11.4 Suppliers

| Method | Path |
|---|---|
| GET | `/suppliers` |
| GET | `/suppliers/:id` |
| POST | `/suppliers` |
| PATCH | `/suppliers/:id` |
| DELETE | `/suppliers/:id` |

### 11.5 Ingredients / products

| Method | Path |
|---|---|
| GET | `/ingredients` |
| GET | `/ingredients/:id` |
| POST | `/ingredients` |
| PATCH | `/ingredients/:id` |
| DELETE | `/ingredients/:id` |
| GET | `/products` |
| POST | `/products/preview-hpp` |
| GET | `/products/:id` |
| POST | `/products` |
| PATCH | `/products/:id` |
| DELETE | `/products/:id` |

### 11.6 Inventory

| Method | Path |
|---|---|
| GET | `/inventory` |
| POST | `/inventory/adjustments` |
| GET | `/inventory/:itemType/:itemId/movements` |

### 11.7 Transfers (Growth+)

| Method | Path |
|---|---|
| GET | `/transfers` |
| GET | `/transfers/:id` |
| POST | `/transfers` (Idempotency-Key) |
| POST | `/transfers/:id/receive` |
| POST | `/transfers/:id/cancel` |

### 11.8 Opname (Growth+)

| Method | Path |
|---|---|
| GET | `/opnames` |
| POST | `/opnames` |
| POST | `/opnames/:id/approve` |
| POST | `/opnames/:id/reject` |

### 11.9 Waste (Growth+)

| Method | Path |
|---|---|
| GET | `/wastes` |
| POST | `/wastes` |

### 11.10 POS / sales

| Method | Path |
|---|---|
| GET | `/pos/menu` |
| GET | `/pos/active-shift` |
| POST | `/pos/sales` (Idempotency-Key) |
| GET | `/pos/receipt/:id` |
| POST | `/sales` |
| GET | `/sales` |
| GET | `/sales/:id` |
| POST | `/sales/:id/cancel` |

### 11.11 Expenses

| Method | Path |
|---|---|
| GET | `/expenses/summary` |
| GET | `/expenses` |
| GET | `/expenses/:id` |
| POST | `/expenses` |
| PATCH | `/expenses/:id` |
| DELETE | `/expenses/:id` |

### 11.12 Staff / shifts / payroll

| Method | Path |
|---|---|
| GET | `/staff` |
| GET | `/staff/:id` |
| POST | `/staff` |
| PATCH | `/staff/:id` |
| DELETE | `/staff/:id` |
| GET | `/staff/roster` (501) |
| GET | `/staff/performance` (501) |
| GET | `/staff/payroll` (501, legacy stub) |
| GET | `/shifts/active` |
| GET | `/shifts` |
| POST | `/shifts/open` |
| POST | `/shifts/close` |
| POST | `/shifts/:id/close` |
| GET | `/payroll` |
| POST | `/payroll` |

Catatan: payroll sudah diimplementasikan di modul `/payroll`; stub `/staff/payroll` dipertahankan hanya untuk kompatibilitas dan mengembalikan 501.

### 11.13 Dashboard & reports

| Method | Path |
|---|---|
| GET | `/dashboard` |
| GET | `/reports/sales` |
| POST | `/reports/sales/export` |
| GET | `/reports/jobs/:jobId` |
| GET | `/reports/stock` |

### 11.14 AI

| Method | Path |
|---|---|
| POST | `/ai/chat` |
| GET | `/ai/conversations/:id` |
| POST | `/ai/conversations/:id/reset` |
| POST | `/ai/advisor` |
| GET | `/ai/context` |

### 11.15 Status codes ringkas

| Status | Pemakaian |
|---|---|
| 400 | validasi Zod, `INSUFFICIENT_STOCK` pada sale, outlet tidak diset |
| 401 | token tidak valid/expired |
| 403 | RBAC, plan gating |
| 404 | resource tidak ditemukan / cross-tenant |
| 409 | konflik stok pada adjustment/transfer/waste, idempotency |
| 500 | error tak terduga |
| 501 | `/staff/roster`, `/staff/performance`, `/staff/payroll` |

---

## 12. RBAC & plan middleware

- `authorize(...orgRoles)` untuk operasi owner/admin.
- `authorizeStaff([...staffRoles], { allowOwnerAdmin = true })` untuk operasi staff.
- `requirePlan(minPlan)` dengan level: `free_trial=0`, `starter=0`, `growth=1`, `pro=2`, `business=3`; status `expired` selalu ditolak.
- `requireOutlet` memastikan `X-Outlet-Id` ada dan termasuk outlet yang diizinkan.

**Known issue (perlu diperbaiki di kode, bukan dokumen):** `authorizeStaff` masih mendeklarasikan nama peran legacy `'manager' | 'cashier' | 'barista' | 'kitchen' | 'helper'`, sedangkan `staffRoleEnum` memakai `store_manager`, `head_barista`, `barista`, `cashier`, `cook`, `helper`. Akibatnya `store_manager`, `head_barista`, dan `cook` tidak cocok dengan daftar yang diizinkan. Sampai diperbaiki, gunakan `orgRole` owner/admin untuk operasi tersebut.

---

## 13. Timezone

- `APP_TZ` default `Asia/Makassar` (WITA, UTC+8, tanpa DST).
- Helper `src/lib/time.ts`: `getWitaDateString`, `formatWitaDisplay`, `isSameWitaDay`, `witaDayRangeToUtc`.
- Response menyertakan `soldAt` (ISO UTC) dan `soldAtDisplay` (format WITA).
- **Known issue:** filter daftar sales (`sales.repo.ts`) memakai `from`/`to` sebagai `T00:00:00.000Z`/`T23:59:59.999Z` (UTC), bukan rentang WITA. Perlu diselaraskan dengan `witaDayRangeToUtc`.

---

## 14. Migrations, seed, D1

`drizzle.config.ts`: schema `./src/db/schema/index.ts`, out `./drizzle/migrations`, `dialect: 'sqlite'`.

Alur:

```
ubah schema → npm run db:generate → review SQL
→ npm run db:migrate:local   (wrangler d1 migrations apply teratur-db --local)
→ npm run db:migrate:remote  (produksi)
```

Seed dijalankan oleh `src/db/seed.ts` saat `SEED_DEMO=true` dan database kosong. Seed membuat **4 organisasi demo, 8 outlet, 4 owner**:

| Organisasi | Outlet | Owner |
|---|---|---|
| Kopi Teratur | Kopi Teratur - Braga, Kopi Teratur - Dago | `owner1@teratur.id` |
| Seduh Selaras | Seduh Selaras - Senopati, Seduh Selaras - Kemang | `owner2@teratur.id` |
| Rasa Kembara | Rasa Kembara - Malioboro, Rasa Kembara - Prawirotaman | `owner3@teratur.id` |
| Nusa Rasa Hospitality | Nusa Rasa - Ubud, Nusa Rasa - Canggu | `owner4@teratur.id` |

Password semua akun demo: **`password123`** (di-hash PBKDF2). Semua organisasi memakai plan `pro`, `outletLimit = 10`.

`docker-compose.yml` dan `.env.example` adalah warisan desain PostgreSQL lama dan **tidak dipakai** oleh runtime Workers/D1.

---

## 15. Testing strategy

Vitest, file aktual di `backend/tests/`:

| File | Fokus |
|---|---|
| `auth-plan.test.ts` | registrasi, OTP, login, plan gating |
| `pos-idempotency.test.ts` | replay `Idempotency-Key`, konflik payload |
| `sales-stock.test.ts` | pemotongan stok, resep, COGS |
| `tenant-isolation.test.ts` | org A tidak bisa baca org B |

Tidak ada `setup.ts`/`helpers.ts` terpisah; helper didefinisikan per file. Test memakai D1 lokal (wrangler/vitest), bukan testcontainer PostgreSQL.

---

## 16. Observability

- Logger JSON kustom (`src/lib/logger.ts`), redaksi `authorization`, `cookie`, `password`, `token`, `refreshToken`, `accessToken`, `resetToken`, `otpCode`.
- Field: `level`, `msg`, `ts`, `requestId`, `userId`, `organizationId`, `route`, `status`, `ms`.
- `requestId` dikembalikan di header `x-request-id` dan body error.
- Tidak memakai `pino`.

---

## 17. Security & privacy

- Password PBKDF2-SHA256 100k; token refresh/OTP/reset disimpan sebagai hash.
- `secureHeaders()` global; CORS allowlist.
- Validasi Zod pada semua body/query.
- Parameterized query via Drizzle.
- Isolasi tenant di setiap query.
- Idempotency mencegah replay sale.
- **Known issue:** middleware `rateLimit.ts` tersedia tetapi belum dipasang di `worker.ts`; rate limit global/login/OTP belum aktif.

---

## 18. Rollout

1. `wrangler d1 migrations apply teratur-db --remote`.
2. Set secrets produksi (`wrangler secret put ...`).
3. `npm run deploy`.
4. Set `CORS_ORIGINS` ke domain frontend produksi.
5. Frontend saat ini hardcoded ke `https://teratur-system-production.up.railway.app/api`; jika domain berubah, ubah `frontend/src/utils/constants.ts`.

---

## 19. Alternatives considered

### Nest vs Hono

Hono dipilih karena ringan dan native untuk Workers; Nest terlalu berat dan tidak diperlukan.

### Prisma vs Drizzle

Drizzle dipilih karena dukungan D1/SQLite dan SQL eksplisit.

### Session cookie vs JWT

JWT + refresh token dipilih agar APK dan web memakai kontrak yang sama.

### Ledger only vs mutable on-hand

Ledger append-only + snapshot `inventory_balances` dipilih untuk auditability dan performa baca.

### WAC vs last purchase HPP

Weighted average cost dipilih agar HPP stabil terhadap fluktuasi pembelian.

---

## 20. Risks

| ID | Risiko | Mitigasi |
|---|---|---|
| R1 | D1 tidak punya row lock | `db.batch()` atomik + CHECK constraint |
| R2 | Oversell stok kasir paralel | validasi available + batch + constraint |
| R3 | Filter tanggal UTC vs WITA | perbaiki repo memakai `witaDayRangeToUtc` |
| R4 | Peran staff legacy vs enum | perbaiki `authorizeStaff` |
| R5 | Rate limit belum aktif | pasang `rateLimit` di `worker.ts` |
| R6 | Token APK di `shared_preferences` | pindah ke `flutter_secure_storage` atau dokumentasikan |
| R7 | 501 roster/performance mengecewakan UI | response terstruktur; FE tetap mock |

---

## 21. Key Decisions

1. **Stack Workers + Hono + D1 + Drizzle + Zod** — sesuai runtime produksi.
2. **Prefix `/api/v1` + alias `/api`** — kompatibilitas client.
3. **PBKDF2-SHA256 100k** — kompatibel Web Crypto di Workers.
4. **Money total `integer` rupiah; qty & unit cost `real`**.
5. **Idempotency berbasis header `Idempotency-Key`**, replay ditandai `X-Idempotent-Replay`.
6. **Nomor dokumen** `INV/YYYYMMDD/NNN` (sales) dan `TRANSFERS/YYYYMMDD/NNN` (transfer) dari `document_counters`.
7. **Seed multi-org** dengan password `password123`.
8. **Payroll di modul `/payroll`**; stub `/staff/payroll` = 501.

---

## 22. Open Questions

1. Apakah rate limit akan diaktifkan sebelum produksi?
2. Apakah `store_manager`/`head_barista`/`cook` akan dipetakan di `authorizeStaff`?
3. Apakah filter tanggal sales akan diubah ke WITA?
4. Apakah token APK akan dipindah ke secure storage?
5. Apakah `/staff/roster` dan `/staff/performance` tetap 501 untuk Phase 2?

---

## 23. References

- Produk: [`backend/PRD.md`](./PRD.md)
- Dokumen teknis gabungan: [`doctec.tex`](../doctec.tex)
- Schema: `backend/src/db/schema/*.ts`
- Migrasi: `backend/drizzle/migrations/0000_whole_red_wolf.sql`
- Runtime: `backend/src/worker.ts`
- OpenAPI: `backend/src/docs/openapi.ts`
- Test: `backend/tests/*.test.ts`

---

## PR Plan

### PR-01 — Scaffold runtime & health

- **Files:** `package.json`, `tsconfig.json`, `wrangler.jsonc`, `src/worker.ts`, `src/lib/logger.ts`, `src/middleware/errorHandler.ts`
- **Desc:** Hono app, secureHeaders/cors, requestId, `GET /healthz`, `GET /api/v1/meta`.

### PR-02 — Drizzle schema & migrasi awal

- **Files:** `src/db/schema/*.ts`, `drizzle/migrations/0000_whole_red_wolf.sql`, `drizzle.config.ts`
- **Desc:** 34 tabel SQLite, enum, index, CHECK constraint.

### PR-03 — Auth, OTP, JWT, seed demo

- **Files:** `src/modules/auth/*`, `src/lib/{jwt,password,otp,mailer}.ts`, `src/db/seed.ts`
- **Desc:** register 2 langkah, OTP, login, refresh, logout, reset password, seed multi-org.

### PR-04 — Org, outlet, warehouse, me, billing

- **Files:** `src/modules/{me,organizations,outlets,warehouses,billing}/*`
- **Desc:** profil, preferensi, sesi, outlet, gudang, entitlement plan.

### PR-05 — Catalog

- **Files:** `src/modules/{suppliers,ingredients,products}/*`
- **Desc:** CRUD supplier/bahan/produk, resep, preview HPP.

### PR-06 — Inventory

- **Files:** `src/modules/inventory/*`
- **Desc:** saldo stok, adjustment, riwayat movement.

### PR-07 — POS sales + idempotency

- **Files:** `src/modules/{pos,sales}/*`, `src/middleware/idempotency.ts`
- **Desc:** create sale, recipe explosion, batch stok, nomor nota, replay.

### PR-08 — Expenses + dashboard

- **Files:** `src/modules/{expenses,dashboard}/*`
- **Desc:** CRUD pengeluaran, KPI dashboard.

### PR-09 — Growth ops

- **Files:** `src/modules/{transfers,opnames,wastes}/*`
- **Desc:** transfer, opname approve/reject, waste.

### PR-10 — Staff & shifts & payroll

- **Files:** `src/modules/{staff,shifts,payroll}/*`
- **Desc:** CRUD staf, shift buka/tutup, payroll stub & modul payroll.

### PR-11 — Reports

- **Files:** `src/modules/reports/*`
- **Desc:** laporan sales/stock, export job, ROP gating.

### PR-12 — AI + hardening

- **Files:** `src/modules/ai/*`, `tests/*`
- **Desc:** chat/advisor/context, tenant isolation test, idempotency test.
