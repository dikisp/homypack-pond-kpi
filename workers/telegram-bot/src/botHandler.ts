/**
 * HANDLER BOT TELEGRAM — KPI POND HOMYPACK
 * Fitur: /start (ketik nama, 1 ID = 1 karyawan), /input (interaktif + cepat 1 baris),
 * /selesai, /riwayat, /batal, /help + preview konfirmasi.
 */
import type { BackendBridge, BotSessionState, TelegramWorkerEnv } from './backendBridge.ts'
import {
  calculateTotalLC,
  fmtCountId,
  formatJakartaNow,
  parseDimensionInput,
  parseQuantityInput,
} from './pondLogic.ts'
import {
  escapeTelegramHtml,
  type InlineButton,
  type InlineKeyboardMarkup,
  type ReplyKeyboardMarkup,
  type TelegramClient,
} from './telegramApi.ts'

export interface TelegramUpdate {
  update_id: number
  message?: {
    message_id: number
    from?: { id: number; first_name?: string; username?: string; is_bot?: boolean }
    chat: { id: number; type: string }
    text?: string
  }
  callback_query?: {
    id: string
    from: { id: number; first_name?: string; username?: string }
    message?: { message_id: number; chat: { id: number } }
    data?: string
  }
}

const MAIN_REPLY_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [
    [{ text: '📝 Input Produksi' }, { text: '✅ Selesai Kerja' }],
    [{ text: '✏️ Revisi / Batalkan' }, { text: '📋 Riwayat Saya' }],
    [{ text: '❌ Batal' }, { text: '❓ Bantuan' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
}

const MENU_TEXT_TO_COMMAND: Record<string, string> = {
  '📝 input produksi': '/input',
  '✅ selesai kerja': '/selesai',
  '✏️ revisi / batalkan': '/revisi',
  '📋 riwayat saya': '/riwayat',
  '❌ batal': '/batal',
  '❓ bantuan': '/help',
}

const HELP_TEXT = [
  '<b>Panduan Bot KPI Pond HOMYPACK</b>',
  '',
  '<b>Tombol Menu / Perintah:</b>',
  '• <b>📝 Input Produksi</b> (/input) — Input pekerjaan baru (customer, produk, UP, ukuran, jumlah, status)',
  '• <b>✅ Selesai Kerja</b> (/selesai) — Tandai pekerjaan aktif menjadi Selesai + isi hasil aktual',
  '• <b>✏️ Revisi / Batalkan</b> (/revisi) — Ubah data atau batalkan pekerjaan yang salah input (selama belum Selesai)',
  '• <b>📋 Riwayat Saya</b> (/riwayat) — Lihat 10 riwayat pekerjaan Anda',
  '• <b>❌ Batal</b> (/batal) — Batalkan input/langkah yang sedang berlangsung',
  '• /menu — Tampilkan kembali tombol menu cepat di bawah layar',
  '• /start — Daftar pakai nama karyawan atau cek status akun (1 ID = 1 karyawan)',
  '',
  '<b>Format Cepat 1 Baris (opsional):</b>',
  '<code>/input Nama Customer | Nama Produk | 12x20 | 14x22 | 1100 | 2</code>',
  '<i>(Ketik "sama" untuk ukuran bawah jika sama dengan atas; kolom UP opsional)</i>',
  '',
  '<b>Aturan Perhitungan Total LC:</b>',
  '• Ukuran atas = ukuran bawah (12x20 = 20x12) → <b>1x</b>',
  '• Ukuran atas != ukuran bawah → <b>2x</b>',
  '• Jika ukuran bawah sama/kosong, otomatis mengikuti ukuran atas.',
].join('\n')

function isAllowedInWorkerWhitelist(env: TelegramWorkerEnv, tgUserId: string): boolean {
  const raw = String(env.TELEGRAM_ALLOWED_IDS ?? '').trim()
  if (!raw) return true
  const allowSet = new Set(
    raw
      .split(',')
      .map((s) => s.replace(/\D/g, ''))
      .filter(Boolean),
  )
  return allowSet.has(tgUserId)
}

function makeDraftId(_tgUserId: string, updateId: number): string {
  return `${updateId.toString(36)}_${Date.now().toString(36).slice(-4)}`
}

function resolveCallbackIndex(raw: string, list?: string[]): string {
  if (raw.startsWith('#')) {
    const idx = Number(raw.slice(1))
    return Number.isInteger(idx) && idx >= 0 && list && idx < list.length ? list[idx] : ''
  }
  return raw
}

function parseActualAndReject(raw: string): { actual: number; reject: number } | null {
  const parts = String(raw ?? '')
    .trim()
    .split(/[\s,;/|]+/)
    .filter(Boolean)
  if (parts.length === 0 || parts.length > 2) return null
  const a = Number(parts[0].replace(/\./g, ''))
  const r = parts[1] !== undefined ? Number(parts[1].replace(/\./g, '')) : 0
  if (!Number.isFinite(a) || a < 0 || !Number.isFinite(r) || r < 0) return null
  return { actual: Math.round(a), reject: Math.round(r) }
}

function buildUpKeyboard(draftId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [1, 2, 3, 4].map((n) => ({ text: `UP ${n}`, callback_data: `up:${draftId}:${n}` })),
      [{ text: 'Batal', callback_data: `cancel:${draftId}` }],
    ],
  }
}

function buildStatusKeyboard(draftId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: 'Sedang Dikerjakan', callback_data: `st:${draftId}:in_progress` },
        { text: 'Langsung Selesai', callback_data: `st:${draftId}:completed` },
      ],
      [{ text: 'Batal', callback_data: `cancel:${draftId}` }],
    ],
  }
}

function buildPreviewMessage(
  empName: string,
  session: BotSessionState,
): { text: string; markup: InlineKeyboardMarkup } {
  const topL = session.topLength ?? 0
  const topW = session.topWidth ?? 0
  const botL = session.bottomLength ?? topL
  const botW = session.bottomWidth ?? topW
  const up = Math.max(1, session.upCount ?? 1)
  const qty = session.sheetQuantity ?? 0
  const est = Math.round(qty * up)
  const lc = calculateTotalLC(qty, topL, topW, botL, botW)
  const wibTime = formatJakartaNow()
  const isDone = session.status === 'completed'

  const lines = [
    '<b>PREVIEW INPUT PRODUKSI HOMYPACK</b>',
    '',
    `<b>Operator:</b> ${escapeTelegramHtml(empName)}`,
    `<b>Tanggal (WIB):</b> ${escapeTelegramHtml(wibTime)}`,
    `<b>Customer:</b> ${escapeTelegramHtml(session.customerName ?? '-')} (${session.customerType === 'internal' ? 'Internal' : 'Eksternal'})`,
    `<b>Produk:</b> ${escapeTelegramHtml(session.productName ?? '-')}`,
    `<b>UP:</b> ${up} naik per lembar`,
    `<b>Ukuran Atas:</b> ${topL} x ${topW} cm`,
    `<b>Ukuran Bawah:</b> ${botL} x ${botW} cm`,
    `<b>Pengali Pond:</b> ${lc.multiplier}x`,
    `<b>Jumlah Produksi:</b> ${fmtCountId(qty)} lembar (Est: ${fmtCountId(est)} pcs)`,
    `<b>Total LC:</b> <b>${fmtCountId(lc.totalLC)} LC</b>`,
    `<b>Status Awal:</b> ${isDone ? 'Selesai' : 'Sedang Dikerjakan'}`,
  ]
  if (isDone) {
    lines.push(
      `<b>Hasil Aktual / Reject:</b> ${fmtCountId(session.actualOutput ?? est)} pcs / ${fmtCountId(session.rejectQuantity ?? 0)} reject`,
    )
  }
  lines.push('', 'Pastikan seluruh data benar sebelum menyimpan ke sistem:')

  return {
    text: lines.join('\n'),
    markup: {
      inline_keyboard: [
        [
          { text: 'Konfirmasi & Simpan', callback_data: `confirm:${session.draftId}` },
          { text: 'Batal', callback_data: `cancel:${session.draftId}` },
        ],
      ],
    },
  }
}

