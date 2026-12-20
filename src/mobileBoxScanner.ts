import { validImei } from './domain'

export type MobileBoxCodes = {
  imei1?: string
  imei2?: string
  imeis: string[]
  serial?: string
}

export function parseMobileBoxCode(raw: string): MobileBoxCodes {
  const value = raw.trim()
  if (!value) throw new Error('Scan a valid IMEI or serial barcode.')

  const imei1 = value.match(/\bIMEI\s*1\s*[:=#-]?\s*(\d{15})/i)?.[1]
  const imei2 = value.match(/\bIMEI\s*2\s*[:=#-]?\s*(\d{15})/i)?.[1]
  const imeis = [...new Set([...value.matchAll(/\d{15}/g)].map(match => match[0]))]
  if (imeis.some(imei => !validImei(imei))) throw new Error('The scanned IMEI is invalid. Scan its 15-digit IMEI barcode.')

  const serial = value.match(/\b(?:SERIAL(?:\s*(?:NO|NUMBER))?|S\/N|SN)\b\s*[:=#-]?\s*([A-Z0-9][A-Z0-9-]{2,79})/i)?.[1]
    ?? (!imeis.length && !/^\d{8,15}$/.test(value) && /^[A-Z0-9][A-Z0-9-]{2,79}$/i.test(value) ? value : undefined)
  if (!imei1 && !imei2 && !imeis.length && !serial) throw new Error('Scan a valid IMEI or serial barcode.')

  return { imei1, imei2, imeis, serial: serial?.toUpperCase() }
}
