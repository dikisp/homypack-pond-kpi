# Dokumentasi Teknis — Customer Luar & WhatsApp Automatic Weekly Billing

Dokumen ini menjelaskan implementasi modul **Customer Luar & WhatsApp Automatic Weekly Billing** pada **HOMYPACK ERP — Modul KPI Produksi Mesin Pond**.

---

## 1. Aturan Bisnis Utama

- **Sistem harga:** Per Customer (`pricePer1000` = tarif Rp per 1.000 lembar, dengan `effectiveDate`). Tidak ada harga default otomatis.
- **Rumus perhitungan pond (`src/engine/pondPricing.ts` & `functions/src/pondPricing.ts`):**
  - Normalisasi orientasi ukuran atas & bawah: `12 × 20 cm` sama dengan `20 × 12 cm`.
  - Ukuran atas = bawah → `multiplier = 1`; berbeda → `multiplier = 2`.
  - `totalPondCount = quantity × multiplier`.
  - `billingQuantity = Math.ceil(totalPondCount / 1000) × 1000` (dibulatkan per item pekerjaan secara terpisah).
  - `totalPrice = (billingQuantity / 1000) × pricePer1000`.
- **Pekerjaan yang ditagihkan:** **Semua pekerjaan** customer luar (`customerType === 'external'`) dalam periode **Senin–Sabtu** (status `completed`, `in_progress`, `pending`, `cancelled`).
- **Status pekerjaan tidak diubah:** Pembuatan laporan atau invoice tidak pernah mengubah status pekerjaan di `pond_productions`.
- **Periode laporan:** Senin `00:00:00 WIB` sampai Sabtu `23:59:59 WIB` (`Asia/Jakarta`).
- **Jadwal pengiriman otomatis:** Setiap **Sabtu pukul 21:00 WIB** (`0 21 * * 6`, timezone `Asia/Jakarta`).
- **Provider WhatsApp:** Fonnte (`https://api.fonnte.com/send`).
- **Backend & Scheduler:** Firebase Cloud Functions v2 (`asia-southeast2`) + Firebase Cloud Scheduler.
- **Kondisi Aktivasi Awal:** `enabled = false`, `autoSendEnabled = false` di `billing_settings/global`. WhatsApp sungguhan tidak dikirim tanpa aktivasi Owner.

---

## 2. Struktur Lengkap Firestore

### 2.1 Koleksi Existing (Diperluas)

1. **`employees/{employeeId}`**
   - `name`, `email`, `username`, `authUid`, `role` (`owner | operator | viewer`), `isActive`, `phone`, `createdAt`
2. **`customers/{customerId}`** *(Master Data Customer & Harga Jasa Per Customer)*
   - `customerId` (string — sama dengan document ID)
   - `customerName` (string) & `name` (string — kompatibilitas modul lama)
   - `companyName` (string) & `company` (string)
   - `type` (`'internal' | 'external'`)
   - `phone` (string — nomor WhatsApp tujuan)
   - `address` (string)
   - `notes` (string)
   - `status` (`'active' | 'inactive'`)
   - `pricePer1000` (`number | null` — tarif jasa pond per 1.000 lembar, **tanpa default otomatis**)
   - `effectiveDate` (`string | null` — tanggal mulai berlaku `YYYY-MM-DD`)
   - `priceUpdatedAt`, `priceUpdatedBy`, `createdAt`, `updatedAt`
3. **`customer_price_history/{historyId}`** *(immutable)*
   - `customerId`, `customerName`, `previousPricePer1000`, `newPricePer1000`, `effectiveDate`, `changedBy`, `changedByName`, `changedAt`, `note`
3. **`pond_productions/{productionId}`**
   - Field existing + status `pending | in_progress | completed | cancelled`
   - Penanda penagihan (hanya diisi bila harga customer valid): `billedInvoiceId`, `billedPeriodKey`, `billedAt`
4. **`pond_audit_logs/{logId}`** *(immutable)*
5. **`kpi_targets/{targetId}`**

### 2.2 Koleksi Baru (Weekly Billing & WhatsApp)