async function promptCustomerStep(
  bridge: BackendBridge,
  telegram: TelegramClient,
  chatId: number,
  tgUserId: string,
  session: BotSessionState,
  query?: string,
) {
  const customers = await bridge.listCustomers(tgUserId, query)
  const shown = customers.slice(0, 8)
  await bridge.setSession(tgUserId, {
    ...session,
    pendingCustomerIds: shown.map((c) => c.id),
  })
  const rows: InlineButton[][] = []
  for (let i = 0; i < shown.length; i += 2) {
    const pair = shown.slice(i, i + 2).map((c, offset) => ({
      text: `${c.customerName} (${c.type === 'internal' ? 'Int' : 'Ext'})`.slice(0, 60),
      callback_data: `cust:${session.draftId}:#${i + offset}`,
    }))
    rows.push(pair)
  }
  rows.push([{ text: 'Internal HOMYPACK', callback_data: `custint:${session.draftId}` }])
  if (query && query.trim().length >= 2) {
    rows.push([
      {
        text: `+ Customer Baru: "${query.trim().slice(0, 22)}"`,
        callback_data: `custnew:${session.draftId}`,
      },
    ])
  }
  rows.push([{ text: 'Batal Input', callback_data: `cancel:${session.draftId}` }])

  const header = query
    ? customers.length > 0
      ? `Hasil pencarian customer "<b>${escapeTelegramHtml(query)}</b>":`
      : `Customer "<b>${escapeTelegramHtml(query)}</b>" belum ada di master. Pilih tombol <b>+ Customer Baru</b> atau ketik nama lain:`
    : '<b>Langkah 1/7 — Pilih Customer</b>\nPilih customer dari tombol di bawah atau ketik nama customer:'

  await telegram.sendMessage(chatId, header, { inline_keyboard: rows })
}

