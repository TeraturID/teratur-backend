# Laporan Unit & Integration Test — `teratur-backend`

- **Tanggal Eksekusi:** 2026-12-30T08:24:51Z
- **Perintah:** `npm test && npm run typecheck` (`vitest run` + `tsc --noEmit`)
- **Runtime:** Node `v26.15.0` / Vitest `v2.1.9` / In-Memory SQLite D1 (`node:sqlite` + `drizzle/migrations`)
- **Status Keseluruhan:** **LULUS (19/19 test passed, 0 failed)** & **Typecheck bersih (exit code 0)**

---

## 1. Ringkasan Hasil

| Kategori | File | Jumlah Test | Lulus | Gagal | Durasi |
|---|---|---:|---:|---:|---:|
| Unit Test | [tests/unit.test.ts](file:///home/muhammadawan46/teratur-backend/tests/unit.test.ts) | 14 | 14 | 0 | 384 ms |
| Integration Test | [tests/integration.test.ts](file:///home/muhammadawan46/teratur-backend/tests/integration.test.ts) | 5 | 5 | 0 | 1186 ms |
| **Total** | **2 file (+1 helper)** | **19** | **19** | **0** | **3.96 s** |

Helper bersama: [tests/helpers/test-env.ts](file:///home/muhammadawan46/teratur-backend/tests/helpers/test-env.ts) (D1 in-memory SQLite shim, Drizzle migration runner, & tenant seeder).

---

## 2. Rincian Unit Test (`tests/unit.test.ts`)

1. **`src/lib` Utilities (9/9 lulus)**
   - `money`: `roundMoney` & `calculateWac` (perhitungan rata-rata tertimbang presisi 4 desimal, stok awal 0, & stok total <= 0).
   - `paginationSchema`: default `page=1, limit=20` dan validasi batas `min`/`max`.
   - `time`: `getWitaDateString`, `formatWitaDisplay`, & `isSameWitaDay` di timezone `Asia/Makassar`.
   - `timingSafeEqualString`: perbandingan constant-time untuk string sama, beda karakter, dan beda panjang.
   - `sku`: `generateProductSku` menghasilkan format `p-<INITIALS><2-digit>`.
   - `otp`: `generateOtpCode` 6 digit, `hashOtpCode` deterministik per email & pepper, `generateOpaqueToken` unik.
   - `password`: `hashPassword` & `verifyPassword` berbasis PBKDF2 SHA-256.
   - `jwt`: `generateAccessToken` & `verifyAccessToken` (validasi signature HS256 & penolakan secret/format salah).
   - `HttpError`: penyimpanan `statusCode`, `code`, `message`, dan `details`.

2. **Middleware (4/4 lulus)**
   - `botGuard`: memblokir crawler AI/scraper (`GPTBot`, dll. -> `403`) dan mengizinkan browser normal (`200`).
   - `rateLimit`: memilih binding `RL_API` / `RL_AUTH` sesuai path dan mengembalikan `429` + header `Retry-After: 60` saat limit tercapai.
   - `authorize` & `authorizeStaff`: pembatasan role organisasi (`owner`/`admin` vs `staff`) dan role staff (`cashier` vs `kitchen`).
   - `requirePlan`: menolak paket di bawah minimum (`403`) dan mengizinkan paket setara/lebih tinggi (`200`).

3. **AI Fallback Guides (1/1 lulus)**
   - `LOCAL_GUIDES`: struktur `id`, `title`, `keywords`, dan `content` tervalidasi.

---

## 3. Rincian Integration Test (`tests/integration.test.ts`)

Seluruh skenario dijalankan langsung terhadap Worker Hono (`src/worker.ts`) dan database SQLite D1 in-memory dengan migrasi Drizzle aktif:

1. **Health, Security Headers & Hardening** — `GET /health` (`200`, `x-robots-tag`, `x-request-id`), `GET /robots.txt` (`Disallow: /`), gating `/docs`, `/openapi.json`, `/api/v1/dev/seed` (`404` saat nonaktif, `/openapi.json` `200` saat `ENABLE_API_DOCS="true"`), penolakan JSON rusak (`400 INVALID_JSON`), dan body > 1 MB (`413`).
2. **Auth Flow** — `POST /api/v1/auth/login` (`200` + access/refresh token), `GET /api/v1/me` (`200` profil user), penolakan password salah (`401`), dan rotasi token via `POST /api/v1/auth/refresh` (`200`).
3. **Tenant Isolation (Multi-Tenant)** — Org B tidak melihat data bahan baku milik Org A (`GET /api/v1/ingredients` kosong) dan ditolak (`404`) saat mencoba `PATCH /api/v1/ingredients/:id` milik Org A.
4. **End-to-End Inventory, Shift, POS Sale (Idempotency), Cancel Sale, Report & Dashboard**:
   - Buat bahan baku (`POST /api/v1/ingredients` -> `201`) & tambah stok masuk 2000 ml (`POST /api/v1/inventory/adjustments` -> `201`).
   - Buat produk dengan resep 200 ml (`POST /api/v1/products` -> `201`) & buka shift (`POST /api/v1/shifts/open` -> `201`).
   - Buat transaksi POS 2 cup (`POST /api/v1/sales` dengan `Idempotency-Key` UUID -> `201`, total `44000`) + replay key yang sama mengembalikan transaksi identik tanpa memotong stok dua kali.
   - Verifikasi stok tersisa `1600` ml di `GET /api/v1/reports/stock`, list transaksi `GET /api/v1/sales`, pembatalan `POST /api/v1/sales/:id/cancel` mengembalikan stok ke `2000` ml, dan `GET /api/v1/dashboard` mengembalikan KPI (`200`).
5. **AI Agents (Fallback Lokal)** — `POST /api/v1/ai/help` dan `POST /api/v1/ai/chat` mengembalikan jawaban valid (`200`) menggunakan fallback lokal saat `RAG_SERVICE_URL` tidak diset.

---

## 4. Catatan Temuan Selama Pengujian

- Pada [products.repo.ts](file:///home/muhammadawan46/teratur-backend/src/modules/products/products.repo.ts#L96), `createWithRecipe` memanggil `data.sku.toUpperCase()`. Sementara di [products.schemas.ts](file:///home/muhammadawan46/teratur-backend/src/modules/products/products.schemas.ts#L12), field `sku` bersifat opsional (`sku: z.string().max(32).optional()`). Jika `sku` tidak dikirim pada `POST /api/v1/products`, request dapat menghasilkan `500` (`TypeError: Cannot read properties of undefined (reading 'toUpperCase')`).
