import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateTotalLC,
  parseDimensionInput,
  parseQuantityInput,
} from '../workers/telegram-bot/src/pondLogic.ts'
import type {
  BackendBridge,
  BotSessionState,
  CreateProductionPayload,
  CustomerChoice,
  HistoryItem,
} from '../workers/telegram-bot/src/backendBridge.ts'
import { handleTelegramWebhook } from '../workers/telegram-bot/src/botHandler.ts'
import { handleWorkerRequest } from '../workers/telegram-bot/src/index.ts'
import type { TelegramClient } from '../workers/telegram-bot/src/telegramApi.ts'

test('Telegram Worker pondLogic matches website LC rules (same=1x, different=2x, normalized orientation)', () => {
  assert.deepEqual(parseDimensionInput('12x20'), { length: 12, width: 20 })
  assert.deepEqual(parseDimensionInput('14 x 22 cm'), { length: 14, width: 22 })
  assert.equal(parseQuantityInput('1.100'), 1100)
  assert.equal(parseQuantityInput('0'), null)

  const sameSize = calculateTotalLC(1100, 12, 20, 12, 20)
  assert.equal(sameSize.multiplier, 1)
  assert.equal(sameSize.totalLC, 1100)

  const rotatedSameSize = calculateTotalLC(1100, 12, 20, 20, 12)
  assert.equal(rotatedSameSize.multiplier, 1)
  assert.equal(rotatedSameSize.totalLC, 1100)

  const diffSize = calculateTotalLC(1100, 12, 20, 14, 22)
  assert.equal(diffSize.multiplier, 2)
  assert.equal(diffSize.totalLC, 2200)
})

