/**
 * CLOUDFLARE WORKER — TELEGRAM WEBHOOK & MIDDLEWARE KPI POND HOMYPACK
 *
 * Alur: Telegram -> Cloudflare Worker (validasi WEBHOOK_SECRET + whitelist)
 *       -> Firebase Cloud Functions Admin SDK -> Cloud Firestore.
 */
import { createCloudFunctionsBridge, type TelegramWorkerEnv } from './backendBridge.ts'
import { handleTelegramWebhook, type TelegramUpdate } from './botHandler.ts'
import { constantTimeEqual } from './pondLogic.ts'
import { createTelegramClient } from './telegramApi.ts'

export async function handleWorkerRequest(
  request: Request,
  env: TelegramWorkerEnv,
  deps?: {
    bridge?: ReturnType<typeof createCloudFunctionsBridge>
    telegram?: ReturnType<typeof createTelegramClient>
  },
): Promise<Response> {
  const url = new URL(request.url)

  if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'homypack-telegram-bot-worker',
        version: '2026-12-30-r2',
        projectId: env.FIREBASE_PROJECT_ID,
        timezone: env.TIMEZONE || 'Asia/Jakarta',
        backendMode: env.FIREBASE_FUNCTIONS_URL ? 'cloud_functions' : 'firestore_rest_spark',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  if (request.method === 'POST' && (url.pathname === '/webhook' || url.pathname === '/')) {
    const incomingSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? ''
    if (!env.WEBHOOK_SECRET || !constantTimeEqual(incomingSecret, env.WEBHOOK_SECRET)) {
      return new Response(JSON.stringify({ error: 'Unauthorized webhook secret' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (!env.BOT_TOKEN) {
      return new Response(JSON.stringify({ error: 'BOT_TOKEN belum dikonfigurasi.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    try {
      const update = (await request.json()) as TelegramUpdate
      const bridge = deps?.bridge ?? createCloudFunctionsBridge(env)
      const telegram = deps?.telegram ?? createTelegramClient(env.BOT_TOKEN)
      await handleTelegramWebhook({ env, bridge, telegram, update })
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Telegram Worker Error'
      console.error('[TelegramWorker]', msg)
      return new Response(JSON.stringify({ ok: false, error: msg }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }
  }

  return new Response(JSON.stringify({ error: 'Not Found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  })
}

export default {
  async fetch(request: Request, env: TelegramWorkerEnv): Promise<Response> {
    return handleWorkerRequest(request, env)
  },
}
