import { describe, expect, it } from 'vitest'
import { categoryLabelCode, readCategoryLabel, resolveLabelCategory } from '../src/categoryLabels'
import { paise } from '../src/domain'

const covers = { id: '284e6615-55f7-45ba-8ac4-5a47b84f3e12', name: 'Back Covers' }
const chargers = { id: '29986ad8-3063-4ed5-9f99-c8c5c1a7fab0', name: 'Chargers' }

describe('category price labels', () => {
  it('uses a stable code for each category and price in paise', () => {
    const price = paise('149.95')
    const code = categoryLabelCode(covers.id, price)
    const label = readCategoryLabel(code.toLowerCase())!
    expect(label.rate).toBe(14995)
    expect(resolveLabelCategory([covers, chargers], label.key)).toEqual(covers)
    expect(categoryLabelCode(covers.id, price)).toBe(code)
    expect(categoryLabelCode(chargers.id, price)).not.toBe(code)
    expect(categoryLabelCode(covers.id, price + 1)).not.toBe(code)
  })

  it('rejects corrupted labels and returns no category for a code from elsewhere', () => {
    const code = categoryLabelCode(covers.id, 20000)
    expect(readCategoryLabel(code.slice(0, -1) + (code.endsWith('0') ? '1' : '0'))).toBeNull()
    expect(readCategoryLabel('8901234567890')).toBeNull()
    expect(resolveLabelCategory([chargers], readCategoryLabel(code)!.key)).toBeUndefined()
  })

  it('refuses an ambiguous category and prices that cannot be billed', () => {
    const first = { id: '284e6615-55f7-45ba-8ac4-000000000000', name: 'First' }
    const second = { id: '29986ad8-3063-4ed5-9f99-000005f5e100', name: 'Second' }
    const key = readCategoryLabel(categoryLabelCode(first.id, 5000))!.key
    expect(() => resolveLabelCategory([first, second], key)).toThrow('more than one category')
    for (const invalid of [0, -1, 1.5, 2_147_483_648]) expect(() => categoryLabelCode(covers.id, invalid)).toThrow('selling price')
  })
})