function createMockHarness() {
  const sessions = new Map<string, BotSessionState>()
  const savedDocs = new Map<
    string,
    Omit<CreateProductionPayload, 'status'> & {
      id: string
      status?: 'in_progress' | 'completed' | 'pending' | 'cancelled'
      cancelReason?: string
    }
  >()
  const sentMessages: Array<{ chatId: number; text: string; hasMarkup: boolean; markupJson: string }> = []
  const editedMessages: Array<{ chatId: number; messageId: number; text: string }> = []
  const callbackAnswers: Array<{ id: string; text?: string }> = []

  const customers: CustomerChoice[] = [
    {
      id: 'cus-a',
      customerId: 'cus-a',
      customerName: 'PT Kemasan Jaya',
      type: 'external',
    },
  ]

  const empDirectory: Array<{
    id: string
    name: string
    role: 'owner' | 'operator' | 'viewer'
    username: string
    telegramUserId: string
    telegramAuthorized: boolean
  }> = [
    {
      id: 'emp-andi',
      name: 'Andi Wijaya',
      role: 'operator',
      username: 'andi',
      telegramUserId: '111222333',
      telegramAuthorized: true,
    },
    {
      id: 'emp-view',
      name: 'Viewer Budi',
      role: 'viewer',
      username: 'viewer',
      telegramUserId: '999888777',
      telegramAuthorized: true,
    },
    {
      id: 'emp-siti',
      name: 'Siti Rahma',
      role: 'operator',
      username: 'siti',
      telegramUserId: '',
      telegramAuthorized: false,
    },
  ]

  const employees = {
    get(tgId: string) {
      const found = empDirectory.find((e) => e.telegramUserId === tgId && e.telegramAuthorized)
      return found
        ? {
            id: found.id,
            name: found.name,
            role: found.role,
            username: found.username,
            telegramUserId: found.telegramUserId,
          }
        : undefined
    },
  }

  const bridge: BackendBridge = {
    async getSession(tgId) {
      return sessions.get(tgId) ?? null
    },
    async setSession(tgId, s) {
      if (!s) sessions.delete(tgId)
      else sessions.set(tgId, s)
    },
    async getTelegramLinkStatus(tgId) {
      const found = empDirectory.find((e) => e.telegramUserId === tgId)
      if (!found) return { linked: false }
      return {
        linked: true,
        employeeId: found.id,
        name: found.name,
        role: found.role,
        telegramAuthorized: found.telegramAuthorized,
        isActive: true,
      }
    },
    async searchEmployeesForBinding(tgId, query) {
      const q = query.trim().toLowerCase()
      return empDirectory
        .filter((e) => !q || e.name.toLowerCase().includes(q) || e.username.toLowerCase().includes(q))
        .map((e) => ({
          id: e.id,
          name: e.name,
          username: e.username,
          role: e.role,
          alreadyBound: Boolean(e.telegramUserId) && e.telegramUserId !== tgId,
        }))
    },
    async requestEmployeeBinding(tgId, employeeId) {
      const conflict = empDirectory.find((e) => e.telegramUserId === tgId && e.id !== employeeId)
      if (conflict) {
        return { ok: false, error: `1 Telegram ID hanya untuk 1 karyawan (${conflict.name}).` }
      }
      const target = empDirectory.find((e) => e.id === employeeId)
      if (!target) return { ok: false, error: 'Karyawan tidak ditemukan.' }
      if (target.telegramUserId && target.telegramUserId !== tgId) {
        return { ok: false, error: `Akun "${target.name}" sudah terhubung ke Telegram ID lain.` }
      }
      target.telegramUserId = tgId
      return {
        ok: true,
        name: target.name,
        role: target.role,
        telegramAuthorized: target.telegramAuthorized,
      }
    },
    async authCheck(tgId) {
      return employees.get(tgId) ?? null
    },
    async listCustomers() {
      return customers
    },
    async listHistory(tgId): Promise<HistoryItem[]> {
      const emp = employees.get(tgId)
      if (!emp) return []
      return Array.from(savedDocs.values())
        .filter((d) => d.telegramUserId === tgId)
        .map((d) => {
          const lc = calculateTotalLC(
            d.sheetQuantity,
            d.topLength,
            d.topWidth,
            d.bottomLength ?? d.topLength,
            d.bottomWidth ?? d.topWidth,
          )
          const up = Math.max(1, d.upCount ?? 1)
          return {
            id: d.id,
            productName: d.productName,
            customerName: d.customerName,
            topLength: d.topLength,
            topWidth: d.topWidth,
            bottomLength: d.bottomLength ?? d.topLength,
            bottomWidth: d.bottomWidth ?? d.topWidth,
            upCount: up,
            sheetQuantity: d.sheetQuantity,
            estimatedOutput: d.sheetQuantity * up,
            actualOutput: d.actualOutput ?? 0,
            rejectQuantity: d.rejectQuantity ?? 0,
            lcMultiplier: lc.multiplier,
            totalLC: lc.totalLC,
            status: d.status ?? 'in_progress',
            createdAt: '2026-12-30T08:00:00Z',
            createdWibLabel: '30 Des 2026, 15.00',
          }
        })
    },
    async listOpenJobs(tgId): Promise<HistoryItem[]> {
      const hist = await bridge.listHistory(tgId, 10)
      return hist.filter((h) => h.status === 'in_progress' || h.status === 'pending')
    },
    async listEditableJobs(tgId): Promise<HistoryItem[]> {
      const emp = employees.get(tgId)
      if (!emp) return []
      const all = await bridge.listHistory(tgId, 20)
      if (emp.role === 'owner') return all.filter((h) => h.status !== 'cancelled')
      return all.filter((h) => h.status === 'in_progress' || h.status === 'pending')
    },
    async reviseProduction(payload) {
      const emp = employees.get(payload.telegramUserId)
      if (!emp || emp.role === 'viewer') throw new Error('Tidak memiliki izin revisi.')
      const doc = savedDocs.get(payload.productionId)
      if (!doc) throw new Error('Pekerjaan tidak ditemukan.')
      if (doc.status === 'cancelled') throw new Error('Pekerjaan sudah dibatalkan.')
      if (
        emp.role !== 'owner' &&
        (doc.telegramUserId !== payload.telegramUserId ||
          (doc.status !== 'in_progress' && doc.status !== 'pending'))
      ) {
        throw new Error('Pekerjaan sudah selesai/terkunci untuk direvisi operator.')
      }
      if (payload.productName !== undefined) doc.productName = payload.productName
      if (payload.upCount !== undefined) doc.upCount = payload.upCount
      if (payload.topLength !== undefined) doc.topLength = payload.topLength
      if (payload.topWidth !== undefined) doc.topWidth = payload.topWidth
      if (payload.bottomLength !== undefined) doc.bottomLength = payload.bottomLength
      if (payload.bottomWidth !== undefined) doc.bottomWidth = payload.bottomWidth
      if (payload.sheetQuantity !== undefined) doc.sheetQuantity = payload.sheetQuantity
      const up = Math.max(1, doc.upCount ?? 1)
      const bottomL = doc.bottomLength ?? doc.topLength
      const bottomW = doc.bottomWidth ?? doc.topWidth
      const lc = calculateTotalLC(doc.sheetQuantity, doc.topLength, doc.topWidth, bottomL, bottomW)
      return {
        ok: true,
        productionId: doc.id,
        productName: doc.productName,
        customerName: doc.customerName,
        upCount: up,
        topLength: doc.topLength,
        topWidth: doc.topWidth,
        bottomLength: bottomL,
        bottomWidth: bottomW,
        sheetQuantity: doc.sheetQuantity,
        estimatedOutput: doc.sheetQuantity * up,
        lcMultiplier: lc.multiplier,
        totalLC: lc.totalLC,
        updatedWibLabel: '30 Des 2026, 15.40',
      }
    },
    async cancelProduction(payload) {
      const emp = employees.get(payload.telegramUserId)
      if (!emp || emp.role === 'viewer') throw new Error('Tidak memiliki izin batalkan.')
      const doc = savedDocs.get(payload.productionId)
      if (!doc) throw new Error('Pekerjaan tidak ditemukan.')
      if (doc.status === 'cancelled') throw new Error('Pekerjaan sudah dibatalkan.')
      if (
        emp.role !== 'owner' &&
        (doc.telegramUserId !== payload.telegramUserId ||
          (doc.status !== 'in_progress' && doc.status !== 'pending'))
      ) {
        throw new Error('Pekerjaan sudah selesai/terkunci untuk dibatalkan operator.')
      }
      doc.status = 'cancelled'
      doc.cancelReason = payload.reason
      return {
        ok: true,
        productionId: doc.id,
        productName: doc.productName,
        customerName: doc.customerName,
        reason: payload.reason,
        cancelledWibLabel: '30 Des 2026, 15.45',
      }
    },
    async completeProduction(payload) {
      const doc = savedDocs.get(payload.productionId)
      if (!doc) throw new Error('Pekerjaan tidak ditemukan.')
      doc.status = 'completed'
      doc.actualOutput = payload.actualOutput
      doc.rejectQuantity = payload.rejectQuantity
      return {
        ok: true,
        productionId: doc.id,
        productName: doc.productName,
        customerName: doc.customerName,
        actualOutput: payload.actualOutput,
        rejectQuantity: payload.rejectQuantity,
        completedWibLabel: '30 Des 2026, 15.30',
      }
    },
    async createProduction(payload) {
      const emp = employees.get(payload.telegramUserId)!
      const docId = `tg_${payload.idempotencyKey}`
      const duplicate = savedDocs.has(docId)
      if (!duplicate) {
        savedDocs.set(docId, { ...payload, id: docId })
      }
      const lc = calculateTotalLC(
        payload.sheetQuantity,
        payload.topLength,
        payload.topWidth,
        payload.bottomLength ?? payload.topLength,
        payload.bottomWidth ?? payload.topWidth,
      )
      return {
        ok: true,
        duplicate,
        employee: emp,
        customer: customers[0],
        lc,
        productionId: docId,
        createdWibLabel: '30 Des 2026, 15.00',
      }
    },
  }

  const telegram: TelegramClient = {
    async sendMessage(chatId, text, markup) {
      sentMessages.push({
        chatId,
        text,
        hasMarkup: Boolean(markup),
        markupJson: JSON.stringify(markup ?? null),
      })
    },
    async editMessageText(chatId, messageId, text) {
      editedMessages.push({ chatId, messageId, text })
    },
    async answerCallbackQuery(id, text) {
      callbackAnswers.push({ id, text })
    },
  }

  const env = {
    BOT_TOKEN: 'test-bot-token',
    WEBHOOK_SECRET: 'super-secret-webhook-123456',
    FIREBASE_PROJECT_ID: 'affiliate-kpi-7fc41',
    TELEGRAM_ALLOWED_IDS: '111222333,999888777',
  }

  return { env, bridge, telegram, sessions, savedDocs, sentMessages, editedMessages }
}

