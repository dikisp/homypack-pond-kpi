# HOMYPACK ERP — Modul KPI Produksi Mesin Pond

Modul untuk **mencatat, memantau, dan mengukur produktivitas setiap karyawan
yang mengoperasikan mesin pond** (1 unit mesin, banyak operator).
Setiap operator memiliki akun login sendiri — seluruh aktivitas produksi
tercatat otomatis berdasarkan identitas akun yang sedang login.

**Stack:** React + TypeScript + Vite + Tailwind CSS + Firebase Authentication
+ Cloud Firestore + Firebase Hosting.

---

## 1. Langsung dicoba (Mode Demo)

Tanpa Firebase pun aplikasi langsung jalan. Data demo (karyawan, pelanggan,
±28 pekerjaan pond) tersimpan lokal di browser dan dibuat relatif terhadap
tanggal hari ini agar filter *Hari Ini / 7 Hari / Bulan Ini* langsung berisi data.

```bash
npm install
npm run dev        # http://localhost:5173
```

**Akun demo** (klik-untuk-masuk tersedia di halaman login):

| Role | Email | Username | Password |
|---|---|---|---|
| Owner / Admin | `owner@homypack.id` | `owner` | `owner123` |
| Operator | `andi@homypack.id` | `andi` | `operator123` |
| Operator | `budi@homypack.id` | `budi` | `operator123` |
| Operator | `sari@homypack.id` | `sari` | `operator123` |
| Operator (nonaktif — contoh) | `dedi@homypack.id` | `dedi` | `operator123` |
| Viewer | `viewer@homypack.id` | `viewer` | `viewer123` |

> Di halaman **Manajemen Akun** (login sebagai Owner) Anda dapat menonaktifkan
> akun Dedi, membuat akun baru, me-reset password, dll. Tombol
> **↺ Reset Data Demo** ada di Dashboard KPI.

Build produksi: `npm run build` → output di `dist/`.

---

## 2. Aktivasi Firebase (mode live)

Aplikasi **otomatis beralih ke Firebase** begitu `.env` terisi — tanpa
mengubah kode sama sekali (mode ditentukan di `src/firebase/config.ts`).

### Langkah 1 — Buat project Firebase
1. Firebase Console → *Add project* (mis. `homypack-erp`).
2. **Authentication** → *Sign-in method* → aktifkan **Email/Password**.
3. **Firestore Database** → *Create database* (production mode).
4. Project settings → *General* → *Your apps* → Web app (`</>`) → daftarkan
   aplikasi, salin `firebaseConfig`.

### Langkah 2 — Isi `.env`
Salin `.env.example` menjadi `.env` lalu isi:

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=homypack-erp.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=homypack-erp
VITE_FIREBASE_STORAGE_BUCKET=homypack-erp.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
```

Restart `npm run dev` setelah mengubah `.env`. Label mode di sidebar akan
berubah menjadi **Firebase Live (Firestore)**.

### Langkah 3 — Buat akun Owner pertama (satu kali, via Console)
Rules tidak memperbolehkan pembuatan Owner pertama dari aplikasi, jadi:

1. *Authentication → Users → Add user*: buat mis. `owner@homypack.id` +
   password, catat **UID**-nya.
2. *Firestore → Start collection* `employees`, buat dokumen dengan
   **Document ID = UID tersebut**, isi field:

```json
{
  "name": "Rizky Pratama",
  "email": "owner@homypack.id",
  "username": "owner",
  "authUid": "<UID di atas>",
  "role": "owner",
  "isActive": true,
  "phone": "0812-xxxx",
  "createdAt": "<timestamp server>"
}
```

3. Login sebagai Owner itu dari aplikasi → menu **Pengaturan → Akun & Hak Akses** untuk
   membuat akun operator/viewer lain (dibuat langsung di Firebase Auth
   melalui app sekunder, sesi Admin tidak terganti).

### Langkah 4 — Deploy Rules, Hosting & Functions

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # pilih project (mis. affiliate-kpi-7fc41)
firebase deploy --only firestore:rules,firestore:indexes
npm run build
firebase deploy --only hosting

# Untuk modul Billing WhatsApp Otomatis (Cloud Functions + Cloud Scheduler, butuh Blaze Plan):
npm --prefix functions install
npm --prefix functions run build
firebase functions:secrets:set FONNTE_TOKEN
firebase deploy --only functions
```

Lihat panduan teknis lengkap di [docs/BILLING_WHATSAPP_GUIDE.md](docs/BILLING_WHATSAPP_GUIDE.md).

Berkas `firebase.json` sudah berisi konfigurasi Hosting (`dist/`) + rewrite
SPA ke `index.html`. URL hosting akan berbentuk
`https://homypack-erp.web.app`.

> **Catatan keamanan:** `.env` berisi API key web Firebase (identitas aplikasi,
> bukan rahasia admin). Keamanan data dijaga oleh **Firestore Security Rules**
> (`firestore.rules` di repo ini). Jangan pernah menaruh kunci service-account
> di aplikasi web. File `.env` sudah masuk `.gitignore`.

