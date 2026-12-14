import { createClient } from '@supabase/supabase-js'
import type { Shop } from './domain'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const supabase = url && key ? createClient(url, key) : null

export function db() {
  if (!supabase) throw new Error('Connect the V2 Supabase development project to continue.')
  return supabase
}

export function result<T>(response: { data: unknown; error: { message: string } | null }): T {
  if (response.error) throw new Error(response.error.message)
  return response.data as T
}

export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function rpc<T>(name: string, args: Record<string, unknown>) {
  return result<T>(await db().rpc(name, args))
}

export async function shopLogo(shop: Shop) {
  if (shop.logo_path) {
    return result<{ signedUrl: string }>(await db().storage.from('shop-branding').createSignedUrl(shop.logo_path, 3600)).signedUrl
  }
}

export const invoiceFields = '*,sales_invoice_items(*),payments(method,amount),sales_returns(amount,refunded)'

export async function allRows<T>(table: string, shop: string, select = '*', order = 'created_at', filters: Record<string, string | number | boolean> = {}) {
  const records: T[] = []
  const size = 500
  for (let start = 0; ; start += size) {
    let request = db().from(table).select(select).eq('shop_id', shop)
    for (const [column, value] of Object.entries(filters)) request = request.eq(column, value)
    const rows = result<T[]>(await request.order(order).range(start, start + size - 1))
    records.push(...rows)
    if (rows.length < size) return records
  }
}