test('Telegram webhook rejects invalid secret token and unauthorized Telegram user', async () => {
  const { env, bridge, telegram, sentMessages } = createMockHarness()

  const badReq = new Request('https://worker.test/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'wrong' },
    body: JSON.stringify({ update_id: 1 }),
  })
  const badRes = await handleWorkerRequest(badReq, env, { bridge, telegram })
  assert.equal(badRes.status, 401)

  // Unauthorized Telegram ID trying /input even with spoofed first_name "Andi Wijaya"
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 2,
      message: {
        message_id: 10,
        from: { id: 555666777, first_name: 'Andi Wijaya' },
        chat: { id: 555666777, type: 'private' },
        text: '/input',
      },
    },
  })
  assert.match(sentMessages[0].text, /Akses ditolak/)

  // Viewer role cannot start /input
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 3,
      message: {
        message_id: 11,
        from: { id: 999888777, first_name: 'Random' },
        chat: { id: 999888777, type: 'private' },
        text: '/input',
      },
    },
  })
  assert.match(sentMessages[1].text, /tidak dapat melakukan input produksi/)
})

test('Full /input flow with preview confirmation, idempotency, /riwayat, and /batal', async () => {
  const { env, bridge, telegram, savedDocs, sentMessages, editedMessages, sessions } =
    createMockHarness()
  const tgId = 111222333

  const sendText = (updateId: number, text: string) =>
    handleTelegramWebhook({
      env,
      bridge,
      telegram,
      update: {
        update_id: updateId,
        message: {
          message_id: updateId,
          from: { id: tgId, first_name: 'Spoofed Display Name' },
          chat: { id: tgId, type: 'private' },
          text,
        },
      },
    })

  // 1. /input -> customer step
  await sendText(100, '/input')
  const draftId = sessions.get(String(tgId))?.draftId ?? ''
  assert.ok(draftId)
  assert.equal(sentMessages.at(-1)?.hasMarkup, true)

  // 2. Pick customer via inline button
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 101,
      callback_query: {
        id: 'cq-1',
        from: { id: tgId },
        message: { message_id: 100, chat: { id: tgId } },
        data: `cust:${draftId}:cus-a`,
      },
    },
  })

  // 3. Product -> UP (2) -> Top size -> Bottom size -> Quantity -> Status (Sedang Dikerjakan)
  await sendText(102, 'Dus Makanan')
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 1021,
      callback_query: {
        id: 'cq-up',
        from: { id: tgId },
        message: { message_id: 102, chat: { id: tgId } },
        data: `up:${draftId}:2`,
      },
    },
  })
  await sendText(103, '12x20')
  await sendText(104, '14x22')
  await sendText(105, '1.100')
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 1051,
      callback_query: {
        id: 'cq-st',
        from: { id: tgId },
        message: { message_id: 105, chat: { id: tgId } },
        data: `st:${draftId}:in_progress`,
      },
    },
  })

  // Preview must use registered employee name "Andi Wijaya" (NOT spoofed Telegram display name), UP 2, & 2.200 LC
  const previewText = editedMessages.at(-1)?.text ?? ''
  assert.match(previewText, /Andi Wijaya/)
  assert.doesNotMatch(previewText, /Spoofed Display Name/)
  assert.match(previewText, /2 naik per lembar/)
  assert.match(previewText, /2\.200 pcs/)
  assert.match(previewText, /2\.200 LC/)
  assert.equal(savedDocs.size, 0)

  // 4. Confirm & Save
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 106,
      callback_query: {
        id: 'cq-2',
        from: { id: tgId },
        message: { message_id: 105, chat: { id: tgId } },
        data: `confirm:${draftId}`,
      },
    },
  })
  assert.equal(savedDocs.size, 1)
  assert.match(editedMessages.at(-1)?.text ?? '', /Data produksi berhasil disimpan/)

  // 5. /riwayat returns saved record
  await sendText(107, '/riwayat')
  assert.match(sentMessages.at(-1)?.text ?? '', /Dus Makanan/)
  assert.match(sentMessages.at(-1)?.text ?? '', /UP 2/)
  assert.match(sentMessages.at(-1)?.text ?? '', /2\.200 LC/)

  // 6. /selesai marks job completed with actualOutput & reject
  const savedJobId = Array.from(savedDocs.keys())[0]
  await sendText(110, '/selesai')
  const doneDraft = sessions.get(String(tgId))?.draftId ?? ''
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 111,
      callback_query: {
        id: 'cq-donejob',
        from: { id: tgId },
        message: { message_id: 110, chat: { id: tgId } },
        data: `donejob:${doneDraft}:${savedJobId}`,
      },
    },
  })
  await sendText(112, '2180 20')
  assert.equal(savedDocs.get(savedJobId)?.status, 'completed')
  assert.equal(savedDocs.get(savedJobId)?.actualOutput, 2180)
  assert.equal(savedDocs.get(savedJobId)?.rejectQuantity, 20)

  // 7. Quick 1-line /input format goes straight to preview
  await sendText(113, '/input PT Kemasan Jaya | Dus Kue | 12x20 | sama | 600 | 2')
  const quickPreview = sentMessages.at(-1)?.text ?? ''
  assert.match(quickPreview, /Dus Kue/)
  assert.match(quickPreview, /600 LC/)
  assert.match(quickPreview, /1\.200 pcs/)

  // 8. /input then ❌ Batal menu button clears draft; 📝 Input Produksi menu button opens wizard
  await sendText(114, '📝 Input Produksi')
  assert.ok(sessions.has(String(tgId)))
  await sendText(115, '❌ Batal')
  assert.equal(sessions.has(String(tgId)), false)
  await sendText(116, '/menu')
  assert.match(sentMessages.at(-1)?.text ?? '', /Menu cepat aktif/)
})

