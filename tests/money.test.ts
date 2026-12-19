import { describe, expect, it } from 'vitest'
import { invoiceIssueFields, invoiceIssueTime, isPhoneCategory, itemTotals, paise, validImei } from '../src/domain'
import { billHeader, defaultShop, suppliedBillHeader } from '../src/branding'

describe('billing math', () => {
  const line = { rate: 20000, qty: 1, gst_bps: 1800, discount: 0 }
  it('validates IMEI length without requiring a check digit', () => {
    expect(validImei('490154203237518')).toBe(true)
    expect(validImei('490154203237519')).toBe(true)
    expect(validImei('49015420323751')).toBe(false)
    expect(validImei('49015420323751a')).toBe(false)
  })

  it('keeps the advertised amount for inclusive tax', () => {
    expect(itemTotals(line,'inclusive')).toEqual({ taxable: 16949, tax: 3051, total: 20000 })
  })

  describe('phone product category', () => {
    it('recognizes the Mobile Phones category and its previous alias', () => {
      expect(isPhoneCategory(' Mobile Phones ')).toBe(true)
      expect(isPhoneCategory('PHONES')).toBe(true)
      expect(isPhoneCategory('Chargers')).toBe(false)
    })
  })
  it('subtracts discounts before adding exclusive tax', () => {
    expect(itemTotals({ ...line, qty: 2, discount: 5000 },'exclusive')).toEqual({ taxable: 35000, tax: 6300, total: 41300 })
  })
  it('uses integer currency units and rejects fractions of a paise', () => {
    expect(paise('123.45')).toBe(12345)
    expect(() => paise('1.234')).toThrow()
  })
  it('keeps the supplied artwork by default on every paper size', () => {
    for (const paper of ['58mm','80mm','A5','A4'] as const) expect(billHeader(defaultShop,paper)).toBe(suppliedBillHeader)
    expect(billHeader({ ...defaultShop,use_paper_artwork: true },'A4')).toBe('/logo/header-a4.png')
  })
})

describe('invoice issue date and time', () => {
  it('prefills India time and preserves seconds on a customer-only edit', () => {
    const issued = '2026-03-31T18:34:53Z'
    expect(invoiceIssueFields(issued)).toEqual({ date:'2026-04-01',time:'00:04' })
    expect(invoiceIssueTime(issued,'2026-04-01','00:04')).toBe(issued)
  })

  it('converts a revised date and time from India time to the stored instant', () => {
    expect(invoiceIssueTime('2026-03-31T18:34:53Z','2025-03-15','09:32')).toBe('2025-03-15T04:02:00.000Z')
  })
})

