/**
 * POND PRICING ENGINE — HOMYPACK ERP
 * Pure calculation engine (terpisah dari UI & dipakai ulang oleh billing/Cloud Functions).
 *
 * Aturan resmi:
 *  1. Normalisasi ukuran atas & bawah: min × max (mis. 12×20 == 20×12).
 *  2. Pengali pond:
 *     - ukuran atas == ukuran bawah → multiplier = 1
 *     - ukuran atas != ukuran bawah → multiplier = 2
 *  3. Total hitungan pond:
 *     totalPondCount = quantity × multiplier
 *  4. Dasar tagihan per 1.000 lembar (pembulatan ke atas per item pekerjaan secara terpisah):
 *     billingQuantity = Math.ceil(totalPondCount / 1000) × 1000
 *  5. Biaya item:
 *     totalPrice = (billingQuantity / 1000) × customerPricePer1000
 */

export interface PondCostInput {
  topLength: number
  topWidth: number
  bottomLength: number
  bottomWidth: number
  quantity: number
  pricePer1000?: number | null
}

export interface PondCostResult {
  valid: boolean
  validationErrors: string[]
  normalizedTop: [number, number]
  normalizedBottom: [number, number]
  dimensionsMatch: boolean
  multiplier: 1 | 2
  quantity: number
  totalPondCount: number
  billingQuantity: number
  pricePer1000: number | null
  hasValidPrice: boolean
  totalPrice: number | null
}

function cleanDim(v: number): number {
  return Math.round(Number(v || 0) * 10_000) / 10_000
}

/** Normalisasi orientasi panjang & lebar: [sisiPendek, sisiPanjang]. */
export function normalizeDimensions(length: number, width: number): [number, number] {
  const a = cleanDim(length)
  const b = cleanDim(width)
  return a <= b ? [a, b] : [b, a]
}

/** Membandingkan ukuran atas & bawah setelah normalisasi orientasi (12×20 == 20×12). */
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

/** Pengali pond / LC: 1 jika ukuran atas = bawah, 2 jika berbeda. */
export function getPondMultiplier(
  topLength: number,
  topWidth: number,
  bottomLength: number,
  bottomWidth: number,
): 1 | 2 {
  return areDimensionsEqual(topLength, topWidth, bottomLength, bottomWidth) ? 1 : 2
}

/**
 * Menghitung Total LC berdasarkan ukuran atas & bawah (normalisasi orientasi 12×20 == 20×12):
 * - Ukuran sama: totalLC = jumlahProduksi (multiplier = 1)
 * - Ukuran berbeda: totalLC = jumlahProduksi × 2 (multiplier = 2)
 */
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

export function calculateBillingQuantity(totalPondCount: number): number {
  if (!Number.isFinite(totalPondCount) || totalPondCount <= 0) return 0
  return Math.ceil(totalPondCount / 1000) * 1000
}

export function isValidPricePer1000(price: unknown): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price > 0
}

/** Menghitung seluruh rincian biaya untuk 1 item pekerjaan pond. */
export function calculatePondJobCost(input: PondCostInput): PondCostResult {
  const errors: string[] = []
  const topL = Number(input.topLength)
  const topW = Number(input.topWidth)
  const botL = Number(input.bottomLength)
  const botW = Number(input.bottomWidth)
  const qty = Number(input.quantity)

  if (!Number.isFinite(topL) || topL <= 0 || !Number.isFinite(topW) || topW <= 0) {
    errors.push('Ukuran atas (panjang dan lebar) wajib lebih dari 0.')
  }
  if (!Number.isFinite(botL) || botL <= 0 || !Number.isFinite(botW) || botW <= 0) {
    errors.push('Ukuran bawah (panjang dan lebar) wajib lebih dari 0.')
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    errors.push('Jumlah produksi harus lebih dari 0.')
  }

  const normalizedTop = normalizeDimensions(topL, topW)
  const normalizedBottom = normalizeDimensions(botL, botW)
  const dimensionsMatch =
    errors.length === 0 ? areDimensionsEqual(topL, topW, botL, botW) : false
  const multiplier: 1 | 2 = dimensionsMatch ? 1 : 2

  const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0
  const totalPondCount = safeQty * multiplier
  const billingQuantity = calculateBillingQuantity(totalPondCount)

  const hasValidPrice = isValidPricePer1000(input.pricePer1000)
  const pricePer1000 = hasValidPrice ? Number(input.pricePer1000) : null
  if (!hasValidPrice) {
    errors.push('Harga customer per 1.000 lembar belum tersedia.')
  }

  const totalPrice =
    errors.length === 0 && pricePer1000 !== null
      ? Math.round((billingQuantity / 1000) * pricePer1000)
      : null

  return {
    valid: errors.length === 0,
    validationErrors: errors,
    normalizedTop,
    normalizedBottom,
    dimensionsMatch,
    multiplier,
    quantity: safeQty,
    totalPondCount,
    billingQuantity,
    pricePer1000,
    hasValidPrice,
    totalPrice,
  }
}

/** Menjumlahkan subtotal item yang sudah dibulatkan masing-masing per 1.000 lembar. */
export function sumRoundedJobSubtotals(
  items: Array<{ subtotal: number | null }>,
): number | null {
  if (items.length === 0) return 0
  if (items.some((it) => it.subtotal === null || !Number.isFinite(it.subtotal))) {
    return null
  }
  return items.reduce((sum, it) => sum + (it.subtotal ?? 0), 0)
}