---

## 3. Menghubungkan ke HOMYPACK ERP yang sudah berjalan

Modul ini sengaja dipisahkan (`src/engine/` = business logic, `src/pages/` =
UI) agar dapat dirangkai ke ERP lama:

- **Login terpusat sudah ada?** Ganti isi `login()`/`logout()` di
  `src/engine/AppContext.tsx` dengan pemanggilan auth ERP yang ada —
  halaman, KPI, dan form tidak perlu berubah. Bila ERP memakai project
  Firebase yang sama, cukup arahkan `.env` ke project tersebut.
- **Master Data Karyawan sudah ada?** Petakan field ERP Anda ke tipe
  `Employee` (`src/engine/types.ts`); koleksi yang dibaca aplikasi adalah
  `employees`, `customers`, `pond_productions`, `pond_audit_logs`,
  `kpi_targets`.
- **Master Customer:** koleksi `customers`. Pelanggan yang diinput manual
  oleh operator otomatis tersimpan ke master ini.
- Modul lain (produksi umum, inventory, dll.) tidak tersentuh sama sekali.

---

## 4. Struktur Firestore

```
employees/{employeeId}            # Master Data Karyawan + role + authUid
  name, email, username, role (owner|operator|viewer),
  authUid, isActive, phone, createdAt

pond_productions/{productionId}   # Satu pekerjaan pond
  employeeId, employeeName, productName,
  customerId?, customerName, customerType (internal|external),
  topLength, topWidth, bottomLength, bottomWidth,   # cm, atas ≠ bawah boleh
  upCount,                                          # 1–4 atau custom, dikoreksi operator
  sheetQuantity, estimatedOutput, actualOutput, rejectQuantity,
  startTime, endTime, status (pending|in_progress|completed|cancelled),
  notes, cancelReason?,
  billedInvoiceId?, billedPeriodKey?, billedAt?,
  createdBy, updatedBy, createdAt, updatedAt        # serverTimestamp()

pond_audit_logs/{logId}           # Jejak perubahan produksi (immutable)
  productionId, productionLabel, changedBy, changedByName, changedByRole,
  changedAt, action (create|update|complete|cancel|delete),
  previousData, updatedData, note

kpi_targets/{targetId}            # Diatur Owner (bukan asumsi sistem)
  scope ('global' | employeeId), period (daily|monthly),
  targetSheets, targetActualOutput, targetProductivityPerHour,
  maxRejectRate, updatedBy, updatedByName, updatedAt

customers/{customerId}            # Master Data Customer HOMYPACK & Harga Jasa
  customerId, customerName, name, type (internal|external),
  companyName?, company?, phone?, address?, notes?,
  status (active|inactive), unitPrice?, priceUpdatedAt?, priceUpdatedBy?,
  createdAt, updatedAt

weekly_invoices/{periodKey}       # Invoice mingguan (ID = customerId_periodStart_periodEnd)
  periodKey, invoiceNumber, customerId, customerName, customerPhone,
  periodStart, periodEnd, timezone, items[], totalJobs, totalQuantity, totalOutput,
  hasValidPrice, needsReview, unitPriceSnapshot, totalInvoice,
  paymentStatus (unpaid|dp|paid), whatsappStatus (waiting|sent|failed),
  whatsappMessage, lastApiResponse

whatsapp_logs/{logId}             # Log pengiriman Fonnte (immutable)
billing_settings/global           # Aktivasi Owner (enabled=false, autoSendEnabled=false)
billing_audit_logs/{logId}        # Audit log billing, harga, pembayaran, WA (immutable)
admin_notifications/{notifId}     # Notifikasi harga belum lengkap untuk Admin/Owner
```

Detail lengkap struktur Firestore, Fonnte, dan Cloud Scheduler tersedia di [docs/BILLING_WHATSAPP_GUIDE.md](docs/BILLING_WHATSAPP_GUIDE.md).

Di mode live, `startTime`/`endTime`/`createdAt` ditulis dengan
**`serverTimestamp()`** sehingga waktu tidak dapat dimanipulasi perangkat.

---

## 5. Rumus KPI (`src/engine/kpi.ts` — satu-satunya tempat perhitungan)

| Ukuran | Rumus |
|---|---|
| Estimasi hasil | `Jumlah lembar pond × Jumlah Up` |
| Reject Rate | `(Total Reject ÷ Total Hasil Aktual) × 100%` |
| Produktivitas per jam | `Total Hasil Aktual ÷ Total Jam Kerja Produksi` |

