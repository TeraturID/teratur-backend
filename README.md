# Panduan Menjalankan Backend (Teratur)

Backend **TERATUR** adalah API berbasis **Hono** yang berjalan di **Cloudflare Workers** dengan database **Cloudflare D1** (SQLite) melalui **Drizzle ORM**. Backend menangani autentikasi multi-tenant, master data, inventori, penjualan/POS, pengeluaran, payroll, shift, laporan, dashboard, serta mengorkestrasi **AI Agents** bersama layanan FastAPI `teratur-ai`.

---

## 1. Prasyarat

- **Node.js** versi `>= 24` (lihat `package.json` → `engines`)
- **npm** (bawaan Node.js)
- Tidak perlu PostgreSQL. Database lokal D1 dijalankan otomatis oleh Wrangler di `.wrangler/state/v3/d1`.
- (Opsional) Python 3.11+ hanya bila ingin menjalankan layanan AI FastAPI `teratur-ai` untuk chat/OCR/draf formulir.

## 2. Instalasi Dependensi

```bash
cd teratur-backend
npm install
```

## 3. Konfigurasi Environment

Backend membaca konfigurasi dari **dua tempat**:

1. **Variabel non-secret** di `wrangler.jsonc` bagian `vars` (nilai produksi).
2. **Secret & override lokal** di file `.dev.vars` untuk `wrangler dev` (sudah di-gitignore). Untuk produksi gunakan `npx wrangler secret put <NAMA>`.

Salin template:

```bash
cp .dev.vars.example .dev.vars
```

Isi `.dev.vars` untuk lokal:

```env
JWT_ACCESS_SECRET=dummy_jwt_access_secret_minimal_32_karakter
JWT_REFRESH_SECRET=dummy_jwt_refresh_secret_minimal_32_karakter
OTP_PEPPER=dummy_otp_pepper_secret
MAILJET_API_KEY=dummy_mailjet_api_key
MAILJET_SECRET_KEY=dummy_mailjet_secret_key
MAIL_FROM_EMAIL=noreply@example.com
RAG_SERVICE_URL=https://dummy-rag-service.example.com
RAG_SERVICE_API_KEY=dummy_rag_service_api_key

# Layanan AI Agents (FastAPI di folder ../teratur-ai)
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_API_KEY=dev-teratur-ai-key

# Override lokal
NODE_ENV=development
SEED_DEMO=true
SEED_SECRET=dev-seed-secret-local
ENABLE_API_DOCS=true
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000
```

> **Penting**: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, dan `OTP_PEPPER` wajib diisi. Isi `.dev.vars` menimpa `vars` di `wrangler.jsonc`.

### Ringkasan variabel

| Variabel | Wajib | Keterangan |
|---|---|---|
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ya | Secret penandatanganan token (gunakan string acak panjang di produksi). |
| `OTP_PEPPER` | ya | Pepper hashing OTP. |
| `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAIL_FROM_EMAIL` | opsional | Pengiriman email via Mailjet. |
| `AI_SERVICE_URL` | opsional | Base URL FastAPI `teratur-ai`, mis. `http://localhost:8000` (tanpa `/v1`). Bila kosong/tidak dapat dihubungi, backend memakai fallback lokal (analisis & panduan; pembuatan draf butuh layanan AI). |
| `AI_SERVICE_API_KEY` | opsional | Harus sama dengan `AI_SERVICE_API_KEY` di `teratur-ai/.env`. Dikirim sebagai `Authorization: Bearer`. |
| `RAG_SERVICE_URL`, `RAG_SERVICE_API_KEY` | opsional | Layanan RAG eksternal lama untuk endpoint `/ai/advisor`; bila kosong/tidak tersedia, `/ai/advisor` memakai `teratur-ai` lalu fallback lokal. |
| `NODE_ENV` | ya | `development` untuk lokal; `production` memblokir endpoint seed. |
| `SEED_DEMO` + `SEED_SECRET` | opsional | Mengaktifkan `POST /api/v1/dev/seed` (hanya bila `SEED_DEMO=true`, `NODE_ENV !== 'production'`, dan header `x-seed-secret` cocok). |
| `ENABLE_API_DOCS` | opsional | `true` mengaktifkan `/docs` (Scalar) dan `/openapi.json`. Default produksi: `false`. |
| `CORS_ORIGINS` | ya | Origin frontend dipisah koma, mis. `http://localhost:5173,http://127.0.0.1:5173`. |
| `APP_TZ` | ya (default `Asia/Makassar`) | Zona waktu bisnis (WITA). |
| `APP_URL`, `MAIL_FROM_NAME`, `LOG_LEVEL` | opsional | Sesuai `wrangler.jsonc`. |

