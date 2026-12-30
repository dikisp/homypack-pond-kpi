# Integrasi Telegram Bot + Cloudflare Workers + Firestore (Tanpa Firebase Cloud Functions / Spark Free)

Panduan resmi konfigurasi, keamanan, dan deployment fitur **Input Produksi via Telegram** untuk HOMYPACK ERP (`affiliate-kpi-7fc41`) agar berjalan **100% gratis tanpa upgrade ke Firebase Blaze / Cloud Functions**.

---

## 1. Arsitektur & Alur Data

```text
Telegram User
   │  (ketik /start, /input, /riwayat, /batal, /help)
   ▼
Telegram Bot API (Webhook + Header X-Telegram-Bot-Api-Secret-Token)
   │
   ▼
Cloudflare Worker (workers/telegram-bot)
   │  • Verifikasi WEBHOOK_SECRET & whitelist TELEGRAM_ALLOWED_IDS
   │  • Autentikasi Telegram User ID terhadap employees di Firestore
   │  • Simpan state wizard (/input) sementara di koleksi `telegram_sessions`
   │  • Hitung preview Total LC (1× / 2×) identik dengan pondPricing.ts
   │  • Setelah Konfirmasi: buat OAuth2 Service Account JWT via WebCrypto
   ▼
Cloud Firestore REST API
   │  • Simpan ke `pond_productions` (anti-duplikasi docId `tg_<idempotencyKey>`)
   │  • Catat audit trail ke `pond_audit_logs`
   ▼
Website HOMYPACK ──▶ Data langsung muncul real-time & KPI terbarui otomatis
```

---

## 2. Konfigurasi Telegram Bot (`@BotFather`)

1. Buka Telegram, cari **`@BotFather`** dan jalankan `/newbot`.
2. Beri nama bot (mis. `HOMYPACK Pond KPI Bot`) dan username (berakhiran `bot`).
3. Simpan **HTTP API Token** (`BOT_TOKEN`) — **jangan pernah simpan di frontend atau commit ke Git**.
4. (Opsional) Atur daftar perintah dengan `/setcommands`:
   ```text
   start - Cek akun & status otorisasi karyawan
   input - Input pekerjaan produksi pond baru
   riwayat - Lihat 10 riwayat produksi Anda
   batal - Batalkan input yang sedang berjalan
   help - Panduan cara penggunaan bot
   ```

### Perintah & Tombol Menu Bot yang Tersedia
Bot otomatis menampilkan **Tombol Menu Cepat** di bawah layar HP (`📝 Input Produksi`, `✅ Selesai Kerja`, `✏️ Revisi / Batalkan`, `📋 Riwayat Saya`, `❌ Batal`, `❓ Bantuan`):
- `/start` — Pendaftaran mandiri cukup ketik **Nama Karyawan** (1 Telegram ID = 1 karyawan, menunggu ACC 1 klik dari Owner di menu `/akun`).
- `/menu` — Memunculkan kembali tombol menu cepat di bawah layar Telegram.
- `/input` (`📝 Input Produksi`) — Wizard 7 langkah: Customer (Master / Internal HOMYPACK / Customer Baru) → Produk → UP (`1/2/3/4`) → Ukuran Atas → Ukuran Bawah (`sama` otomatis ikut atas) → Jumlah Lembar → Status (`Sedang Dikerjakan` / `Langsung Selesai`) → Preview + Konfirmasi. Juga mendukung format cepat 1 baris: `/input Customer | Produk | 12x20 | sama | 1100 | 2`.
- `/selesai` (`✅ Selesai Kerja`) — Pilih pekerjaan yang masih `Sedang Dikerjakan` / `Belum Dikerjakan` milik karyawan lalu tandai Selesai (+ isi hasil aktual & reject).
- `/revisi` (`✏️ Revisi / Batalkan`) — Revisi jumlah lembar, ukuran atas/bawah (`LC` dihitung ulang otomatis), UP, atau nama produk, maupun batalkan pekerjaan salah input (`cancelled` + audit log). Operator hanya bisa merevisi/membatalkan pekerjaan miliknya yang belum selesai; Owner bisa untuk semua pekerjaan aktif.
- `/riwayat` (`📋 Riwayat Saya`) — Lihat 10 pekerjaan terakhir karyawan.
- `/batal` (`❌ Batal`) — Batalkan proses input yang sedang berjalan.
- `/help` (`❓ Bantuan`) — Panduan penggunaan bot.

