// deno-lint-ignore no-import-prefix -- Keep the function deployable as a single file in the Supabase Dashboard.
import { createClient } from 'npm:@supabase/supabase-js@2'

const origin = Deno.env.get('APP_ORIGIN') ?? 'http://localhost:5173'
const roles = ['admin', 'manager', 'staff']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  Vary: 'Origin',
}

const reply = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers })

Deno.serve(async (request: Request) => {
  if (request.headers.get('Origin') !== origin) return reply({ error: 'This app origin is unavailable.' }, 403)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return reply({ error: 'Method unavailable.' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return reply({ error: 'Sign in to create staff accounts.' }, 401)

  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  })
  const { data: { user } } = await caller.auth.getUser(authorization.slice(7))
  if (!user) return reply({ error: 'Sign in to create staff accounts.' }, 401)

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ error: 'Invalid request.' }, 400)
  }
  const { shop, name, email, password, role } = body as Record<string, unknown>
  if (typeof shop !== 'string' || !uuid.test(shop) || typeof role !== 'string' || !roles.includes(role)) {
    return reply({ error: 'Choose a valid staff role.' }, 400)
  }
  const fullName = typeof name === 'string' ? name.trim() : ''
  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (!fullName || fullName.length > 140 || address.length > 250 || !/^[^\s@]+@[^\s@]+$/.test(address)) {
    return reply({ error: 'Enter a name and a valid email address.' }, 400)
  }
  if (typeof password !== 'string' || [...password].length < 8 || !password.trim()) {
    return reply({ error: 'Enter a password with at least 8 characters.' }, 400)
  }
  if (new TextEncoder().encode(password).length > 72) {
    return reply({ error: 'That password is too long. Choose a shorter password.' }, 400)
  }

  const { data: ready, error: setupError } = await caller.rpc('check_staff_provisioning', { p_shop: shop, p_role: role })
  if (setupError?.code === '42501') {
    return reply({ error: 'You do not have permission to create an account with this role.' }, 403)
  }
  if (setupError?.code === 'PGRST202' || ready === false) {
    return reply({ error: 'Apply the V2 staff setup migrations before creating an account.' }, 503)
  }
  if (setupError || ready !== true) return reply({ error: 'Staff setup could not be checked. Try again.' }, 500)

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data, error } = await admin.auth.admin.createUser({
    email: address,
    password,
    email_confirm: true,
    app_metadata: { vedha_staff_provisioning: { shop_id: shop, name: fullName, role, created_by: user.id } },
  })
  if (error?.code === 'email_exists' || error?.code === 'user_already_exists') {
    return reply({ error: 'This email already has a Supabase account. If it is missing from Staff Management, link the existing account to the shop.' }, 409)
  }
  if (error?.code === 'weak_password') {
    return reply({ error: 'Choose a stronger password for this account.' }, 400)
  }
  if (error?.code === 'email_address_invalid' || error?.code === 'validation_failed') {
    return reply({ error: 'Check the email address and password, then try again.' }, 400)
  }
  if (error || !data.user) return reply({ error: 'The staff account could not be created. Try again or check the project setup.' }, 500)

  const { data: member, error: membershipError } = await caller.from('staff_members')
    .select('user_id').eq('shop_id', shop).eq('user_id', data.user.id).eq('role', role).eq('active', true).maybeSingle()
  if (membershipError || !member) {
    return reply({ error: 'The Auth account exists, but its shop access could not be verified. Check Staff Management before retrying.' }, 500)
  }
  return reply({ ok: true, user_id: member.user_id }, 201)
})