## 4. Database D1 & Migrasi

`wrangler.jsonc` sudah mendefinisikan binding `DB` dengan `database_name: "teratur-db"` dan `migrations_dir: "drizzle/migrations"`.

- **D1 lokal** (default untuk `wrangler dev`): terletak di `.wrangler/state/v3/d1`, tidak perlu membuat database di Cloudflare.

```bash
# Terapkan semua migrasi (termasuk tabel & kolom AI Agents) ke D1 lokal
npm run db:migrate:local
```

- **D1 remote/produksi**: buat database sekali, salin `database_id` hasilnya ke `wrangler.jsonc`, lalu terapkan migrasi:

```bash
npx wrangler d1 create teratur-db
npm run db:migrate:remote
```

Migrasi saat ini ada di `drizzle/migrations/`:
- `0000_whole_red_wolf.sql` — skema inti (organisasi, outlet, user, staf, bahan, produk, inventori, penjualan, pengeluaran, payroll, shift, dll.)
- `0001_daffy_beyonder.sql` — objek pendukung
- `0002_flat_mad_thinker.sql` — kolom metadata AI pada `ai_messages` (draf, sumber, meta, lampiran) untuk fitur AI Agents

## 5. Mengisi Data Demo (Seeding)

Seed dijalankan melalui endpoint khusus (bukan script terpisah) dan hanya aktif di non-produksi:

```powershell
# PowerShell
Invoke-RestMethod -Method Post `
  -Uri http://127.0.0.1:3000/api/v1/dev/seed `
  -Headers @{ 'x-seed-secret' = 'dev-seed-secret-local' }
```

```bash
# bash / curl
curl -X POST http://127.0.0.1:3000/api/v1/dev/seed \
  -H "x-seed-secret: dev-seed-secret-local"