---

## 3. Otorisasi & Whitelist Karyawan di Website (1 ID = 1 Karyawan)

Bot tidak pernah memakai nama Telegram / `@username` sebagai identitas karyawan:

1. Karyawan membuka bot di Telegram, ketik `/start`, lalu ketik **Nama Karyawan** mereka. Bot mengikat 1 Telegram User ID hanya untuk 1 karyawan tersebut (status menunggu ACC).
2. **Owner / Admin** buka website HOMYPACK → **Pengaturan → Akun & Hak Akses** ([ManajemenAkun.tsx](file:///l:/PROJECTWEB/homypack-pond-kpi/src/pages/ManajemenAkun.tsx)) → klik tombol **Setujui Telegram** pada banner permintaan ACC.
3. Operator langsung bisa memakai `/input`, `/selesai`, dan `/riwayat`. Role `viewer` otomatis ditolak melakukan input produksi.

---

## 4. Deploy Cloudflare Worker (`workers/telegram-bot`)

Gunakan file `.json` Firebase Service Account yang sama dengan Worker Billing:

```powershell
cd l:\PROJECTWEB\homypack-pond-kpi\workers\telegram-bot
npm install
```

Pasang 4 Worker Secrets (tanpa Firebase Cloud Functions):

```powershell
# 1. Token Bot dari @BotFather
.\node_modules\.bin\wrangler.cmd secret put BOT_TOKEN

# 2. Random secret untuk validasi webhook (buat string acak 32+ karakter)
.\node_modules\.bin\wrangler.cmd secret put WEBHOOK_SECRET

# 3. Client Email & Private Key langsung dari JSON Service Account Firebase
$f = (Get-ChildItem "$HOME\Downloads\*affiliate-kpi*.json" | Select-Object -First 1).FullName
(Get-Content $f -Raw | ConvertFrom-Json).client_email | .\node_modules\.bin\wrangler.cmd secret put FIREBASE_CLIENT_EMAIL
(Get-Content $f -Raw | ConvertFrom-Json).private_key | .\node_modules\.bin\wrangler.cmd secret put FIREBASE_PRIVATE_KEY
```

Deploy Worker:

```powershell
.\node_modules\.bin\wrangler.cmd deploy
```

URL Worker akan muncul, misalnya: `https://homypack-telegram-bot-worker.homypack-bdg.workers.dev`.

---

## 5. Daftarkan Webhook Telegram

```powershell
curl.exe -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" `
  -H "Content-Type: application/json" `
  -d "{\"url\":\"https://homypack-telegram-bot-worker.homypack-bdg.workers.dev/webhook\",\"secret_token\":\"<WEBHOOK_SECRET>\"}"
```

Verifikasi webhook:
```powershell
curl.exe "https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo"
```

---

## 6. Logika Perhitungan & Struktur Data Firestore

Data masuk ke koleksi `pond_productions` dengan field identik input website:
- `employeeId`, `employeeName` (dari dokumen `employees` Firestore)
- `customerId`, `customerName`, `customerType` (dari dokumen `customers` aktif)
- `productName`, `topLength`, `topWidth`, `bottomLength`, `bottomWidth` (bawah kosong/`sama` → salin atas)
- `sheetQuantity`, `lcMultiplier` (`1` atau `2`), `totalLC` (`sheetQuantity × lcMultiplier`)
- `estimatedOutput`, `upCount`, `status: "in_progress"`, `sourceChannel: "telegram"`, `telegramUserId`, `telegramIdempotencyKey`
- `startTime`, `createdAt`, `updatedAt` dicatat dengan timestamp UTC/WIB konsisten.