test('/start name-based registration enforces strict 1 Telegram ID = 1 Employee', async () => {
  const { env, bridge, telegram, sentMessages, editedMessages, sessions } = createMockHarness()
  const newTgId = 444555666
  const secondTgId = 777666555
  const allowedEnv = {
    ...env,
    TELEGRAM_ALLOWED_IDS: '',
  }

  // 1. User baru ketik /start -> diminta ketik nama karyawan
  await handleTelegramWebhook({
    env: allowedEnv,
    bridge,
    telegram,
    update: {
      update_id: 200,
      message: {
        message_id: 200,
        from: { id: newTgId, first_name: 'Siti' },
        chat: { id: newTgId, type: 'private' },
        text: '/start',
      },
    },
  })
  assert.match(sentMessages.at(-1)?.text ?? '', /Ketik <b>Nama Karyawan<\/b>/)

  // 2. User ketik "Siti" -> muncul tombol pilih Siti Rahma
  await handleTelegramWebhook({
    env: allowedEnv,
    bridge,
    telegram,
    update: {
      update_id: 201,
      message: {
        message_id: 201,
        from: { id: newTgId, first_name: 'Siti' },
        chat: { id: newTgId, type: 'private' },
        text: 'Siti',
      },
    },
  })
  const draftId = sessions.get(String(newTgId))?.draftId ?? ''
  assert.ok(draftId)

  // 3. Klik Pilih Siti Rahma -> tercatat pending ACC Owner
  await handleTelegramWebhook({
    env: allowedEnv,
    bridge,
    telegram,
    update: {
      update_id: 202,
      callback_query: {
        id: 'cq-bind-1',
        from: { id: newTgId },
        message: { message_id: 201, chat: { id: newTgId } },
        data: `bind:${draftId}:emp-siti`,
      },
    },
  })
  assert.match(editedMessages.at(-1)?.text ?? '', /Setujui Telegram/)

  // 4. ID yang sama mencoba /start ulang -> ditahan di akun Siti Rahma (1 ID = 1 karyawan)
  await handleTelegramWebhook({
    env: allowedEnv,
    bridge,
    telegram,
    update: {
      update_id: 203,
      message: {
        message_id: 203,
        from: { id: newTgId, first_name: 'Siti' },
        chat: { id: newTgId, type: 'private' },
        text: '/start',
      },
    },
  })
  assert.match(sentMessages.at(-1)?.text ?? '', /Siti Rahma/)
  assert.match(sentMessages.at(-1)?.text ?? '', /Menunggu persetujuan Owner/)

  // 5. Telegram ID lain mencoba merebut emp-siti -> ditolak (1 ID = 1 karyawan)
  const conflictRes = await bridge.requestEmployeeBinding(String(secondTgId), 'emp-siti')
  assert.equal(conflictRes.ok, false)
  assert.match(conflictRes.error ?? '', /sudah terhubung/)

  // 6. Telegram ID Siti mencoba mengikat karyawan kedua -> ditolak (1 ID = 1 karyawan)
  const secondClaimRes = await bridge.requestEmployeeBinding(String(newTgId), 'emp-andi')
  assert.equal(secondClaimRes.ok, false)
  assert.match(secondClaimRes.error ?? '', /1 Telegram ID hanya untuk 1 karyawan/)
})