Rekap Dashboard Owner juga memecah pekerjaan per kategori **1 Up**, **2 Up**,
dan **3 Up+**, serta menyediakan rata-rata Up (terbobot lembar) dan jam kerja
per operator. **Penting:** tingkat kesulitan pekerjaan tidak disamakan —
jumlah Up, ukuran atas/bawah, dan durasi selalu disimpan agar Owner dapat
mengevaluasi produktivitas secara adil sebelum menyimpulkan kinerja operator.
Target KPI sepenuhnya diatur Owner di menu *Pengaturan → Target KPI*
(global atau per operator).

---

## 6. Hak Akses

| Kemampuan | Owner/Admin | Operator | Viewer |
|---|---|---|---|
| Login & sesi persisten (refresh tidak logout) | ✅ | ✅ | ✅ |
| Input pekerjaan pond | ✅ | ✅ (atas nama sendiri) | ❌ |
| Melihat riwayat produksi | Semua | Hanya milik sendiri | Semua (lihat) |
| Mengedit data | Semua | Hanya milik sendiri & masih berjalan | ❌ |
| Menyelesaikan pekerjaan (jam selesai otomatis) | ✅ | ✅ milik sendiri | ❌ |
| Membatalkan (dengan alasan) | ✅ | ✅ milik sendiri yang berjalan | ❌ |
| Menghapus data (konfirmasi ketik HAPUS) | ✅ khusus | ❌ | ❌ |
| Dashboard KPI semua karyawan + Laporan + Export CSV | ✅ | ❌ | ✅ |
| Dashboard Saya + target pribadi | ✅ | ✅ | ✅ (data sendiri) |
| Manajemen akun (buat/aktifkan/nonaktifkan/reset password) | ✅ | ❌ | ❌ |
| Pengaturan target KPI | ✅ | ❌ | ❌ |
| Audit log perubahan | ✅ | Hanya perubahannya sendiri (di detail) | ❌ |

Penegakan dilakukan **dua lapis**: guard route & tombol di frontend, serta
**Firestore Security Rules** di server (`firestore.rules`) — termasuk aturan
estimasi wajib = lembar × Up, operator tidak dapat menyentuh pekerjaan
Selesai, dan audit log yang immutable dari client.

---

## 7. Halaman Aplikasi

| Route | Halaman |
|---|---|
| `/login` | Login Karyawan (email/username + password, sesi persisten) |
| `/kpi` | Dashboard KPI Owner (statistik, grafik, tabel perbandingan operator) |
| `/dashboard` | Dashboard Operator (hari ini, target pribadi, riwayat saya) |
| `/input` | Input Produksi Pond (spesifikasi atas/bawah, 1–4/Custom Up, estimasi otomatis, jam mulai otomatis) |
| `/riwayat` | Riwayat Produksi (filter lengkap + pencarian + pagination 10/hal, detail, selesaikan, batalkan, hapus, audit trail) |
| `/laporan` | Laporan Kinerja Karyawan (per operator, Export CSV, Cetak, Audit Log) |
| `/customers` | Master Data Customer Luar (CRUD + Detail + Status Aktif/Nonaktif) |
| `/harga-jasa` | Harga Jasa Per Customer (Rp per hasil, tanpa default otomatis) |
| `/billing` | Tagihan & WA Mingguan Otomatis (Fonnte, Simulasi Uji, Status Bayar & WA, Audit Log) |
| `/akun` | Manajemen Akun Karyawan |
| `/target` | Pengaturan Target KPI |

Filter Riwayat & Laporan: Hari Ini · Kemarin · 7 Hari Terakhir · Bulan Ini ·
Bulan Sebelumnya · Custom tanggal · nama karyawan · nama produk · pelanggan ·
jenis (internal/eksternal) · status.

### Arsitektur singkat

```
src/
  engine/      types.ts · kpi.ts (semua rumus) · AppContext.tsx (auth+store+Firestore) · seed.ts (data demo)
  firebase/    config.ts (mode demo/firiebase dari .env)
  components/  Layout.tsx (sidebar+proteksi menu per role) · ui.tsx
  pages/       Login · OperatorDashboard · OwnerDashboard · InputProduksi
               Riwayat · LaporanKinerja · ManajemenAkun · PengaturanTarget
```

---

## 8. Checklist pengujian yang disarankan

1. Login sebagai **Andi** → Input pekerjaan 12×20 / 14×20, 2 Up, 1.000 lembar →
   estimasi harus **2.000 pcs**, dimulai (Sedang Dikerjakan).
2. Di Riwayat, klik **✓ Selesaikan**, isi aktual 1.980 & reject 20 → jam selesai
   tercatat, data terkunci untuk Andi.
3. Login sebagai **Owner** → Dashboard KPI berubah (total lembar/aktual/Up naik),
   Laporan Kinerja menampilkan Andi, Audit Log mencatat semua perubahan.
4. Login sebagai **Viewer** → menu Input/Manajemen hilang dan URL `/input`
   ditolak.
5. Nonaktifkan akun operator di Manajemen Akun → operator ybs tidak dapat login.
6. Refresh halaman di tengah sesi → tetap login (sesi persisten).