```

- Respons 404 bila `SEED_DEMO` bukan `true` atau `NODE_ENV=production`.
- Respons 401 bila header `x-seed-secret` tidak sama dengan `SEED_SECRET`.
- Seed membuat 4 organisasi, 8 outlet, 4 owner organisasi, 8 owner outlet, dan 16 karyawan (kasir & barista per outlet), beserta bahan baku, menu dengan resep, penjualan, pengeluaran, shift, waste, opname, transfer, dan payroll awal.

## 6. Kredensial Login Akun Demo (Seed Data)

Seluruh akun menggunakan password seragam: `password123`.

### 6.1. Akun Pemilik Usaha / Owner Organisasi (4 Akun)

Setiap Owner Organisasi memiliki hak akses penuh ke seluruh outlet dalam organisasinya.

| No | Nama Owner | Email | Password | Role | Organisasi | Outlet yang Dimiliki |
|---|---|---|---|---|---|---|
| 1 | Budi Santoso | `owner1@teratur.id` | `password123` | `owner` | Kopi Teratur | • Kopi Teratur - Braga<br>• Kopi Teratur - Dago |
| 2 | Hendra Wijaya | `owner2@teratur.id` | `password123` | `owner` | Seduh Selaras | • Seduh Selaras - Senopati<br>• Seduh Selaras - Kemang |
| 3 | Anisa Rahmawati | `owner3@teratur.id` | `password123` | `owner` | Rasa Kembara | • Rasa Kembara - Malioboro<br>• Rasa Kembara - Prawirotaman |
| 4 | I Made Sukadana | `owner4@teratur.id` | `password123` | `owner` | Nusa Rasa Hospitality | • Nusa Rasa - Ubud<br>• Nusa Rasa - Canggu |

### 6.2. Akun Owner Tiap Outlet (8 Akun)

Setiap outlet juga memiliki akun Owner khusus dengan `defaultOutletId` yang langsung mengarah ke outlet masing-masing saat login.

| No | Organisasi | Outlet Default | Nama Owner Outlet | Email | Password | Role |
|---|---|---|---|---|---|---|
| 1 | Kopi Teratur | Kopi Teratur - Braga | Raka Pratama | `owner.braga@teratur.id` | `password123` | `owner` |
| 2 | Kopi Teratur | Kopi Teratur - Dago | Nadia Kusuma | `owner.dago@teratur.id` | `password123` | `owner` |
| 3 | Seduh Selaras | Seduh Selaras - Senopati | Rendra Mahendra | `owner.senopati@teratur.id` | `password123` | `owner` |
| 4 | Seduh Selaras | Seduh Selaras - Kemang | Clarissa Tan | `owner.kemang@teratur.id` | `password123` | `owner` |
| 5 | Rasa Kembara | Rasa Kembara - Malioboro | Bima Suryaputra | `owner.malioboro@teratur.id` | `password123` | `owner` |
| 6 | Rasa Kembara | Rasa Kembara - Prawirotaman | Sekar Ayu | `owner.prawirotaman@teratur.id` | `password123` | `owner` |
| 7 | Nusa Rasa Hospitality | Nusa Rasa - Ubud | Gede Mahesa | `owner.ubud@teratur.id` | `password123` | `owner` |
| 8 | Nusa Rasa Hospitality | Nusa Rasa - Canggu | Putu Arya | `owner.canggu@teratur.id` | `password123` | `owner` |

### 6.3. Akun Karyawan / Staff Operasional (16 Akun)

Setiap Karyawan ditugaskan secara spesifik pada 1 outlet (login dibatasi hanya untuk outlet penugasannya).

| No | Organisasi | Outlet Penugasan | Nama Karyawan | Email | Password | Peran / Jabatan | Shift |
|---|---|---|---|---|---|---|---|
| 1 | Kopi Teratur | Kopi Teratur - Braga | Agus Pratama | `kasir.braga@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 2 | Kopi Teratur | Kopi Teratur - Braga | Dewi Lestari | `barista.braga@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 3 | Kopi Teratur | Kopi Teratur - Dago | Fajar Hidayat | `kasir.dago@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 4 | Kopi Teratur | Kopi Teratur - Dago | Rina Anggraini | `barista.dago@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 5 | Seduh Selaras | Seduh Selaras - Senopati | Dimas Setiawan | `kasir.senopati@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 6 | Seduh Selaras | Seduh Selaras - Senopati | Maya Putri | `barista.senopati@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 7 | Seduh Selaras | Seduh Selaras - Kemang | Rizky Ramadhan | `kasir.kemang@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 8 | Seduh Selaras | Seduh Selaras - Kemang | Sarah Nabila | `barista.kemang@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 9 | Rasa Kembara | Rasa Kembara - Malioboro | Eko Prasetyo | `kasir.malioboro@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 10 | Rasa Kembara | Rasa Kembara - Malioboro | Sri Wahyuni | `barista.malioboro@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 11 | Rasa Kembara | Rasa Kembara - Prawirotaman | Bayu Nugroho | `kasir.prawirotaman@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 12 | Rasa Kembara | Rasa Kembara - Prawirotaman | Tari Wulandari | `barista.prawirotaman@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 13 | Nusa Rasa Hospitality | Nusa Rasa - Ubud | Wayan Darma | `kasir.ubud@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 14 | Nusa Rasa Hospitality | Nusa Rasa - Ubud | Ni Kadek Ayu | `barista.ubud@teratur.id` | `password123` | Barista (`barista`) | Sore |
| 15 | Nusa Rasa Hospitality | Nusa Rasa - Canggu | Ketut Adi | `kasir.canggu@teratur.id` | `password123` | Kasir (`cashier`) | Pagi |
| 16 | Nusa Rasa Hospitality | Nusa Rasa - Canggu | Ni Luh Putu | `barista.canggu@teratur.id` | `password123` | Barista (`barista`) | Sore |

### 6.4. Ringkasan Menu Tiap Outlet (Menu Berbeda per Outlet)