test('Telegram Bot /revisi (✏️ Revisi / Batalkan) updates LC, cancels job, and enforces lock', async () => {
  const { env, bridge, telegram, sessions, savedDocs, sentMessages, editedMessages } =
    createMockHarness()
  const tgId = 111222333

  await bridge.createProduction({
    telegramUserId: String(tgId),
    idempotencyKey: 'job-rev-1',
    customerId: 'cus-a',
    customerName: 'PT Kemasan Jaya',
    productName: 'Dus Makanan',
    upCount: 2,
    topLength: 12,
    topWidth: 20,
    bottomLength: 14,
    bottomWidth: 22,
    sheetQuantity: 1100,
    status: 'in_progress',
  })
  await bridge.createProduction({
    telegramUserId: String(tgId),
    idempotencyKey: 'job-rev-2',
    customerId: 'cus-a',
    customerName: 'PT Kemasan Jaya',
    productName: 'Dus Minuman',
    upCount: 1,
    topLength: 10,
    topWidth: 15,
    bottomLength: 10,
    bottomWidth: 15,
    sheetQuantity: 500,
    status: 'in_progress',
  })
  await bridge.createProduction({
    telegramUserId: String(tgId),
    idempotencyKey: 'job-done-locked',
    customerId: 'cus-a',
    customerName: 'PT Kemasan Jaya',
    productName: 'Dus Terkunci',
    upCount: 1,
    topLength: 10,
    topWidth: 15,
    bottomLength: 10,
    bottomWidth: 15,
    sheetQuantity: 300,
    status: 'completed',
    actualOutput: 300,
  })

  const sendText = (id: number, text: string) =>
    handleTelegramWebhook({
      env,
      bridge,
      telegram,
      update: {
        update_id: id,
        message: {
          message_id: id,
          from: { id: tgId, first_name: 'Andi' },
          chat: { id: tgId, type: 'private' },
          text,
        },
      },
    })

  const sendCb = (id: number, data: string) =>
    handleTelegramWebhook({
      env,
      bridge,
      telegram,
      update: {
        update_id: id,
        callback_query: {
          id: `cq-${id}`,
          from: { id: tgId },
          message: { message_id: id - 1, chat: { id: tgId } },
          data,
        },
      },
    })

  // 1. Buka /revisi via tombol menu -> hanya 2 job in_progress yang muncul (completed tidak muncul)
  await sendText(301, '✏️ Revisi / Batalkan')
  const draftId = sessions.get(String(tgId))?.draftId
  assert.ok(draftId)
  const menuPrompt = sentMessages.at(-1)?.text ?? ''
  const menuButtons = sentMessages.at(-1)?.markupJson ?? ''
  assert.match(menuPrompt, /direvisi atau dibatalkan/)
  assert.match(menuButtons, /Dus Makanan/)
  assert.match(menuButtons, /Dus Minuman/)
  assert.doesNotMatch(menuButtons, /Dus Terkunci/)

  // 2. Pilih job-rev-1 -> revisi jumlah lembar ke 1.500 -> LC menjadi 3.000 (12x20 vs 14x22 = 2x)
  await sendCb(302, `revjob:${draftId}:tg_job-rev-1`)
  assert.match(editedMessages.at(-1)?.text ?? '', /Dus Makanan/)
  await sendCb(303, `revfield:${draftId}:qty`)
  await sendText(304, '1.500')
  assert.equal(savedDocs.get('tg_job-rev-1')?.sheetQuantity, 1500)
  assert.match(sentMessages.at(-1)?.text ?? '', /3\.000 LC/)

  // 3. Revisi ukuran job-rev-1 jadi 12x20 | sama -> LC otomatis turun ke 1.500 LC (1x)
  await sendText(305, '/revisi')
  const draft2 = sessions.get(String(tgId))?.draftId
  assert.ok(draft2)
  await sendCb(306, `revjob:${draft2}:tg_job-rev-1`)
  await sendCb(307, `revfield:${draft2}:size`)
  await sendText(308, '12x20 | sama')
  assert.equal(savedDocs.get('tg_job-rev-1')?.bottomLength, 12)
  assert.equal(savedDocs.get('tg_job-rev-1')?.bottomWidth, 20)
  assert.match(sentMessages.at(-1)?.text ?? '', /1\.500 LC/)

  // 4. Batalkan job-rev-2 lewat alasan cepat
  await sendText(309, '/revisi')
  const draft3 = sessions.get(String(tgId))?.draftId
  assert.ok(draft3)
  await sendCb(310, `revjob:${draft3}:tg_job-rev-2`)
  await sendCb(311, `revfield:${draft3}:cancel`)
  await sendCb(312, `revcancelfast:${draft3}`)
  assert.equal(savedDocs.get('tg_job-rev-2')?.status, 'cancelled')
  assert.match(editedMessages.at(-1)?.text ?? '', /Dibatalkan/)

  // 5. Operator tidak bisa merevisi atau membatalkan job yang sudah completed
  await assert.rejects(
    () =>
      bridge.reviseProduction({
        telegramUserId: String(tgId),
        productionId: 'tg_job-done-locked',
        sheetQuantity: 999,
      }),
    /terkunci/,
  )
  await assert.rejects(
    () =>
      bridge.cancelProduction({
        telegramUserId: String(tgId),
        productionId: 'tg_job-done-locked',
        reason: 'Test',
      }),
    /terkunci/,
  )
})