export async function handleTelegramWebhook(deps: {
  env: TelegramWorkerEnv
  bridge: BackendBridge
  telegram: TelegramClient
  update: TelegramUpdate
}): Promise<void> {
  const { env, bridge, telegram, update } = deps

  // 1. Handle Inline Keyboard Callbacks
  if (update.callback_query) {
    const cq = update.callback_query
    const tgUserId = String(cq.from.id)
    const chatId = cq.message?.chat.id ?? cq.from.id
    const messageId = cq.message?.message_id
    const data = String(cq.data ?? '')

    try {
      if (!isAllowedInWorkerWhitelist(env, tgUserId)) {
        await telegram.answerCallbackQuery(cq.id, 'Akses Telegram ID belum masuk whitelist.')
        return
      }

      const emp = await bridge.authCheck(tgUserId)
      if (data.startsWith('bind:')) {
        const [, draftId, rawEmpRef] = data.split(':')
        const session = await bridge.getSession(tgUserId)
        if (!session || session.draftId !== draftId || session.step !== 'await_bind_employee') {
          await telegram.answerCallbackQuery(cq.id, 'Sesi pendaftaran sudah berakhir. Ketik /start lagi.')
          return
        }
        const employeeId = resolveCallbackIndex(rawEmpRef, session.pendingEmployeeIds)
        const res = await bridge.requestEmployeeBinding(tgUserId, employeeId)
      await bridge.setSession(tgUserId, null)
      if (!res.ok) {
        await telegram.answerCallbackQuery(cq.id, 'Gagal menghubungkan akun.')
        const errMsg = `<b>Tidak dapat menghubungkan akun:</b>\n${escapeTelegramHtml(res.error ?? 'Gagal')}`
        if (messageId) await telegram.editMessageText(chatId, messageId, errMsg)
        else await telegram.sendMessage(chatId, errMsg)
        return
      }
      await telegram.answerCallbackQuery(cq.id, 'Permintaan dikirim!')
      const doneMsg = res.telegramAuthorized
        ? `Akun Telegram Anda aktif untuk <b>${escapeTelegramHtml(res.name ?? '')}</b>. Ketik /input untuk memulai.`
        : [
            `Permintaan tautan akun <b>${escapeTelegramHtml(res.name ?? '')}</b> berhasil dikirim!`,
            `<b>Telegram ID:</b> <code>${tgUserId}</code> (1 ID = 1 karyawan)`,
            '',
            'Minta <b>Owner</b> klik tombol <b>Setujui Telegram</b> pada banner di menu <b>Pengaturan → Akun &amp; Hak Akses</b> website agar Anda bisa langsung memakai /input.',
          ].join('\n')
      if (messageId) await telegram.editMessageText(chatId, messageId, doneMsg)
      else await telegram.sendMessage(chatId, doneMsg)
      return
    }

    if (!emp) {
      await telegram.answerCallbackQuery(cq.id, 'Akun Telegram belum terdaftar / tidak aktif.')
      await telegram.sendMessage(
        chatId,
        'Akun Telegram Anda belum diotorisasi.\nKetik /start lalu ketik <b>nama karyawan</b> Anda untuk mengajukan tautan akun (1 ID = 1 karyawan).',
      )
      return
    }

    if (data.startsWith('cancel:')) {
      await bridge.setSession(tgUserId, null)
      await telegram.answerCallbackQuery(cq.id, 'Proses dibatalkan.')
      const cancelMsg = 'Proses dibatalkan. Ketik /input atau /selesai kapan saja.'
      if (messageId) await telegram.editMessageText(chatId, messageId, cancelMsg)
      else await telegram.sendMessage(chatId, cancelMsg)
      return
    }

    const session = await bridge.getSession(tgUserId)
    if (!session) {
      await telegram.answerCallbackQuery(cq.id, 'Sesi sudah berakhir. Ketik /input atau /selesai.')
      return
    }

    if (data.startsWith('cust:') || data.startsWith('custint:') || data.startsWith('custnew:')) {
      const parts = data.split(':')
      const kind = parts[0]
      const draftId = parts[1]
      if (session.draftId !== draftId || session.step !== 'await_customer') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }

      let customerMode: 'master' | 'internal' | 'manual_external' = 'master'
      let customerId = ''
      let customerName = ''
      let customerType: 'internal' | 'external' = 'external'

      if (kind === 'custint') {
        customerMode = 'internal'
        customerId = '__internal__'
        customerName = 'Internal HOMYPACK'
        customerType = 'internal'
      } else if (kind === 'custnew') {
        customerMode = 'manual_external'
        customerName = (session.customerName ?? '').trim()
        if (!customerName) {
          await telegram.answerCallbackQuery(cq.id, 'Ketik nama customer baru terlebih dahulu.')
          return
        }
        customerId = '__new__'
        customerType = 'external'
      } else {
        const pickedId = resolveCallbackIndex(parts[2] ?? '', session.pendingCustomerIds)
        const list = await bridge.listCustomers(tgUserId)
        const picked = list.find((c) => c.id === pickedId || c.customerId === pickedId)
        if (!picked) {
          await telegram.answerCallbackQuery(cq.id, 'Customer tidak ditemukan.')
          return
        }
        customerId = picked.id
        customerName = picked.customerName
        customerType = picked.type
      }

      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_product',
        customerMode,
        customerId,
        customerName,
        customerType,
      })
      await telegram.answerCallbackQuery(cq.id, `Customer: ${customerName}`)
      const prompt = `Customer: <b>${escapeTelegramHtml(customerName)}</b>\n\n<b>Langkah 2/7 — Nama Produk</b>\nKetik nama produk (contoh: <code>Dus Makanan</code>):`
      if (messageId) await telegram.editMessageText(chatId, messageId, prompt)
      else await telegram.sendMessage(chatId, prompt)
      return
    }

    if (data.startsWith('up:')) {
      const [, draftId, upStr] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_up') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      const upCount = Math.max(1, Number(upStr) || 1)
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_top_size',
        upCount,
      })
      await telegram.answerCallbackQuery(cq.id, `UP ${upCount}`)
      const prompt = `UP: <b>${upCount} naik per lembar</b>\n\n<b>Langkah 4/7 — Ukuran Atas (cm)</b>\nKetik panjang x lebar (contoh: <code>12x20</code>):`
      if (messageId) await telegram.editMessageText(chatId, messageId, prompt)
      else await telegram.sendMessage(chatId, prompt)
      return
    }

    if (data === `same_bottom:${session.draftId}` && session.step === 'await_bottom_size') {
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_quantity',
        bottomLength: session.topLength,
        bottomWidth: session.topWidth,
      })
      await telegram.answerCallbackQuery(cq.id, 'Ukuran bawah mengikuti atas.')
      const msg = `Ukuran Bawah disamakan dengan Atas: <b>${session.topLength} x ${session.topWidth} cm</b>\n\n<b>Langkah 6/7 — Jumlah Produksi (lembar)</b>\nKetik jumlah lembar (contoh: <code>1100</code>):`
      if (messageId) await telegram.editMessageText(chatId, messageId, msg)
      else await telegram.sendMessage(chatId, msg)
      return
    }

    if (data.startsWith('st:')) {
      const [, draftId, stVal] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_status') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      const nextStatus = stVal === 'completed' ? 'completed' : 'in_progress'
      const up = Math.max(1, session.upCount ?? 1)
      const est = Math.round((session.sheetQuantity ?? 0) * up)

      if (nextStatus === 'in_progress') {
        const previewSession: BotSessionState = {
          ...session,
          step: 'await_confirm',
          status: 'in_progress',
        }
        await bridge.setSession(tgUserId, previewSession)
        await telegram.answerCallbackQuery(cq.id, 'Status: Sedang Dikerjakan')
        const preview = buildPreviewMessage(emp.name, previewSession)
        if (messageId) await telegram.editMessageText(chatId, messageId, preview.text, preview.markup)
        else await telegram.sendMessage(chatId, preview.text, preview.markup)
        return
      }

      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_actual_reject',
        status: 'completed',
      })
      await telegram.answerCallbackQuery(cq.id, 'Isi hasil aktual.')
      const msg = `Status: <b>Langsung Selesai</b> (Estimasi: ${fmtCountId(est)} pcs)\n\nKetik hasil aktual &amp; reject (contoh: <code>${est} 0</code>), atau tekan tombol di bawah:`
      const markup: InlineKeyboardMarkup = {
        inline_keyboard: [
          [{ text: `Sesuai Estimasi (${fmtCountId(est)} pcs, Reject 0)`, callback_data: `actfast:${draftId}` }],
          [{ text: 'Batal', callback_data: `cancel:${draftId}` }],
        ],
      }
      if (messageId) await telegram.editMessageText(chatId, messageId, msg, markup)
      else await telegram.sendMessage(chatId, msg, markup)
      return
    }

    if (data === `actfast:${session.draftId}` && session.step === 'await_actual_reject') {
      const up = Math.max(1, session.upCount ?? 1)
      const est = Math.round((session.sheetQuantity ?? 0) * up)
      const previewSession: BotSessionState = {
        ...session,
        step: 'await_confirm',
        status: 'completed',
        actualOutput: est,
        rejectQuantity: 0,
      }
      await bridge.setSession(tgUserId, previewSession)
      await telegram.answerCallbackQuery(cq.id, 'Hasil aktual diisi sesuai estimasi.')
      const preview = buildPreviewMessage(emp.name, previewSession)
      if (messageId) await telegram.editMessageText(chatId, messageId, preview.text, preview.markup)
      else await telegram.sendMessage(chatId, preview.text, preview.markup)
      return
    }

    if (data.startsWith('revjob:')) {
      const [, draftId, rawJobRef] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_revise_select') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      const prodId = resolveCallbackIndex(rawJobRef, session.pendingJobIds)
      const editable = await bridge.listEditableJobs(tgUserId, 10)
      const job = editable.find((j) => j.id === prodId)
      if (!job) {
        await telegram.answerCallbackQuery(cq.id, 'Pekerjaan tidak ditemukan atau sudah terkunci.')
        return
      }
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_revise_action',
        targetProductionId: job.id,
        targetProductLabel: `${job.productName} — ${job.customerName}`,
      })
      await telegram.answerCallbackQuery(cq.id, job.productName)
      const msg = [
        '<b>Revisi / Batalkan Pekerjaan</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(job.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(job.customerName)}`,
        `<b>UP:</b> ${job.upCount} · <b>Ukuran:</b> Atas ${job.topLength}x${job.topWidth} | Bawah ${job.bottomLength}x${job.bottomWidth} cm`,
        `<b>Jumlah:</b> ${fmtCountId(job.sheetQuantity)} lbr (${job.lcMultiplier}x = <b>${fmtCountId(job.totalLC)} LC</b>)`,
        `<b>Status:</b> ${escapeTelegramHtml(job.status)}`,
        '',
        'Pilih bagian yang ingin diubah atau batalkan pekerjaan:',
      ].join('\n')
      const markup: InlineKeyboardMarkup = {
        inline_keyboard: [
          [
            { text: 'Ubah Jumlah Lembar', callback_data: `revfield:${draftId}:qty` },
            { text: 'Ubah Ukuran', callback_data: `revfield:${draftId}:size` },
          ],
          [
            { text: 'Ubah UP', callback_data: `revfield:${draftId}:up` },
            { text: 'Ubah Produk', callback_data: `revfield:${draftId}:product` },
          ],
          [{ text: 'Batalkan Pekerjaan Ini', callback_data: `revfield:${draftId}:cancel` }],
          [{ text: 'Tutup', callback_data: `cancel:${draftId}` }],
        ],
      }
      if (messageId) await telegram.editMessageText(chatId, messageId, msg, markup)
      else await telegram.sendMessage(chatId, msg, markup)
      return
    }

    if (data.startsWith('revfield:')) {
      const [, draftId, field] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_revise_action') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      if (field === 'cancel') {
        await bridge.setSession(tgUserId, { ...session, step: 'await_cancel_reason' })
        await telegram.answerCallbackQuery(cq.id, 'Konfirmasi pembatalan.')
        const msg = `<b>Batalkan Pekerjaan:</b> ${escapeTelegramHtml(session.targetProductLabel ?? '')}\n\nKetik alasan pembatalan (mis. <code>Salah input jumlah</code>), atau tekan tombol cepat di bawah:`
        const markup: InlineKeyboardMarkup = {
          inline_keyboard: [
            [{ text: 'Ya, Batalkan (Salah Input)', callback_data: `revcancelfast:${draftId}` }],
            [{ text: 'Kembali / Tutup', callback_data: `cancel:${draftId}` }],
          ],
        }
        if (messageId) await telegram.editMessageText(chatId, messageId, msg, markup)
        else await telegram.sendMessage(chatId, msg, markup)
        return
      }

      if (field === 'up') {
        await bridge.setSession(tgUserId, { ...session, step: 'await_revise_value', reviseField: 'up' })
        await telegram.answerCallbackQuery(cq.id, 'Pilih UP baru.')
        const markup: InlineKeyboardMarkup = {
          inline_keyboard: [
            [1, 2, 3, 4].map((n) => ({ text: `UP ${n}`, callback_data: `revup:${draftId}:${n}` })),
            [{ text: 'Batal', callback_data: `cancel:${draftId}` }],
          ],
        }
        const msg = `<b>Revisi UP:</b> ${escapeTelegramHtml(session.targetProductLabel ?? '')}\nPilih UP baru atau ketik angka:`
        if (messageId) await telegram.editMessageText(chatId, messageId, msg, markup)
        else await telegram.sendMessage(chatId, msg, markup)
        return
      }

      const validField = field === 'qty' || field === 'size' || field === 'product' ? field : 'qty'
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_revise_value',
        reviseField: validField,
      })
      await telegram.answerCallbackQuery(cq.id)
      const promptMap: Record<'qty' | 'size' | 'product', string> = {
        qty: `<b>Revisi Jumlah Lembar</b> (${escapeTelegramHtml(session.targetProductLabel ?? '')})\nKetik jumlah lembar baru (contoh: <code>1500</code>):`,
        size: `<b>Revisi Ukuran Atas &amp; Bawah</b> (${escapeTelegramHtml(session.targetProductLabel ?? '')})\nKetik 2 ukuran dipisah koma/garis miring (contoh: <code>12x20 | 14x22</code>) atau 1 ukuran jika atas &amp; bawah sama (contoh: <code>12x20</code>):`,
        product: `<b>Revisi Nama Produk</b> (${escapeTelegramHtml(session.targetProductLabel ?? '')})\nKetik nama produk baru:`,
      }
      if (messageId) await telegram.editMessageText(chatId, messageId, promptMap[validField])
      else await telegram.sendMessage(chatId, promptMap[validField])
      return
    }

    if (data.startsWith('revup:')) {
      const [, draftId, upStr] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_revise_value' || session.reviseField !== 'up') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      const upCount = Math.max(1, Number(upStr) || 1)
      const rev = await bridge.reviseProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        upCount,
      })
      await bridge.setSession(tgUserId, null)
      await telegram.answerCallbackQuery(cq.id, 'UP diperbarui!')
      const msg = [
        '<b>Revisi UP Berhasil Disimpan!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(rev.productName)} (${escapeTelegramHtml(rev.customerName)})`,
        `<b>UP Baru:</b> ${rev.upCount} (Estimasi: ${fmtCountId(rev.estimatedOutput)} pcs)`,
        `<b>Total LC:</b> ${fmtCountId(rev.totalLC)} LC (${rev.lcMultiplier}x)`,
        `<b>Waktu WIB:</b> ${escapeTelegramHtml(rev.updatedWibLabel)}`,
      ].join('\n')
      if (messageId) await telegram.editMessageText(chatId, messageId, msg)
      else await telegram.sendMessage(chatId, msg, MAIN_REPLY_KEYBOARD)
      return
    }

    if (data === `revcancelfast:${session.draftId}` && session.step === 'await_cancel_reason') {
      const cancelled = await bridge.cancelProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        reason: 'Salah input via Telegram',
      })
      await bridge.setSession(tgUserId, null)
      await telegram.answerCallbackQuery(cq.id, 'Pekerjaan dibatalkan!')
      const msg = [
        '<b>Pekerjaan Dibatalkan!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(cancelled.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(cancelled.customerName)}`,
        `<b>Alasan:</b> ${escapeTelegramHtml(cancelled.reason)}`,
        `<b>Waktu WIB:</b> ${escapeTelegramHtml(cancelled.cancelledWibLabel)}`,
      ].join('\n')
      if (messageId) await telegram.editMessageText(chatId, messageId, msg)
      else await telegram.sendMessage(chatId, msg, MAIN_REPLY_KEYBOARD)
      return
    }

    if (data.startsWith('donejob:')) {
      const [, draftId, rawJobRef] = data.split(':')
      if (session.draftId !== draftId || session.step !== 'await_complete_select') {
        await telegram.answerCallbackQuery(cq.id, 'Tombol sudah kedaluwarsa.')
        return
      }
      const prodId = resolveCallbackIndex(rawJobRef, session.pendingJobIds)
      const openJobs = await bridge.listOpenJobs(tgUserId, 10)
      const job = openJobs.find((j) => j.id === prodId)
      if (!job) {
        await telegram.answerCallbackQuery(cq.id, 'Pekerjaan tidak ditemukan atau sudah selesai.')
        return
      }
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_complete_qty',
        targetProductionId: job.id,
        targetProductLabel: `${job.productName} — ${job.customerName}`,
        targetEstimatedOutput: job.estimatedOutput,
      })
      await telegram.answerCallbackQuery(cq.id, job.productName)
      const msg = [
        `<b>Selesaikan Pekerjaan</b>`,
        `<b>Produk:</b> ${escapeTelegramHtml(job.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(job.customerName)}`,
        `<b>Jumlah:</b> ${fmtCountId(job.sheetQuantity)} lbr (UP ${job.upCount}, Estimasi <b>${fmtCountId(job.estimatedOutput)} pcs</b>)`,
        '',
        `Ketik <b>Hasil Aktual</b> &amp; <b>Reject</b> (contoh: <code>${job.estimatedOutput} 0</code>), atau tekan tombol cepat:`,
      ].join('\n')
      const markup: InlineKeyboardMarkup = {
        inline_keyboard: [
          [{ text: `Selesai Sesuai Estimasi (${fmtCountId(job.estimatedOutput)} pcs, Reject 0)`, callback_data: `donefast:${draftId}` }],
          [{ text: 'Batal', callback_data: `cancel:${draftId}` }],
        ],
      }
      if (messageId) await telegram.editMessageText(chatId, messageId, msg, markup)
      else await telegram.sendMessage(chatId, msg, markup)
      return
    }

    if (data === `donefast:${session.draftId}` && session.step === 'await_complete_qty') {
      const done = await bridge.completeProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        actualOutput: session.targetEstimatedOutput ?? 0,
        rejectQuantity: 0,
      })
      await bridge.setSession(tgUserId, null)
      await telegram.answerCallbackQuery(cq.id, 'Pekerjaan selesai!')
      const msg = [
        '<b>Pekerjaan Ditandai Selesai!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(done.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(done.customerName)}`,
        `<b>Hasil Aktual:</b> ${fmtCountId(done.actualOutput)} pcs`,
        `<b>Reject:</b> ${fmtCountId(done.rejectQuantity)} pcs`,
        `<b>Selesai WIB:</b> ${escapeTelegramHtml(done.completedWibLabel)}`,
      ].join('\n')
      if (messageId) await telegram.editMessageText(chatId, messageId, msg)
      else await telegram.sendMessage(chatId, msg)
      return
    }

    if (data.startsWith('confirm:')) {
      const draftId = data.slice('confirm:'.length)
      if (session.draftId !== draftId || session.step !== 'await_confirm') {
        await telegram.answerCallbackQuery(cq.id, 'Data sudah diproses atau sesi kedaluwarsa.')
        return
      }

      if (emp.role !== 'owner' && emp.role !== 'operator') {
        await telegram.answerCallbackQuery(cq.id, 'Role Viewer tidak boleh input produksi.')
        return
      }

      const saved = await bridge.createProduction({
        telegramUserId: tgUserId,
        idempotencyKey: session.draftId,
        customerMode: session.customerMode ?? 'master',
        customerId: session.customerId ?? '',
        customerName: session.customerName ?? '',
        productName: session.productName ?? '',
        topLength: session.topLength ?? 0,
        topWidth: session.topWidth ?? 0,
        bottomLength: session.bottomLength ?? session.topLength,
        bottomWidth: session.bottomWidth ?? session.topWidth,
        sheetQuantity: session.sheetQuantity ?? 0,
        upCount: session.upCount ?? 1,
        status: session.status ?? 'in_progress',
        actualOutput: session.actualOutput,
        rejectQuantity: session.rejectQuantity,
      })

      await bridge.setSession(tgUserId, null)
      await telegram.answerCallbackQuery(cq.id, saved.duplicate ? 'Data sudah tersimpan.' : 'Data produksi tersimpan!')

      const successText = [
        saved.duplicate
          ? '<b>Data sudah tercatat sebelumnya (anti-duplikasi)</b>'
          : '<b>Data produksi berhasil disimpan!</b>',
        '',
        `<b>ID Dokumen:</b> <code>${escapeTelegramHtml(saved.productionId)}</code>`,
        `<b>Operator:</b> ${escapeTelegramHtml(saved.employee.name)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(saved.customer.customerName)}`,
        `<b>Produk:</b> ${escapeTelegramHtml(session.productName ?? '')} (UP ${session.upCount ?? 1})`,
        `<b>Ukuran:</b> Atas ${session.topLength}x${session.topWidth} cm | Bawah ${session.bottomLength}x${session.bottomWidth} cm`,
        `<b>Jumlah:</b> ${fmtCountId(session.sheetQuantity ?? 0)} lbr (${saved.lc.multiplier}x = <b>${fmtCountId(saved.lc.totalLC)} LC</b>)`,
        `<b>Status:</b> ${session.status === 'completed' ? 'Selesai' : 'Sedang Dikerjakan'}`,
        `<b>Waktu WIB:</b> ${escapeTelegramHtml(saved.createdWibLabel)}`,
        '',
        'Data sudah langsung tampil di website & memperbarui KPI otomatis.',
      ].join('\n')

      if (messageId) await telegram.editMessageText(chatId, messageId, successText)
      else await telegram.sendMessage(chatId, successText)
      return
    }

      await telegram.answerCallbackQuery(cq.id)
      return
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses tombol.'
      console.error('[BotHandler:callback]', errMsg)
      await telegram.answerCallbackQuery(cq.id, 'Gagal memproses permintaan.')
      await telegram.sendMessage(
        chatId,
        `⚠️ <b>Gagal memproses aksi:</b>\n<code>${escapeTelegramHtml(errMsg.slice(0, 240))}</code>`,
        MAIN_REPLY_KEYBOARD,
      )
      return
    }
  }

  // 2. Handle Text Messages & Commands
  const msg = update.message
  if (!msg || !msg.from || msg.from.is_bot) return

  const tgUserId = String(msg.from.id)
  const chatId = msg.chat.id
  const text = String(msg.text ?? '').trim()
  if (!text) return

  try {

  const rawCommand = text.split(/\s+/)[0].split('@')[0].toLowerCase()
  const command = MENU_TEXT_TO_COMMAND[text.toLowerCase()] ?? rawCommand

  if (command === '/help') {
    await telegram.sendMessage(chatId, HELP_TEXT, MAIN_REPLY_KEYBOARD)
    return
  }

  if (!isAllowedInWorkerWhitelist(env, tgUserId)) {
    await telegram.sendMessage(
      chatId,
      `Akses ditolak. Telegram ID Anda (<code>${tgUserId}</code>) belum masuk whitelist HOMYPACK.`,
    )
    return
  }

  if (command === '/batal') {
    await bridge.setSession(tgUserId, null)
    await telegram.sendMessage(
      chatId,
      'Proses dibatalkan dan sesi dibersihkan. Tekan tombol menu di bawah atau ketik /input untuk mulai.',
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  // Identitas selalu berasal dari Telegram User ID yang terhubung ke Firestore, BUKAN nama Telegram
  const emp = await bridge.authCheck(tgUserId)

  if (command === '/start') {
    if (!emp) {
      const linkStatus = await bridge.getTelegramLinkStatus(tgUserId)
      if (linkStatus.linked) {
        await telegram.sendMessage(
          chatId,
          [
            `Telegram Anda (ID: <code>${tgUserId}</code>) sudah terdaftar ke akun <b>${escapeTelegramHtml(linkStatus.name ?? '-')}</b>.`,
            linkStatus.isActive === false
              ? 'Status akun karyawan sedang nonaktif. Hubungi Owner.'
              : 'Status: <b>Menunggu persetujuan Owner</b> (klik tombol <b>Setujui Telegram</b> di menu Pengaturan → Akun &amp; Hak Akses website).',
          ].join('\n\n'),
        )
        return
      }

      const inlineQuery = text.replace(/^\/start\S*\s*/i, '').trim()
      const draftId = makeDraftId(tgUserId, update.update_id)
      await bridge.setSession(tgUserId, { step: 'await_bind_employee', draftId })
      if (inlineQuery) {
        const list = await bridge.searchEmployeesForBinding(tgUserId, inlineQuery)
        if (list.length > 0) {
          await bridge.setSession(tgUserId, {
            step: 'await_bind_employee',
            draftId,
            pendingEmployeeIds: list.map((c) => c.id),
          })
          const rows: InlineButton[][] = list.map((c, idx) => [
            {
              text: (c.alreadyBound
                ? `${c.name} (${c.role}) — Sudah Terikat`
                : `Pilih: ${c.name} (${c.role})`).slice(0, 60),
              callback_data: `bind:${draftId}:#${idx}`,
            },
          ])
          rows.push([{ text: 'Batal', callback_data: `cancel:${draftId}` }])
          await telegram.sendMessage(
            chatId,
            'Pilih nama akun karyawan Anda di bawah (<b>1 Telegram ID hanya untuk 1 karyawan</b>):',
            { inline_keyboard: rows },
          )
          return
        }
      }

      await telegram.sendMessage(
        chatId,
        [
          '<b>Selamat datang di Bot KPI Pond HOMYPACK</b>',
          '',
          `Akun Telegram Anda (<code>${tgUserId}</code>) belum terhubung dengan karyawan.`,
          'Ketik <b>Nama Karyawan</b> (atau username) Anda yang terdaftar di HOMYPACK untuk menghubungkan akun ini (<b>1 Telegram ID = 1 karyawan</b>):',
        ].join('\n'),
      )
      return
    }

    await telegram.sendMessage(
      chatId,
      [
        `Halo <b>${escapeTelegramHtml(emp.name)}</b>!`,
        `Akun Telegram Anda terhubung sebagai <b>${escapeTelegramHtml(emp.role.toUpperCase())}</b> (<code>${escapeTelegramHtml(emp.username)}</code>).`,
        '',
        'Gunakan tombol menu di bawah layar untuk <b>Input Produksi</b>, <b>Selesai Kerja</b>, <b>Revisi / Batalkan</b>, <b>Riwayat Saya</b>, atau <b>Bantuan</b>.',
      ].join('\n'),
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (!emp) {
    const pendingSession = await bridge.getSession(tgUserId)
    if (pendingSession?.step === 'await_bind_employee') {
      const list = await bridge.searchEmployeesForBinding(tgUserId, text)
      if (list.length === 0) {
        await telegram.sendMessage(
          chatId,
          `Nama karyawan "<b>${escapeTelegramHtml(text)}</b>" tidak ditemukan. Ketik nama lain sesuai akun HOMYPACK atau /batal.`,
        )
        return
      }
      await bridge.setSession(tgUserId, {
        ...pendingSession,
        pendingEmployeeIds: list.map((c) => c.id),
      })
      const rows: InlineButton[][] = list.map((c, idx) => [
        {
          text: (c.alreadyBound
            ? `${c.name} (${c.role}) — Sudah Terikat`
            : `Pilih: ${c.name} (${c.role})`).slice(0, 60),
          callback_data: `bind:${pendingSession.draftId}:#${idx}`,
        },
      ])
      rows.push([{ text: 'Batal', callback_data: `cancel:${pendingSession.draftId}` }])
      await telegram.sendMessage(
        chatId,
        'Pilih akun karyawan Anda di bawah ini (<b>1 Telegram ID hanya untuk 1 karyawan</b>):',
        { inline_keyboard: rows },
      )
      return
    }

    await telegram.sendMessage(
      chatId,
      'Akses ditolak. Akun Telegram Anda belum terdaftar/diotorisasi. Ketik /start lalu ketik <b>nama karyawan</b> Anda untuk mengajukan tautan akun.',
    )
    return
  }

  if (command === '/menu') {
    await telegram.sendMessage(
      chatId,
      `Menu cepat aktif untuk <b>${escapeTelegramHtml(emp.name)}</b>. Pilih tombol menu di bawah layar:`,
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (command === '/riwayat') {
    const rows = await bridge.listHistory(tgUserId, 10)
    if (rows.length === 0) {
      await telegram.sendMessage(
        chatId,
        `Belum ada riwayat pekerjaan atas nama <b>${escapeTelegramHtml(emp.name)}</b>.`,
        MAIN_REPLY_KEYBOARD,
      )
      return
    }
    const lines = rows.map(
      (r, idx) =>
        `${idx + 1}. <b>${escapeTelegramHtml(r.productName)}</b> — ${escapeTelegramHtml(r.customerName)}\n   ${r.topLength}x${r.topWidth} / ${r.bottomLength}x${r.bottomWidth} cm · UP ${r.upCount} · ${fmtCountId(r.sheetQuantity)} lbr (${r.lcMultiplier}x = <b>${fmtCountId(r.totalLC)} LC</b>)\n   Status: <i>${escapeTelegramHtml(r.status)}</i> · ${escapeTelegramHtml(r.createdWibLabel)}`,
    )
    await telegram.sendMessage(
      chatId,
      `<b>Riwayat Pekerjaan Terakhir — ${escapeTelegramHtml(emp.name)}</b>\n\n${lines.join('\n\n')}`,
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (command === '/selesai') {
    if (emp.role !== 'owner' && emp.role !== 'operator') {
      await telegram.sendMessage(chatId, `Role <b>${escapeTelegramHtml(emp.role)}</b> tidak diizinkan menyelesaikan produksi.`)
      return
    }
    const openJobs = await bridge.listOpenJobs(tgUserId, 10)
    if (openJobs.length === 0) {
      await telegram.sendMessage(
        chatId,
        'Tidak ada pekerjaan aktif yang menunggu diselesaikan.',
        MAIN_REPLY_KEYBOARD,
      )
      return
    }
    const draftId = makeDraftId(tgUserId, update.update_id)
    await bridge.setSession(tgUserId, {
      step: 'await_complete_select',
      draftId,
      pendingJobIds: openJobs.map((j) => j.id),
    })
    const rows: InlineButton[][] = openJobs.map((j, idx) => [
      {
        text: `${j.productName} (${j.customerName}) · ${fmtCountId(j.sheetQuantity)} lbr`.slice(0, 60),
        callback_data: `donejob:${draftId}:#${idx}`,
      },
    ])
    rows.push([{ text: 'Batal', callback_data: `cancel:${draftId}` }])
    await telegram.sendMessage(
      chatId,
      '<b>Pilih pekerjaan yang sudah selesai:</b>',
      { inline_keyboard: rows },
    )
    return
  }

  if (command === '/revisi') {
    if (emp.role !== 'owner' && emp.role !== 'operator') {
      await telegram.sendMessage(
        chatId,
        `Role <b>${escapeTelegramHtml(emp.role)}</b> tidak diizinkan merevisi atau membatalkan produksi.`,
      )
      return
    }
    const editable = await bridge.listEditableJobs(tgUserId, 10)
    if (editable.length === 0) {
      await telegram.sendMessage(
        chatId,
        'Tidak ada pekerjaan yang bisa direvisi atau dibatalkan (pekerjaan berstatus Selesai terkunci untuk operator).',
        MAIN_REPLY_KEYBOARD,
      )
      return
    }
    const draftId = makeDraftId(tgUserId, update.update_id)
    await bridge.setSession(tgUserId, {
      step: 'await_revise_select',
      draftId,
      pendingJobIds: editable.map((j) => j.id),
    })
    const rows: InlineButton[][] = editable.map((j, idx) => [
      {
        text: `${j.productName} (${j.customerName}) · ${fmtCountId(j.sheetQuantity)} lbr`.slice(0, 60),
        callback_data: `revjob:${draftId}:#${idx}`,
      },
    ])
    rows.push([{ text: 'Batal', callback_data: `cancel:${draftId}` }])
    await telegram.sendMessage(
      chatId,
      '<b>Pilih pekerjaan yang ingin direvisi atau dibatalkan:</b>',
      { inline_keyboard: rows },
    )
    return
  }

  if (command === '/input') {
    if (emp.role !== 'owner' && emp.role !== 'operator') {
      await telegram.sendMessage(
        chatId,
        `Role <b>${escapeTelegramHtml(emp.role)}</b> hanya memiliki hak akses lihat dan tidak dapat melakukan input produksi.`,
      )
      return
    }

    const draftId = makeDraftId(tgUserId, update.update_id)
    const inlineArgs = text.replace(/^\/input\S*\s*/i, '').trim()

    // Format cepat 1 baris: /input Customer | Produk | 12x20 | 14x22(atau sama) | 1100 | [UP]
    if (inlineArgs.includes('|')) {
      const cols = inlineArgs.split('|').map((s) => s.trim())
      if (cols.length < 5) {
        await telegram.sendMessage(
          chatId,
          'Format cepat kurang lengkap. Gunakan:\n<code>/input Customer | Produk | 12x20 | 14x22 | 1100 | 2</code>',
        )
        return
      }
      const [custRaw, prodRaw, topRaw, botRaw, qtyRaw, upRaw] = cols
      const topDim = parseDimensionInput(topRaw)
      const botDim =
        botRaw.toLowerCase() === 'sama' || botRaw === '-'
          ? topDim
          : parseDimensionInput(botRaw)
      const qty = parseQuantityInput(qtyRaw)
      const up = upRaw ? Math.max(1, Math.round(Number(upRaw))) : 1
      if (!custRaw || !prodRaw || !topDim || !botDim || !qty || !Number.isFinite(up)) {
        await telegram.sendMessage(
          chatId,
          'Data format cepat tidak valid. Contoh benar:\n<code>/input PT Kemasan Jaya | Dus Nasi | 12x20 | sama | 1100 | 2</code>',
        )
        return
      }

      const matches = await bridge.listCustomers(tgUserId, custRaw)
      const exact = matches.find((c) => c.customerName.toLowerCase() === custRaw.toLowerCase()) ?? matches[0]
      const isInternalWord = custRaw.toLowerCase().includes('internal')
      const quickSession: BotSessionState = {
        step: 'await_confirm',
        draftId,
        customerMode: exact ? 'master' : isInternalWord ? 'internal' : 'manual_external',
        customerId: exact ? exact.id : isInternalWord ? '__internal__' : '__new__',
        customerName: exact ? exact.customerName : isInternalWord ? 'Internal HOMYPACK' : custRaw,
        customerType: exact ? exact.type : isInternalWord ? 'internal' : 'external',
        productName: prodRaw,
        upCount: up,
        topLength: topDim.length,
        topWidth: topDim.width,
        bottomLength: botDim.length,
        bottomWidth: botDim.width,
        sheetQuantity: qty,
        status: 'in_progress',
      }
      await bridge.setSession(tgUserId, quickSession)
      const preview = buildPreviewMessage(emp.name, quickSession)
      await telegram.sendMessage(chatId, preview.text, preview.markup)
      return
    }

    const session: BotSessionState = {
      step: 'await_customer',
      draftId,
    }
    await promptCustomerStep(bridge, telegram, chatId, tgUserId, session)
    return
  }

  // Lanjutan langkah wizard aktif
  const session = await bridge.getSession(tgUserId)
  if (!session) {
    await telegram.sendMessage(
      chatId,
      'Perintah tidak dikenali. Ketik /input untuk input produksi, /selesai untuk menyelesaikan kerja, /riwayat untuk melihat riwayat, atau /help untuk bantuan.',
    )
    return
  }

  if (session.step === 'await_customer') {
    const matches = await bridge.listCustomers(tgUserId, text)
    if (matches.length === 1 && matches[0].customerName.toLowerCase() === text.toLowerCase()) {
      const picked = matches[0]
      await bridge.setSession(tgUserId, {
        ...session,
        step: 'await_product',
        customerMode: 'master',
        customerId: picked.id,
        customerName: picked.customerName,
        customerType: picked.type,
      })
      await telegram.sendMessage(
        chatId,
        `Customer: <b>${escapeTelegramHtml(picked.customerName)}</b>\n\n<b>Langkah 2/7 — Nama Produk</b>\nKetik nama produk:`,
      )
      return
    }
    const nextCustomerSession: BotSessionState = {
      ...session,
      customerName: text,
    }
    await promptCustomerStep(bridge, telegram, chatId, tgUserId, nextCustomerSession, text)
    return
  }

  if (session.step === 'await_product') {
    if (text.length < 2) {
      await telegram.sendMessage(chatId, 'Nama produk minimal 2 karakter. Silakan ketik ulang atau /batal.')
      return
    }
    await bridge.setSession(tgUserId, {
      ...session,
      step: 'await_up',
      productName: text,
    })
    await telegram.sendMessage(
      chatId,
      `Produk: <b>${escapeTelegramHtml(text)}</b>\n\n<b>Langkah 3/7 — Jumlah UP per Lembar</b>\nPilih tombol di bawah atau ketik angka UP (contoh: <code>2</code>):`,
      buildUpKeyboard(session.draftId),
    )
    return
  }

  if (session.step === 'await_up') {
    const n = Math.round(Number(text))
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      await telegram.sendMessage(chatId, 'UP wajib angka minimal 1 (contoh: <code>1</code> atau <code>2</code>).')
      return
    }
    await bridge.setSession(tgUserId, {
      ...session,
      step: 'await_top_size',
      upCount: n,
    })
    await telegram.sendMessage(
      chatId,
      `UP: <b>${n} naik per lembar</b>\n\n<b>Langkah 4/7 — Ukuran Atas (cm)</b>\nMasukkan panjang x lebar (contoh: <code>12x20</code>):`,
    )
    return
  }

  if (session.step === 'await_top_size') {
    const dim = parseDimensionInput(text)
    if (!dim) {
      await telegram.sendMessage(
        chatId,
        'Format ukuran atas tidak valid. Ketik dengan format <code>panjang x lebar</code>, misalnya <code>12x20</code> atau /batal.',
      )
      return
    }
    await bridge.setSession(tgUserId, {
      ...session,
      step: 'await_bottom_size',
      topLength: dim.length,
      topWidth: dim.width,
    })
    const upNote = session.upCount === 2 ? ' · Default UP 2' : ''
    await telegram.sendMessage(
      chatId,
      `Ukuran Atas: <b>${dim.length} x ${dim.width} cm</b>\n\n<b>Langkah 5/7 — Ukuran Bawah (cm)</b>\nKetik ukuran bawah (contoh: <code>14x22</code>), atau tekan tombol di bawah jika sama:`,
      {
        inline_keyboard: [
          [
            {
              text: `Sama spt Atas (${dim.length}x${dim.width}${upNote})`,
              callback_data: `same_bottom:${session.draftId}`,
            },
          ],
          [{ text: 'Batal', callback_data: `cancel:${session.draftId}` }],
        ],
      },
    )
    return
  }

  if (session.step === 'await_bottom_size') {
    const lower = text.toLowerCase()
    const dim =
      lower === 'sama' || lower === '-' || lower === 'skip'
        ? { length: session.topLength ?? 0, width: session.topWidth ?? 0 }
        : parseDimensionInput(text)

    if (!dim || dim.length <= 0 || dim.width <= 0) {
      await telegram.sendMessage(
        chatId,
        'Format ukuran bawah tidak valid. Ketik <code>14x22</code> atau ketik <code>sama</code> untuk mengikuti ukuran atas.',
      )
      return
    }

    await bridge.setSession(tgUserId, {
      ...session,
      step: 'await_quantity',
      bottomLength: dim.length,
      bottomWidth: dim.width,
    })
    await telegram.sendMessage(
      chatId,
      `Ukuran Bawah: <b>${dim.length} x ${dim.width} cm</b>\n\n<b>Langkah 6/7 — Jumlah Produksi (lembar)</b>\nKetik jumlah lembar produksi (contoh: <code>1100</code>):`,
    )
    return
  }

  if (session.step === 'await_quantity') {
    const qty = parseQuantityInput(text)
    if (!qty) {
      await telegram.sendMessage(
        chatId,
        'Jumlah produksi wajib angka lebih dari 0 (contoh: <code>1100</code>). Ketik ulang atau /batal.',
      )
      return
    }

    await bridge.setSession(tgUserId, {
      ...session,
      step: 'await_status',
      sheetQuantity: qty,
    })
    await telegram.sendMessage(
      chatId,
      `Jumlah Produksi: <b>${fmtCountId(qty)} lembar</b>\n\n<b>Langkah 7/7 — Status Pekerjaan</b>\nPilih status saat ini:`,
      buildStatusKeyboard(session.draftId),
    )
    return
  }

  if (session.step === 'await_actual_reject') {
    const parsed = parseActualAndReject(text)
    if (!parsed) {
      await telegram.sendMessage(
        chatId,
        'Format tidak valid. Ketik angka hasil aktual (contoh: <code>2200</code> atau <code>2180 20</code> untuk hasil &amp; reject).',
      )
      return
    }
    const previewSession: BotSessionState = {
      ...session,
      step: 'await_confirm',
      status: 'completed',
      actualOutput: parsed.actual,
      rejectQuantity: parsed.reject,
    }
    await bridge.setSession(tgUserId, previewSession)
    const preview = buildPreviewMessage(emp.name, previewSession)
    await telegram.sendMessage(chatId, preview.text, preview.markup)
    return
  }

  if (session.step === 'await_complete_qty') {
    const parsed = parseActualAndReject(text)
    if (!parsed) {
      await telegram.sendMessage(
        chatId,
        'Format tidak valid. Ketik angka hasil aktual &amp; reject (contoh: <code>2200 0</code>).',
      )
      return
    }
    const done = await bridge.completeProduction({
      telegramUserId: tgUserId,
      productionId: session.targetProductionId ?? '',
      actualOutput: parsed.actual,
      rejectQuantity: parsed.reject,
    })
    await bridge.setSession(tgUserId, null)
    await telegram.sendMessage(
      chatId,
      [
        '<b>Pekerjaan Ditandai Selesai!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(done.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(done.customerName)}`,
        `<b>Hasil Aktual:</b> ${fmtCountId(done.actualOutput)} pcs`,
        `<b>Reject:</b> ${fmtCountId(done.rejectQuantity)} pcs`,
        `<b>Selesai WIB:</b> ${escapeTelegramHtml(done.completedWibLabel)}`,
      ].join('\n'),
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (session.step === 'await_revise_value') {
    const field = session.reviseField ?? 'qty'
    let rev

    if (field === 'qty') {
      const qty = parseQuantityInput(text)
      if (!qty) {
        await telegram.sendMessage(chatId, 'Jumlah lembar wajib angka > 0 (contoh: <code>1500</code>).')
        return
      }
      rev = await bridge.reviseProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        sheetQuantity: qty,
      })
    } else if (field === 'up') {
      const upCount = Math.round(Number(text))
      if (!Number.isFinite(upCount) || upCount < 1 || upCount > 100) {
        await telegram.sendMessage(chatId, 'UP wajib angka minimal 1 (contoh: <code>2</code>).')
        return
      }
      rev = await bridge.reviseProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        upCount,
      })
    } else if (field === 'product') {
      if (text.length < 2) {
        await telegram.sendMessage(chatId, 'Nama produk minimal 2 karakter.')
        return
      }
      rev = await bridge.reviseProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        productName: text,
      })
    } else {
      const segs = text.split(/[|/,;]+/).map((s) => s.trim()).filter(Boolean)
      const top = parseDimensionInput(segs[0] ?? '')
      const bot = segs[1]
        ? segs[1].toLowerCase() === 'sama'
          ? top
          : parseDimensionInput(segs[1])
        : top
      if (!top || !bot) {
        await telegram.sendMessage(
          chatId,
          'Format ukuran tidak valid. Ketik <code>12x20 | 14x22</code> atau <code>12x20</code> jika atas &amp; bawah sama.',
        )
        return
      }
      rev = await bridge.reviseProduction({
        telegramUserId: tgUserId,
        productionId: session.targetProductionId ?? '',
        topLength: top.length,
        topWidth: top.width,
        bottomLength: bot.length,
        bottomWidth: bot.width,
      })
    }

    await bridge.setSession(tgUserId, null)
    await telegram.sendMessage(
      chatId,
      [
        '<b>Revisi Data Produksi Berhasil!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(rev.productName)} (${escapeTelegramHtml(rev.customerName)})`,
        `<b>UP:</b> ${rev.upCount} · <b>Ukuran:</b> Atas ${rev.topLength}x${rev.topWidth} | Bawah ${rev.bottomLength}x${rev.bottomWidth} cm`,
        `<b>Jumlah:</b> ${fmtCountId(rev.sheetQuantity)} lbr (${rev.lcMultiplier}x = <b>${fmtCountId(rev.totalLC)} LC</b>)`,
        `<b>Estimasi Output:</b> ${fmtCountId(rev.estimatedOutput)} pcs`,
        `<b>Waktu WIB:</b> ${escapeTelegramHtml(rev.updatedWibLabel)}`,
      ].join('\n'),
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (session.step === 'await_cancel_reason') {
    const cancelled = await bridge.cancelProduction({
      telegramUserId: tgUserId,
      productionId: session.targetProductionId ?? '',
      reason: text,
    })
    await bridge.setSession(tgUserId, null)
    await telegram.sendMessage(
      chatId,
      [
        '<b>Pekerjaan Dibatalkan!</b>',
        '',
        `<b>Produk:</b> ${escapeTelegramHtml(cancelled.productName)}`,
        `<b>Customer:</b> ${escapeTelegramHtml(cancelled.customerName)}`,
        `<b>Alasan:</b> ${escapeTelegramHtml(cancelled.reason)}`,
        `<b>Waktu WIB:</b> ${escapeTelegramHtml(cancelled.cancelledWibLabel)}`,
      ].join('\n'),
      MAIN_REPLY_KEYBOARD,
    )
    return
  }

  if (session.step === 'await_confirm') {
    const preview = buildPreviewMessage(emp.name, session)
    await telegram.sendMessage(
      chatId,
      `Silakan tekan tombol <b>Konfirmasi &amp; Simpan</b> atau <b>Batal</b> di bawah (atau ketik /batal):\n\n${preview.text}`,
      preview.markup,
    )
  }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Terjadi kesalahan sistem.'
    console.error('[BotHandler:message]', errMsg)
    await telegram.sendMessage(
      chatId,
      `⚠️ <b>Gagal memproses perintah:</b>\n<code>${escapeTelegramHtml(errMsg.slice(0, 240))}</code>`,
      MAIN_REPLY_KEYBOARD,
    )
  }
}