1. **Kopi Teratur - Braga (Bandung)**: Es Kopi Susu Braga (Rp 22.000), Braga Cold Brew Heritage 1L (Rp 85.000), Piccolo Heritage Braga (Rp 26.000), Croissant Butter Malabar (Rp 24.000), Toast Roti Srikaya Klasik (Rp 18.000)
2. **Kopi Teratur - Dago (Bandung)**: Dago Mountain Latte (Rp 28.000), Uji Matcha Espresso Dago (Rp 32.000), Iced Black Coffee Dago (Rp 20.000), Pain au Chocolat Dago (Rp 27.000), Salted Caramel Fudge Brownie (Rp 25.000)
3. **Seduh Selaras - Senopati (Jakarta)**: Spanish Latte Senopati (Rp 35.000), Salted Caramel Macchiato Senopati (Rp 38.000), Velvet Flat White Senopati (Rp 33.000), Truffle Mushroom Croissant (Rp 38.000), Cinnamon Roll Senopati Glaze (Rp 28.000)
4. **Seduh Selaras - Kemang (Jakarta)**: Kemang Oat Pandan Latte (Rp 36.000), Wild Berry Iced Tea Kemang (Rp 28.000), Earl Grey Milk Tea Macchiato (Rp 30.000), Strawberry Cream Cheese Danish (Rp 32.000), Truffle Parmesan Potato Wedges (Rp 30.000)
5. **Rasa Kembara - Malioboro (Yogyakarta)**: Kopi Joss Aren Merapi (Rp 18.000), Es Kopi Klepon Malioboro (Rp 22.000), Teh Tarik Malioboro Klasik (Rp 16.000), Bakpia Crispy Kacang Hijau (Rp 15.000), Singkong Keju Merekah Malioboro (Rp 14.000)
6. **Rasa Kembara - Prawirotaman (Yogyakarta)**: Manual Brew V60 Arabika Menoreh (Rp 25.000), Cascara Honey Sparkle Prawiro (Rp 22.000), Iced Hazelnut Menoreh Latte (Rp 26.000), Banana Bread Slice Prawirotaman (Rp 18.000), Almond Fruit Tart Prawirotaman (Rp 22.000)
7. **Nusa Rasa - Ubud (Bali)**: Golden Turmeric Botanical Latte (Rp 32.000), Coconut Cold Brew Kintamani (Rp 35.000), Butterfly Pea Flower Tea Ubud (Rp 24.000), Tropical Dragonfruit Chia Bowl (Rp 45.000), Ubud Avocado Sourdough Toast (Rp 40.000)
8. **Nusa Rasa - Canggu (Bali)**: Sea Salt Toffee Flat White Canggu (Rp 38.000), Canggu Iced Dark Chocolate 70% (Rp 34.000), Canggu Double Espresso on the Rock (Rp 26.000), Maple Glaze Butter Croffle (Rp 30.000), Smoked Beef Cream Cheese Bagel (Rp 48.000)

### 6.5. Contoh Login via cURL

```bash
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"owner1@teratur.id","password":"password123","rememberMe":false}'
```

Gunakan `data.accessToken` pada header `Authorization: Bearer <token>` untuk endpoint lain. Header `X-Outlet-Id` opsional; bila tidak dikirim, backend memakai outlet pertama yang diizinkan. Owner/admin boleh mengakses semua outlet organisasinya; staf terbatas pada outlet penugasan.

## 7. Menjalankan Server Backend

```bash
# Disarankan agar sesuai default frontend (http://localhost:3000/api)
npx wrangler dev --port 3000 --ip 127.0.0.1
```

atau `npm run dev` (port default Wrangler `8787`; sesuaikan `VITE_API_URL` frontend menjadi `http://localhost:8787/api` bila memakai perintah ini).

- Healthcheck: `GET http://127.0.0.1:3000/health` → `{"status":"ok",...}`
- Dokumentasi API (bila `ENABLE_API_DOCS=true`): `http://127.0.0.1:3000/docs` dan `/openapi.json`
- Base URL endpoint: `http://127.0.0.1:3000/api/v1` (alias `/api` juga tersedia)

### Integrasi dengan layanan AI FastAPI

1. Jalankan `teratur-ai` di `http://127.0.0.1:8000` (lihat `../teratur-ai/README.md`).
2. Pastikan `AI_SERVICE_URL=http://localhost:8000` dan `AI_SERVICE_API_KEY=dev-teratur-ai-key` ada di `.dev.vars`; samakan `AI_SERVICE_API_KEY` dengan `.env`/environment `teratur-ai`.
3. Tanpa `AI_API_KEY` di `teratur-ai`, layanan tetap jalan dalam mode fallback deterministik (parser 13 modul + RAG lokal). Tanpa layanan FastAPI sama sekali, backend memakai fallback lokal untuk analisis & panduan, tetapi tidak dapat membuat draf formulir.

### Endpoint AI Agents

Semua endpoint `/api/v1/ai/*` memerlukan login (`Authorization: Bearer`) dan lolos `authorizeStaff(['manager'])` — praktis hanya **owner/admin** (atau staf dengan peran `manager`) yang dapat mengakses.

