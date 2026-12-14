import { createClient } from 'npm:@supabase/supabase-js@2'

const configuredOrigin = Deno.env.get('APP_ORIGIN') ?? 'http://localhost:5173'
const allowedRoles = ['admin', 'manager', 'staff']
const headers = {
  'Access-Control-Allow-Origin': configuredOrigin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Content-Type': 'application/json',
  Vary: 'Origin',
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers })

Deno.serve(async request => {
  if (request.headers.get('Origin') !== configuredOrigin) return json({ error: 'Origin unavailable' }, 403)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return json({ error: 'Method unavailable' }, 405)
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401)
  const url = Deno.env.get('SUPABASE_URL')!
  const owner = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: { user } } = await owner.auth.getUser(auth.slice(7))
  if (!user) return json({ error: 'Authentication required' }, 401)
  let body
  try { body = await request.json() } catch { return json({ error: 'Invalid request' }, 400) }
  const { shop, email, name, role } = body ?? {}
  if (typeof shop !== 'string' || typeof name !== 'string' || !name.trim() || name.length > 140
    || typeof email !== 'string' || email.length > 250 || !email.includes('@') || !allowedRoles.includes(role)) {
    return json({ error: 'Enter a name, email and supported role' }, 400)
  }
  const { data: staff } = await owner.from('staff_members').select('role,active').eq('shop_id', shop).eq('user_id', user.id).maybeSingle()
  if (!staff?.active || !['owner', 'admin'].includes(staff.role) || (role === 'admin' && staff.role !== 'owner')) {
    return json({ error: 'Your role cannot invite this staff member' }, 403)
  }
  const privileged = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: invited, error } = await privileged.auth.admin.inviteUserByEmail(email.trim(), { redirectTo: configuredOrigin + '/reset-password' })
  if (error || !invited.user) return json({ error: 'Invitation could not be created. Verify the address and Auth email settings.' }, 400)
  const { error: membership } = await privileged.from('staff_members').insert({ shop_id: shop, user_id: invited.user.id, name: name.trim(), role })
  if (membership) {
    await privileged.auth.admin.deleteUser(invited.user.id)
    return json({ error: 'Membership could not be created. Check the shop configuration and retry.' }, 500)
  }
  return json({ ok: true })
})