6. **`weekly_invoices/{periodKey}`**
   - **Document ID / `periodKey`:** `${customerId}_${periodStart}_${periodEnd}` *(pencegahan duplikasi tingkat database)*
   - `invoiceNumber` (contoh: `INV-HP-20261221-CUS2`)
   - `customerId`, `customerName`, `companyName`, `customerPhone`
   - `periodStart` (`YYYY-MM-DD`, Senin), `periodEnd` (`YYYY-MM-DD`, Sabtu), `timezone` (`'Asia/Jakarta'`)
   - `items[]`: `{ productionId, productName, startTime, status, statusLabel, topLength, topWidth, bottomLength, bottomWidth, sheetQuantity, upCount, totalOutput, pondMultiplier, totalPondCount, billingQuantity, pricePer1000Snapshot, subtotal }`
   - `totalJobs`, `totalQuantity` (total lembar produksi), `totalOutput` (total hasil = `SUM(sheetQuantity × upCount)`), `totalPondCount`, `totalBillingQuantity`
   - `completedJobs`, `processingJobs`, `pendingJobs`, `cancelledJobs`
   - `hasValidPrice` (boolean), `needsReview` (boolean), `reviewReason` (`string | null`)
   - `pricePer1000Snapshot` (`number | null` — terkunci saat invoice dibuat; perubahan master harga nanti tidak mengubah invoice lama)
   - `totalInvoice` (`number | null`)
   - `paymentStatus` (`'unpaid' | 'dp' | 'paid'` — terpisah dari status WA)
   - `paidAmount`, `paymentNote`, `paymentUpdatedAt`
   - `whatsappStatus` (`'waiting' | 'sent' | 'failed'`)
   - `whatsappMessage` (pesan lengkap sesuai template)
   - `whatsappSentAt`, `lastApiResponse`
   - `createdAt`, `updatedAt`, `createdBy`, `updatedBy`
7. **`whatsapp_logs/{logId}`** *(immutable)*
   - `invoiceId`, `periodKey`, `invoiceNumber`, `customerId`, `customerName`, `phone`, `message`, `provider` (`'fonnte'`), `status` (`'waiting' | 'sent' | 'failed'`), `apiResponse`, `isSimulation` (boolean), `triggeredBy`, `createdAt`
8. **`billing_settings/global`**
   - `enabled` (`false` by default)
   - `autoSendEnabled` (`false` by default)
   - `provider` (`'fonnte'`)
   - `scheduleDay` (`'saturday'`), `scheduleHourWib` (`'21:00'`), `timezone` (`'Asia/Jakarta'`)
   - `updatedBy`, `updatedByName`, `updatedAt`
9. **`billing_audit_logs/{logId}`** *(immutable)*
   - `invoiceId`, `periodKey`, `customerId`, `customerName`, `action` (`create | regenerate | payment_update | whatsapp_send | whatsapp_retry | settings_update | customer_price_update`), `changedBy`, `changedByName`, `changedByRole`, `changedAt`, `previousData`, `updatedData`, `note`
10. **`admin_notifications/{notifId}`**
    - `type` (`'missing_price' | 'whatsapp_failed' | 'billing_info'`), `customerId`, `customerName`, `periodKey`, `title`, `message`, `resolved`, `createdAt`, `resolvedAt`

---

## 3. Setup & Dokumentasi Fonnte

1. Masuk ke dashboard **Fonnte** (`https://fonnte.com`), hubungkan nomor WhatsApp pengirim (device scan QR), dan salin **API Token** device Anda.
2. **Jangan menaruh token Fonnte di kode frontend (`.env` Vite / React).** Token disimpan di **Firebase Secret Manager** dan hanya dibaca oleh Cloud Functions (`functions/src/index.ts` → `fonnteTokenSecret`).
3. Simpan secret ke project Firebase:
   ```bash
   firebase functions:secrets:set FONNTE_TOKEN
   ```
   Tempel API Token Fonnte saat diminta.
4. Format request backend (`functions/src/fonnte.ts`):
   - Endpoint: `POST https://api.fonnte.com/send`
   - Header: `Authorization: <FONNTE_TOKEN>`
   - Body (`application/x-www-form-urlencoded`): `target=<628xxx>&message=<pesan>&countryCode=62`
