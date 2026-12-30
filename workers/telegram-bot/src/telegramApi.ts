/**
 * TELEGRAM BOT API CLIENT
 * Hanya berjalan di Cloudflare Worker menggunakan secret BOT_TOKEN.
 */

export interface InlineButton {
  text: string
  callback_data: string
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineButton[][]
}

export interface KeyboardButton {
  text: string
}

export interface ReplyKeyboardMarkup {
  keyboard: KeyboardButton[][]
  resize_keyboard?: boolean
  is_persistent?: boolean
}

export type TelegramReplyMarkup = InlineKeyboardMarkup | ReplyKeyboardMarkup

export interface TelegramClient {
  sendMessage: (chatId: number, text: string, replyMarkup?: TelegramReplyMarkup) => Promise<void>
  editMessageText: (
    chatId: number,
    messageId: number,
    text: string,
    replyMarkup?: InlineKeyboardMarkup,
  ) => Promise<void>
  answerCallbackQuery: (callbackQueryId: string, text?: string) => Promise<void>
}

export function escapeTelegramHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function createTelegramClient(botToken: string): TelegramClient {
  const callApi = async (
    method: string,
    payload: Record<string, unknown>,
    ignoreError = false,
  ) => {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!resp.ok) {
      const errText = await resp.text()
      console.warn(`[Telegram:${method}] HTTP ${resp.status}: ${errText}`)
      if (method === 'editMessageText' && errText.includes('message is not modified')) {
        return
      }
      if (!ignoreError) {
        throw new Error(`Telegram ${method} HTTP ${resp.status}: ${errText}`)
      }
    }
  }

  return {
    sendMessage: (chatId, text, replyMarkup) =>
      callApi('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    editMessageText: (chatId, messageId, text, replyMarkup) =>
      callApi('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    answerCallbackQuery: (callbackQueryId, text) =>
      callApi(
        'answerCallbackQuery',
        {
          callback_query_id: callbackQueryId,
          ...(text ? { text } : {}),
        },
        true,
      ),
  }
}