| Method | Path | Body / Query | Fungsi |
|---|---|---|---|
| `POST` | `/api/v1/ai/chat` | `{conversationId?, message?, clientMessageId?, attachments?: [{type:'image', mimeType, dataBase64, fileName?}], history?, mode?}` — `message` atau `attachments` wajib (maks 4 gambar, 1–1.000.000 char base64) | Proxy ke `teratur-ai` `/v1/chat`, simpan percakapan & draf ke D1, saring draf sesuai hak akses/paket, kembalikan `{conversationId, message:{id, role, text, createdAt, suggestions, intent, module, drafts, sources, meta}}`. |
| `POST` | `/api/v1/ai/help` | `{question}` (1–1500) | RAG Pusat Bantuan via `/v1/help` + fallback panduan lokal. |
| `GET` | `/api/v1/ai/conversations/:id` | — | Riwayat percakapan & draf milik pengguna/organisasi. |
| `POST` | `/api/v1/ai/conversations/:id/reset` | — | Reset percakapan. |
| `POST` | `/api/v1/ai/advisor` | `{prompt, range: today|yesterday|week|month}` | Analisis bisnis (meneruskan ke `teratur-ai` `/v1/chat`, lalu RAG eksternal/lokal). |
| `GET` | `/api/v1/ai/context?range=week` | `range` | Konteks bisnis agregat untuk outlet aktif: `financials`, `lowStockItems`, `topProducts`, `topExpenseCategories`, `expensesByCategory`. |

Catatan penting:

- **Outlet aktif** ditentukan header `X-Outlet-Id` (lihat middleware `authenticate`). Mengganti header mengubah konteks bisnis, katalog gudang/staf, dan jawaban analisis AI.
- **Kuota harian AI** (pesan `role=user` per organisasi per hari WITA): `free_trial`/`starter` 20, `growth` 200, `pro` 1000, `business` 5000. Melebihi kuota → `403 AI_LIMIT_EXCEEDED`.
- **Draf tidak disimpan otomatis oleh backend.** Frontend menampilkan kartu draf editable; saat pengguna klik simpan (atau auto-save untuk draf lengkap & tidak ambigu), frontend memanggil endpoint modul existing (`/expenses`, `/products`, `/ingredients`, `/suppliers`, `/outlets/:id/warehouses`, `/inventory/adjustments`, `/wastes`, `/opnames`, `/transfers`, `/staff`, `/payroll`, `/shifts/open`, `/shifts/close`) lalu meng-invalidate cache React Query.
- **Kapabilitas** (`resolveCapabilities`) mencerminkan dekorator route aktual dan paket langganan; draf untuk modul yang tidak diizinkan dibuang dan pengguna diberi penjelasan.

## 8. Pengujian & Typecheck

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (unit & integration, termasuk ai-agents.test.ts)
npm run test-watch  # mode watch
```

## 9. Perintah Lain

| Perintah | Deskripsi |
|---|---|
| `npm run deploy` | Deploy Worker ke Cloudflare (`wrangler deploy`). |
| `npm run db:generate` | Membuat file migrasi baru dari perubahan skema Drizzle (`src/db/schema/`). |
| `npm run db:migrate:local` | Terapkan migrasi ke D1 lokal. |
| `npm run db:migrate:remote` | Terapkan migrasi ke D1 remote. |
| `npm run db:studio` | Buka Drizzle Studio. |
| `npm run stress:local` / `npm run adversarial:local` | Skrip uji beban/keamanan lokal (default base URL `http://127.0.0.1:8787`, bisa diubah via `--base-url`). |

## 10. Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| `no such table` / error D1 saat request | Belum migrasi D1 lokal. Jalankan `npm run db:migrate:local`, lalu restart/ulangi request. |
| `POST /dev/seed` → 404 | `SEED_DEMO` bukan `true` atau `NODE_ENV=production`. Set di `.dev.vars`. |
| `POST /dev/seed` → 401 | Header `x-seed-secret` tidak sama dengan `SEED_SECRET`. |
| Login gagal / belum ada akun | Jalankan seed terlebih dahulu. |
| Frontend gagal CORS | Tambahkan origin frontend ke `CORS_ORIGINS` di `.dev.vars`, mis. `http://localhost:5173`. |
| Chat AI tidak membuat draf | Pastikan `teratur-ai` berjalan di `AI_SERVICE_URL` dan `AI_SERVICE_API_KEY` sama; cek `GET /api/v1/ai/context` untuk memastikan konteks outlet. |
| Chat AI membalas panduan/analisis lokal | `teratur-ai` tidak dapat dihubungi sehingga backend memakai fallback lokalnya (metadata `meta.mode: "fallback"`, `degraded: true`). |
| `AI_LIMIT_EXCEEDED` | Kuota harian paket habis; tunggu hari berikutnya (WITA) atau upgrade paket. |
| `EADDRINUSE` port 3000 | Hentikan proses lain di port 3000 atau jalankan `npx wrangler dev --port <port-lain>`. |
