import { describe, expect, it } from 'vitest'
import { parseMobileBoxCode } from '../src/mobileBoxScanner'

describe('mobile box barcode parsing', () => {
  it('recognizes plain IMEI barcodes', () => {
    expect(parseMobileBoxCode('490154203237519')).toEqual({
      imei1: undefined, imei2: undefined, imeis: ['490154203237519'], serial: undefined,
    })
  })

  it('extracts labeled IMEIs and serials from a box QR code', () => {
    expect(parseMobileBoxCode('IMEI 1: 490154203237519; IMEI 2: 356938035643809; S/N: ABC12345')).toEqual({
      imei1: '490154203237519', imei2: '356938035643809',
      imeis: ['490154203237519','356938035643809'], serial: 'ABC12345',
    })
  })

  it('recognizes serial barcodes and rejects unrelated or malformed codes', () => {
    expect(parseMobileBoxCode('SN: ABC12345').serial).toBe('ABC12345')
    expect(() => parseMobileBoxCode('1234567890123')).toThrow('Scan a valid IMEI or serial barcode.')
    expect(() => parseMobileBoxCode('IMEI 1: 49015420323751')).toThrow('Scan a valid IMEI or serial barcode.')
  })
})
