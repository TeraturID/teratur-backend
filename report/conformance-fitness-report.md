# Laporan Conformance Test & Fitness Function — `teratur-backend`

- **Tanggal Eksekusi:** 2026-12-30T08:30:47Z
- **Perintah:** `npm test && npm run typecheck` (`vitest run` + `tsc --noEmit`)
- **Runtime:** Node `v26.15.0` / Vitest `v2.1.9` / OpenAPI `3.1.0` (`src/docs/openapi.ts`)
- **Status Keseluruhan:** **LULUS (29/29 test passed pada 4 file, 0 failed)** & **Typecheck bersih (exit code 0)**

---

## 1. Ringkasan Seluruh Suite Test

| Kategori | File | Jumlah Test | Lulus | Gagal | Durasi |
|---|---|---:|---:|---:|---:|
| Unit Test | [tests/unit.test.ts](file:///home/muhammadawan46/teratur-backend/tests/unit.test.ts) | 14 | 14 | 0 | 446 ms |
| Integration Test | [tests/integration.test.ts](file:///home/muhammadawan46/teratur-backend/tests/integration.test.ts) | 5 | 5 | 0 | 1806 ms |
| Conformance Test | [tests/conformance.test.ts](file:///home/muhammadawan46/teratur-backend/tests/conformance.test.ts) | 4 | 4 | 0 | 988 ms |
| Fitness Function | [tests/fitness.test.ts](file:///home/muhammadawan46/teratur-backend/tests/fitness.test.ts) | 6 | 6 | 0 | — |
| **Total** | **4 file (+1 helper)** | **29** | **29** | **0** | **6.19 s** |

---

## 2. Rincian Conformance Test (`tests/conformance.test.ts`)

Menguji kesesuaian kontrak spesifikasi OpenAPI 3.1 di [src/docs/openapi.ts](file:///home/muhammadawan46/teratur-backend/src/docs/openapi.ts) terhadap runtime HTTP Worker ([src/worker.ts](file:///home/muhammadawan46/teratur-backend/src/worker.ts)):

1. **Validitas Dokumen OpenAPI 3.1 & Parity `/openapi.json`** — `generateOpenApiDocument()` menghasilkan OpenAPI `3.1.0` dengan `bearerAuth`, `ErrorResponse`, `SuccessEnvelope`, dan `HealthResponse`, serta endpoint `/openapi.json` (saat `ENABLE_API_DOCS="true"`) mengembalikan `paths` yang identik.
2. **Cakupan Modul & Security Scheme** — Memastikan route utama (`/healthz`, `/api/v1/auth/*`, `/api/v1/me`, `/api/v1/organizations/current`, `/api/v1/outlets`, `/api/v1/ingredients`, `/api/v1/products`, `/api/v1/inventory`, `/api/v1/sales`, `/api/v1/pos/menu`, `/api/v1/shifts`, `/api/v1/expenses`, `/api/v1/dashboard`, `/api/v1/reports/stock`, `/api/v1/ai/chat`, `/api/v1/ai/help`) tercantum dan seluruh endpoint terproteksi memiliki definisi `security`.
3. **Kontrak `ErrorResponse`** — Memastikan `401` (unauthorized), `400 VALIDATION_ERROR` (Zod + `details` array), `400 INVALID_JSON`, dan `404 NOT_FOUND` mengembalikan struktur `{ error: { code, message }, requestId }`.
4. **Kontrak `SuccessEnvelope` & `Idempotency-Key`** — Memastikan `GET /api/v1/meta` mengembalikan `{ data, requestId }` dan `POST /api/v1/sales` tanpa header `Idempotency-Key` ditolak dengan `400 IDEMPOTENCY_KEY_REQUIRED`.

---

## 3. Rincian Fitness Function (`tests/fitness.test.ts`)

Menguji batasan arsitektur, kompatibilitas Cloudflare Workers, dan keamanan konfigurasi produksi:

1. **Layering Routes** — Tidak ada file `*.routes.ts` yang mengimpor `db/client` atau `db/schema` secara langsung.
2. **Layering Repositories** — Tidak ada file `*.repo.ts` yang mengimpor `hono` atau HTTP middleware handler.
3. **Layering Libraries** — Tidak ada file di `src/lib/*` yang mengimpor `src/modules/*` (mencegah *circular/upward dependency*).
4. **Cloudflare Workers Runtime Compatibility** — File runtime di `src/` (selain CLI `db/migrate.ts` & `db/seed.ts`) bebas dari import `node:fs`, `node:sqlite`, maupun `express`.
5. **Production Config Safety** — [wrangler.jsonc](file:///home/muhammadawan46/teratur-backend/wrangler.jsonc) top-level `vars` memiliki `NODE_ENV="production"`, `SEED_DEMO="false"`, `ENABLE_API_DOCS="false"`, dan `compatibility_flags` menyertakan `nodejs_compat`.
6. **Migrations & Payload Budget** — Seluruh file SQL di `drizzle/migrations/` tidak kosong dan ukuran dokumen OpenAPI JSON di bawah `512 KB`.

---

## 4. Catatan Temuan Arsitektur

- Pada [outlets.repo.ts](file:///home/muhammadawan46/teratur-backend/src/modules/outlets/outlets.repo.ts#L4), `HttpError` diimpor dari `../../middleware/errorHandler.js` (bukan dari `../../lib/httpError.js` seperti modul lain). Secara fungsional sama karena `errorHandler.ts` me-re-export `HttpError`, namun sebaiknya disamakan mengimpor dari `src/lib/httpError.ts` agar layer repository tidak bergantung ke folder `middleware/`.
- Pada [src/docs/openapi.ts](file:///home/muhammadawan46/teratur-backend/src/docs/openapi.ts), path healthcheck yang didokumentasikan adalah `/healthz`, sedangkan [src/worker.ts](file:///home/muhammadawan46/teratur-backend/src/worker.ts) melayani `/healthz` dan `/health`.