test('Telegram Bot /selesai keeps callback_data <= 64 bytes on long IDs and surfaces errors', async () => {
  const { env, bridge, telegram, sessions, savedDocs, sentMessages, editedMessages } =
    createMockHarness()
  const tgId = 111222333

  // Simulasikan ID dokumen panjang hasil input Telegram (36+ karakter)
  await bridge.createProduction({
    telegramUserId: String(tgId),
    idempotencyKey: '111222333_987654321_longid_abcdef',
    customerId: 'cus-a',
    customerName: 'PT Kemasan Jaya',
    productName: 'Box Panjang ID',
    upCount: 2,
    topLength: 12,
    topWidth: 20,
    bottomLength: 12,
    bottomWidth: 20,
    sheetQuantity: 700,
    status: 'in_progress',
  })

  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 987654322,
      message: {
        message_id: 401,
        from: { id: tgId, first_name: 'Andi' },
        chat: { id: tgId, type: 'private' },
        text: '/selesai',
      },
    },
  })

  const markupRaw = sentMessages.at(-1)?.markupJson ?? '{}'
  const parsed = JSON.parse(markupRaw) as { inline_keyboard?: Array<Array<{ callback_data: string }>> }
  const callbacks = (parsed.inline_keyboard ?? []).flat().map((b) => b.callback_data)
  assert.ok(callbacks.length >= 2)
  for (const cb of callbacks) {
    assert.ok(Buffer.byteLength(cb, 'utf8') <= 64, `callback_data "${cb}" melebihi 64 byte`)
  }

  const draftId = sessions.get(String(tgId))?.draftId ?? ''
  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 987654323,
      callback_query: {
        id: 'cq-long-1',
        from: { id: tgId },
        message: { message_id: 401, chat: { id: tgId } },
        data: `donejob:${draftId}:#0`,
      },
    },
  })
  assert.match(editedMessages.at(-1)?.text ?? '', /Box Panjang ID/)

  await handleTelegramWebhook({
    env,
    bridge,
    telegram,
    update: {
      update_id: 987654324,
      callback_query: {
        id: 'cq-long-2',
        from: { id: tgId },
        message: { message_id: 401, chat: { id: tgId } },
        data: `donefast:${draftId}`,
      },
    },
  })
  assert.equal(savedDocs.get('tg_111222333_987654321_longid_abcdef')?.status, 'completed')

  // Jika backend error saat /selesai, bot wajib kirim pesan error (bukan diam tanpa feedback)
  const failingBridge = {
    ...bridge,
    async listOpenJobs() {
      throw new Error('Simulasi koneksi Firestore terputus')
    },
  }
  await handleTelegramWebhook({
    env,
    bridge: failingBridge,
    telegram,
    update: {
      update_id: 987654325,
      message: {
        message_id: 402,
        from: { id: tgId, first_name: 'Andi' },
        chat: { id: tgId, type: 'private' },
        text: '/selesai',
      },
    },
  })
  assert.match(sentMessages.at(-1)?.text ?? '', /Gagal memproses perintah/)
  assert.match(sentMessages.at(-1)?.text ?? '', /Simulasi koneksi Firestore terputus/)
})
