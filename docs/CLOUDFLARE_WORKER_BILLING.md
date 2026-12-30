# Cloudflare Worker — Billing & WhatsApp Mingguan (Tanpa Blaze)

Panduan menjalankan pengiriman invoice WhatsApp otomatis setiap **Sabtu pukul 21:00 WIB** menggunakan **Cloudflare Workers** (Gratis) + **Firebase Spark Plan** (Auth, Firestore, Hosting) + **Fonnte**.

---

## Arsitektur
- **Cron Trigger:** `0 14 * * 6` (`14:00 UTC = 21:00 WIB` setiap Sabtu) pada [wrangler.toml](file:///l:/PROJECTWEB/homypack-pond-kpi/workers/weekly-billing/wrangler.toml).
- **Firestore & Auth REST Client:** [firestoreRest.ts](file:///l:/PROJECTWEB/homypack-pond-kpi/workers/weekly-billing/src/firestoreRest.ts) menggunakan WebCrypto (`RS256` Service Account JWT) untuk mengakses Firestore REST API dan memverifikasi Firebase ID Token tanpa `firebase-admin`.
- **Fonnte API:** [fonnte.ts](file:///l:/PROJECTWEB/homypack-pond-kpi/workers/weekly-billing/src/fonnte.ts) mengirim pesan ke `https://api.fonnte.com/send`.
- **Kondisi Aman Awal:** Worker tetap memeriksa `billing_settings/global` (`enabled === true` dan `autoSendEnabled === true`) sebelum mengirim WhatsApp otomatis.

---

## Langkah Setup & Deploy Worker

### 1. Ambil Service Account Firebase
1. Buka **Firebase Console → Project Settings → Service accounts** pada project `affiliate-kpi-7fc41`.
2. Klik **Generate new private key** (unduh file JSON).
3. Catat nilai `client_email` dan `private_key` dari file JSON tersebut (jangan commit file JSON ke Git).

### 2. Login Cloudflare & Pasang Secrets
Masuk ke folder worker:

```powershell
cd workers\weekly-billing
npm install
npx wrangler login
```

Pasang secret satu per satu:

```powershell
npx wrangler secret put FIREBASE_CLIENT_EMAIL
npx wrangler secret put FIREBASE_PRIVATE_KEY
npx wrangler secret put FONNTE_TOKEN
npx wrangler secret put WORKER_ADMIN_SECRET
```

Catatan untuk `FIREBASE_PRIVATE_KEY`: tempel seluruh isi `private_key` termasuk baris `-----BEGIN PRIVATE KEY-----` dan `-----END PRIVATE KEY-----`.

### 3. Deploy Worker

```powershell
npx wrangler deploy
```

Setelah deploy, Cloudflare akan menampilkan URL Worker, misalnya:
`https://homypack-weekly-billing-worker.<subdomain>.workers.dev`

### 4. Hubungkan Tombol "Kirim Fonnte" di Aplikasi Web (Opsional)
Tambahkan URL Worker ke file `.env` frontend:

```env
VITE_BILLING_WORKER_URL=https://homypack-weekly-billing-worker.<subdomain>.workers.dev
```

Lalu build ulang frontend (`npm run build`). Saat tombol **Kirim Fonnte** diklik di `/billing`, aplikasi akan memanggil `POST <VITE_BILLING_WORKER_URL>/billing` dengan Firebase ID Token Owner yang sedang login.

---

## Endpoint HTTP Worker
- `GET /health` — cek status Worker & jadwal cron.
- `POST /billing` — header `Authorization: Bearer <Firebase ID Token Owner>` (atau `X-Worker-Secret: <WORKER_ADMIN_SECRET>`), body JSON:
  - `{"action": "generate", "periodStart": "2026-12-21", "periodEnd": "2026-12-26"}`
  - `{"action": "send_single", "invoiceId": "cus-a_2026-12-21_2026-12-26", "isRetry": false}`
  - `{"action": "run_scheduled"}` (simulasi manual jalankan alur scheduler).
