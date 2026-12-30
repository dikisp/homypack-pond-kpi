/**
 * BUSINESS LOGIC PRODUKSI & POND — TELEGRAM BOT WORKER
 * Identik 100% dengan src/engine/pondPricing.ts website HOMYPACK.
 */

function cleanDim(v: number): number {
  return Math.round(Number(v || 0) * 10_000) / 10_000
}

export function normalizeDimensions(length: number, width: number): [number, number] {
  const a = cleanDim(length)
  const b = cleanDim(width)
  return a <= b ? [a, b] : [b, a]
}

export function areDimensionsEqual(
  topLength: number,
  topWidth: number,
  bottomLength: number,
  bottomWidth: number,
): boolean {
  const [t1, t2] = normalizeDimensions(topLength, topWidth)
  const [b1, b2] = normalizeDimensions(bottomLength, bottomWidth)
  return t1 > 0 && t2 > 0 && t1 === b1 && t2 === b2
}

export function calculateTotalLC(
  quantity: number,
  topLength: number,
  topWidth: number,
  bottomLength: number,
  bottomWidth: number,
): { dimensionsMatch: boolean; multiplier: 1 | 2; totalLC: number } {
  const dimensionsMatch = areDimensionsEqual(topLength, topWidth, bottomLength, bottomWidth)
  const multiplier: 1 | 2 = dimensionsMatch ? 1 : 2
  const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 0
  return {
    dimensionsMatch,
    multiplier,
    totalLC: Math.round(safeQty * multiplier),
  }
}

export function parseDimensionInput(raw: string): { length: number; width: number } | null {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/cm/g, '')
    .replace(/,/g, '.')
    .trim()
  const match = /^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)$/.exec(cleaned)
  if (!match) return null
  const length = Number(match[1])
  const width = Number(match[2])
  if (!Number.isFinite(length) || !Number.isFinite(width) || length <= 0 || width <= 0) {
    return null
  }
  return { length, width }
}

export function parseQuantityInput(raw: string): number | null {
  const digits = String(raw ?? '')
    .replace(/[.\s,_]/g, '')
    .trim()
  if (!/^\d+$/.test(digits)) return null
  const n = Number(digits)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n)
}

export function fmtCountId(n: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(n || 0))
}

export function formatJakartaNow(date: Date = new Date()): string {
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  })
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}
