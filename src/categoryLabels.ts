import type { Category } from './domain'

const prefix = 'VC'
const pattern = /^VC([0-9]{8})([1-9][0-9]{0,9})([0-9]{2})$/
const maxRate = 2_147_483_647

function categoryKey(id: string) {
  // Keep the Code 128 payload compact and check for ambiguous keys within the shop.
  return String(parseInt(id.slice(-12), 16) % 100_000_000).padStart(8, '0')
}

function checksum(payload: string) {
  return String(BigInt(payload) % 97n).padStart(2, '0')
}

export function categoryLabelCode(categoryId: string, rate: number) {
  if (!Number.isInteger(rate) || rate <= 0 || rate > maxRate) {
    throw new Error('Enter a selling price between ₹0.01 and ₹2,14,74,836.47.')
  }
  const payload = categoryKey(categoryId) + rate
  return prefix + payload + checksum(payload)
}

export function readCategoryLabel(code: string) {
  const match = pattern.exec(code.trim().toUpperCase())
  if (!match) return null
  const [, key, price, check] = match
  const rate = Number(price)
  if (rate > maxRate || checksum(key + price) !== check) return null
  return { key, rate }
}

export function resolveLabelCategory(categories: Category[], key: string) {
  const matches = categories.filter(category => categoryKey(category.id) === key)
  if (matches.length > 1) throw new Error('This barcode matches more than one category. Use the product barcode at checkout.')
  return matches[0]
}