5. Nomor HP customer (`0812...` / `62812...`) otomatis dinormalisasi ke format `628...` sebelum dikirim.
6. Selama `enabled = false`, gunakan tombol **🧪 Simulasi WA** di menu **Tagihan & WA Mingguan** untuk menguji log dan template pesan tanpa mengirim WhatsApp sungguhan.

---

## 4. Dokumentasi Firebase Cloud Scheduler

Fungsi terjadwal berada di `functions/src/index.ts` (`weeklyPondBillingScheduler`):

- **Schedule:** `0 21 * * 6` (Setiap Sabtu pukul 21:00)
- **Timezone:** `Asia/Jakarta` (WIB)
- **Region:** `asia-southeast2` (Jakarta)
- **Alur eksekusi:**
  1. Memeriksa `billing_settings/global`. Jika `enabled !== true` atau `autoSendEnabled !== true`, proses berhenti aman (tidak membuat/mengirim tagihan).
  2. Menghitung periode Senin–Sabtu pekan berjalan dalam `Asia/Jakarta`.
  3. Mengambil customer luar aktif dan seluruh pekerjaan `pond_productions` (`customerType == 'external'`) dalam rentang Senin `00:00 WIB` – Sabtu `23:59:59 WIB`.
  4. Customer tanpa pekerjaan dilewati.
  5. Menjalankan transaksi Firestore pada `weekly_invoices/{customerId}_{periodStart}_{periodEnd}` untuk mencegah duplikasi jika scheduler terpicu dua kali.
  6. Customer dengan harga valid: membuat invoice (snapshot harga), menandai pekerjaan `billedPeriodKey`, lalu mengirim WhatsApp lewat Fonnte dan menyimpan hasil ke `whatsapp_logs`.
  7. Customer tanpa harga valid: menandai `needsReview = true`, tidak menandai pekerjaan tertagih, membuat notifikasi di `admin_notifications`, dan tidak mengirim WhatsApp.

Untuk memantau log Scheduler & Functions di Firebase:
```bash
firebase functions:log --only weeklyPondBillingScheduler
```

---

## 5. Dokumentasi Deployment Firebase Lengkap

> **Catatan Firebase Plan:** Penggunaan **Firebase Cloud Functions v2**, **Cloud Scheduler**, dan request keluar ke API eksternal (`api.fonnte.com`) memerlukan project Firebase berada pada **Blaze Plan (Pay-as-you-go)**. Hosting + Firestore Rules/Indexes tetap berjalan di Spark maupun Blaze.

### Langkah 1 — Install & Build Frontend + Functions
```bash
npm install
npm run test
npm run lint
npm run build

npm --prefix functions install
npm --prefix functions run build
```

### Langkah 2 — Set Secret Fonnte (sekali, sebelum deploy functions)
```bash
firebase functions:secrets:set FONNTE_TOKEN
```

### Langkah 3 — Deploy Rules, Indexes, Hosting, dan Functions
```bash
# Deploy Firestore Rules & Indexes + Hosting
firebase deploy --only firestore:rules,firestore:indexes,hosting

# Deploy Cloud Functions & Cloud Scheduler (membutuhkan Blaze Plan)
firebase deploy --only functions

# Atau deploy seluruhnya sekaligus
firebase deploy
```

### Langkah 4 — Verifikasi & Aktivasi Owner
1. Buka aplikasi di Hosting URL (mis. `https://affiliate-kpi-7fc41.web.app`).
2. Login sebagai **Owner**.
3. Lengkapi data & harga per customer di **Master Customer Luar** (`/customers`) dan **Harga Jasa Per Customer** (`/harga-jasa`).
4. Buka **Tagihan & WA Mingguan** (`/billing`) → tab **🧪 Simulasi Pengujian Wajib** untuk verifikasi perhitungan.
5. Jika siap digunakan live di produksi, Owner mengaktifkan `enabled = true` dan `autoSendEnabled = true` melalui tombol aktivasi di halaman **Tagihan & WA Mingguan**.
