export interface FonnteSendResult {
  ok: boolean
  rawResponse: string
  errorMessage?: string
}

/**
 * Mengirim pesan WhatsApp melalui REST API Fonnte.
 * Token wajib berasal dari Cloudflare Worker Secret (FONNTE_TOKEN).
 */
export async function sendViaFonnte(
  token: string,
  targetPhone: string,
  message: string,
): Promise<FonnteSendResult> {
  if (!token) {
    return {
      ok: false,
      rawResponse: JSON.stringify({ status: false, reason: 'FONNTE_TOKEN belum dikonfigurasi' }),
      errorMessage: 'FONNTE_TOKEN belum dikonfigurasi di Cloudflare Worker Secrets.',
    }
  }
  if (!targetPhone) {
    return {
      ok: false,
      rawResponse: JSON.stringify({ status: false, reason: 'Nomor WhatsApp customer kosong' }),
      errorMessage: 'Nomor WhatsApp customer kosong.',
    }
  }

  const form = new URLSearchParams()
  form.set('target', targetPhone)
  form.set('message', message)
  form.set('countryCode', '62')

  const resp = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  })

  return parseFonnteResponse(resp)
}

/**
 * Mengirim file PDF invoice langsung ke WhatsApp customer via Fonnte API (multipart/form-data).
 */
export async function sendFileViaFonnte(
  token: string,
  targetPhone: string,
  caption: string,
  fileBytes: Uint8Array,
  filename: string,
): Promise<FonnteSendResult> {
  if (!token) {
    return {
      ok: false,
      rawResponse: JSON.stringify({ status: false, reason: 'FONNTE_TOKEN belum dikonfigurasi' }),
      errorMessage: 'FONNTE_TOKEN belum dikonfigurasi di Cloudflare Worker Secrets.',
    }
  }
  if (!targetPhone) {
    return {
      ok: false,
      rawResponse: JSON.stringify({ status: false, reason: 'Nomor WhatsApp customer kosong' }),
      errorMessage: 'Nomor WhatsApp customer kosong.',
    }
  }

  const form = new FormData()
  form.set('target', targetPhone)
  form.set('message', caption)
  form.set('countryCode', '62')
  form.set('filename', filename)
  const pdfCopy = new Uint8Array(fileBytes.length)
  pdfCopy.set(fileBytes)
  form.set('file', new Blob([pdfCopy.buffer], { type: 'application/pdf' }), filename)

  const resp = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: {
      Authorization: token,
    },
    body: form,
  })

  return parseFonnteResponse(resp)
}

async function parseFonnteResponse(resp: Response): Promise<FonnteSendResult> {
  const text = await resp.text()
  let parsedStatus = false
  try {
    const json = JSON.parse(text) as { status?: boolean; reason?: string }
    parsedStatus = Boolean(json.status)
    if (!resp.ok || !parsedStatus) {
      return {
        ok: false,
        rawResponse: text,
        errorMessage: json.reason ?? `HTTP ${resp.status}`,
      }
    }
  } catch {
    if (!resp.ok) {
      return {
        ok: false,
        rawResponse: text,
        errorMessage: `HTTP ${resp.status}`,
      }
    }
    parsedStatus = true
  }

  return {
    ok: parsedStatus,
    rawResponse: text,
  }
}
