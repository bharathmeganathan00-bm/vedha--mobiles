import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { categoryLabelCode } from '../src/categoryLabels'

const shop = 'b62a4b79-eaaf-4b55-935c-7b6678b431f0'
const owner = '9259cd50-2378-499e-8b30-8373fc0d0fd7'
const cashier = '50d17d49-c9b0-4cdd-926f-f241a211571c'
const legacyStaff = 'fd8093b0-9570-421c-88a3-bf69667f425b'
const outsider = 'f84ea71c-af4b-4cba-bd28-485c6ad0897f'
const secondShop = '7135fde2-8d29-4aff-b55e-25b3c467fb91'
const pg = new PGlite()
type Line = { productId?: string; sparePartId?: string; qty: number; mobileId?: string; discount?: number; rate?: number }

async function access(user: string, role = 'authenticated') {
  await pg.exec('reset role')
  await pg.query("select set_config('request.jwt.claim.sub',$1,false)",[user])
  await pg.exec('set role ' + role)
}

async function product(kind: string, count: number, rate = 20000, warranty = 0) {
  const response = await pg.query<{ id: string }>('select public.save_product($1,null,$2) as id',[shop,{
    name: 'Test ' + kind, sku: randomUUID(), kind, rate, unit_cost: 7000, opening: count,
    gst_bps: 1800, minimum_stock: 2, warranty_days: warranty,
  }])
  return response.rows[0].id
}

async function sale(lines: Line[], paid: number, options: { mode?: string; interstate?: boolean; request?: string; customer?: string } = {}) {
  const response = await pg.query<{ id: string }>('select public.create_sale($1,$2,$3) as id',[shop,options.request ?? randomUUID(),{
    mode: options.mode ?? 'inclusive', interstate: !!options.interstate, customer: options.customer ? { id: options.customer } : {},
    lines, payments: paid > 0 ? [{ method: 'Cash', amount: paid }] : [],
  }])
  return response.rows[0].id
}

async function stock(id: string) {
  return (await pg.query<{ stock: number }>('select stock from public.products where id=$1',[id])).rows[0].stock
}

beforeAll(async () => {
  await pg.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key,raw_app_meta_data jsonb,email text,email_confirmed_at timestamptz,encrypted_password text);
    create function auth.uid() returns uuid language sql stable
      as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,anon;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key, bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
  `)
  const directory = new URL('../supabase/migrations/',import.meta.url)
  for (const filename of (await readdir(directory)).sort()) {
    if (filename === '202601010013_staff_roles.sql') {
      await pg.query('insert into auth.users(id) values ($1)',[legacyStaff])
      await pg.query("insert into public.staff_members(shop_id,user_id,name,role,active) values ($1,$2,'Former technician','technician',false)",[shop,legacyStaff])
    }
    await pg.exec(await readFile(new URL(filename,directory),'utf8'))
  }
  await pg.query('insert into auth.users(id) values ($1),($2),($3)',[owner,cashier,outsider])
  await pg.query("insert into public.shops(id,name) values ($1,'Other shop')",[secondShop])
  const bootstrap = await readFile(new URL('../supabase/bootstrap-owner.sql',import.meta.url),'utf8')
  const seed = await readFile(new URL('../supabase/seed.sql',import.meta.url),'utf8')
  await expect(pg.exec(seed)).rejects.toThrow('No active owner is linked')
  await pg.exec(bootstrap.replace('REPLACE_WITH_V2_AUTH_USER_UUID',owner))
  await pg.query("insert into public.staff_members(shop_id,user_id,name,role) values ($1,$2,'Staff member','staff'),($3,$4,'Other owner','owner')",[shop,cashier,secondShop,outsider])
  await access(owner)
})
afterAll(async () => { await pg.close() })

describe('Supabase migration transactions in embedded PostgreSQL', () => {
  it('creates active staff access with the Auth account and rolls back unauthorized provisioning', async () => {
    await pg.exec('reset role')
    try {
      const newAdmin = randomUUID()
      const newStaff = randomUUID()
      const provision = (id: string, creator: string, role: string) => pg.transaction(async tx => {
        await tx.query('insert into auth.users(id) values ($1)',[id])
        await tx.query('update auth.users set raw_app_meta_data=$2 where id=$1',
          [id, { vedha_staff_provisioning: { shop_id: shop, name: 'New staff', role, created_by: creator } }])
      })

      await provision(newAdmin,owner,'admin')
      await provision(newStaff,newAdmin,'staff')
      expect((await pg.query('select shop_id,role,active from public.staff_members where user_id=$1',[newStaff])).rows)
        .toEqual([{ shop_id: shop, role: 'staff', active: true }])
      expect((await pg.query("select actor_id from public.audit_logs where entity='staff_members' and record_id=$1",[newStaff])).rows)
        .toEqual([{ actor_id: newAdmin }])

      const rejected = randomUUID()
      await expect(provision(rejected,newAdmin,'admin')).rejects.toThrow('Your role cannot create this staff account')
      await expect(provision(rejected,cashier,'staff')).rejects.toThrow('Your role cannot create this staff account')
      await expect(provision(rejected,outsider,'staff')).rejects.toThrow('Your role cannot create this staff account')
      await expect(provision(rejected,owner,'owner')).rejects.toThrow('Invalid staff account details')
      expect((await pg.query('select id from auth.users where id=$1',[rejected])).rows).toHaveLength(0)

      await access(owner)
      expect((await pg.query("select public.check_staff_provisioning($1,'admin') as ready",[shop])).rows)
        .toEqual([{ ready: true }])
      await access(newAdmin)
      await expect(pg.query("select public.check_staff_provisioning($1,'admin')",[shop])).rejects.toThrow('Only the shop owner')
      await access(cashier)
      await expect(pg.query("select public.check_staff_provisioning($1,'staff')",[shop])).rejects.toThrow('Your role cannot')
      await pg.exec('begin')
      try {
        await pg.exec('reset role; alter table auth.users disable trigger vedha_provision_staff_account')
        await access(owner)
        expect((await pg.query("select public.check_staff_provisioning($1,'staff') as ready",[shop])).rows)
          .toEqual([{ ready: false }])
      } finally {
        await pg.exec('rollback')
      }
    } finally {
      await access(owner)
    }
  })

  it('restores an orphaned Auth account from its assigned role and leaves revoked access in place', async () => {
    await pg.exec('reset role')
    try {
      const uid = randomUUID()
      const details = { vedha_staff_provisioning: { shop_id: shop, name: 'Staff to restore', role: 'technician', created_by: owner } }
      await pg.transaction(async tx => {
        await tx.exec('alter table auth.users disable trigger vedha_provision_staff_account')
        await tx.query('insert into auth.users(id,raw_app_meta_data,email_confirmed_at) values ($1,$2,now())',[uid,details])
        await tx.exec('alter table auth.users enable trigger vedha_provision_staff_account')
      })
      const membership = () => pg.query('select role,active from public.staff_members where user_id=$1',[uid])
      expect((await membership()).rows).toHaveLength(0)
      await access(uid)
      await pg.exec('select public.restore_my_staff_membership()')
      expect((await membership()).rows).toEqual([{ role: 'staff', active: true }])
      await pg.exec('reset role')
      await pg.query('update public.staff_members set active=false where user_id=$1',[uid])
      await access(uid)
      await pg.exec('select public.restore_my_staff_membership()')
      expect((await membership()).rows).toEqual([{ role: 'staff', active: false }])
      await pg.exec('reset role')
      await pg.query('delete from public.staff_members where user_id=$1',[uid])
      await access(uid)
      await pg.exec('select public.restore_my_staff_membership()')
      expect((await membership()).rows).toHaveLength(0)
    } finally {
      await access(owner)
    }
  })

  it('migrates the old roles without activating disabled accounts and restricts role edits', async () => {
    await access(owner)
    expect((await pg.query('select role,active from public.staff_members where user_id=$1',[legacyStaff])).rows)
      .toEqual([{ role: 'staff', active: false }])
    await expect(pg.query("select public.change_staff($1,$2,'technician',false)",[shop,legacyStaff]))
      .rejects.toThrow('staff_members_role_check')
    await pg.query("select public.change_staff($1,$2,'manager',false)",[shop,legacyStaff])
    expect((await pg.query('select role,active from public.staff_members where user_id=$1',[legacyStaff])).rows)
      .toEqual([{ role: 'manager', active: false }])
  })

  it('links an existing Auth user safely without changing credentials or a saved role', async () => {
    await pg.exec('reset role')
    try {
      const uid = randomUUID()
      await pg.query("insert into auth.users(id,email,email_confirmed_at,encrypted_password) values ($1,'staff@example.test',now(),'fixture')",[uid])
      const file = await readFile(new URL('../supabase/link-existing-staff.sql',import.meta.url),'utf8')
      const script = file.replace(":= 'REPLACE_WITH_AUTH_USER_UID'",`:= '${uid}'`)
        .replace(":= 'REPLACE_WITH_STAFF_NAME'",":= 'Existing staff'").replace(":= 'REPLACE_WITH_ROLE'",":= 'staff'")
      await pg.exec(script)
      await pg.exec(script)
      await expect(pg.exec(script.replace(":= 'staff'",":= 'manager'"))).rejects.toThrow('already has different access')
      expect((await pg.query('select role,active from public.staff_members where user_id=$1',[uid])).rows)
        .toEqual([{ role: 'staff', active: true }])
      expect((await pg.query("select encrypted_password='fixture' and email_confirmed_at is not null as unchanged from auth.users where id=$1",[uid])).rows)
        .toEqual([{ unchanged: true }])
    } finally {
      await access(owner)
    }
  })

  it('deletes shop access with manager safeguards and preserves linked business records', async () => {
    const target = randomUUID()
    const admin = randomUUID()
    const otherAdmin = randomUUID()
    const item = await product('quantity',2)
    const customer = (await pg.query<{ id: string }>("insert into public.customers(shop_id,name) values ($1,'Staff deletion test') returning id",[shop])).rows[0].id
    await pg.exec('reset role')
    try {
      await pg.query('insert into auth.users(id,raw_app_meta_data,email_confirmed_at) values ($1,$2,now()),($3,null,now()),($4,null,now())',[
        target, { vedha_staff_provisioning: { shop_id: shop, name: 'Deleted staff', role: 'staff', created_by: owner } }, admin, otherAdmin,
      ])
      await pg.query("insert into public.staff_members(shop_id,user_id,name,role) values ($1,$2,'Admin','admin'),($1,$3,'Second admin','admin'),($4,$5,'Other shop staff','staff')",
        [shop,admin,otherAdmin,secondShop,target])
      await access(target)
      const bill = await sale([{ productId: item,qty: 1 }],20000)
      const remove = 'select public.delete_staff($1,$2) as deleted_at'
      await expect(pg.query(remove,[shop,admin])).rejects.toThrow('Your role cannot')

      await access(owner)
      const job = (await pg.query<{ id: string }>('select public.record_repair($1,null,$2) as id',[shop,{
        customer_id: customer, technician_id: target, device: 'Test device', issue: 'Display',
      }])).rows[0].id
      await expect(pg.query(remove,[shop,owner])).rejects.toThrow('cannot delete the shop owner')

      await access(admin)
      await expect(pg.query(remove,[shop,admin])).rejects.toThrow('own account')
      await expect(pg.query(remove,[shop,otherAdmin])).rejects.toThrow('Only the shop owner')
      await expect(pg.query(remove,[secondShop,target])).rejects.toThrow('Your role cannot')
      const deleted = await pg.query<{ deleted_at: Date }>(remove,[shop,target])
      expect(deleted.rows[0].deleted_at).toBeTruthy()
      expect((await pg.query(remove,[shop,target])).rows).toEqual(deleted.rows)
      await expect(pg.query("select public.change_staff($1,$2,'staff',true)",[shop,target])).rejects.toThrow('account is unavailable')
      expect((await pg.query('select created_by from public.sales_invoices where id=$1',[bill])).rows).toEqual([{ created_by: target }])
      expect((await pg.query('select technician_id from public.repair_jobs where id=$1',[job])).rows).toEqual([{ technician_id: target }])

      await access(target)
      await pg.exec('select public.restore_my_staff_membership()')
      expect((await pg.query('select shop_id from public.staff_members where user_id=$1 and active',[target])).rows).toEqual([{ shop_id: secondShop }])
      await expect(sale([{ productId: item,qty: 1 }],20000)).rejects.toThrow('Your role cannot')
    } finally {
      await access(owner)
    }
  })

  it('keeps owner bootstrap and sample data safe to retry', async () => {
    await pg.exec('reset role')
    try {
      const bootstrap = await readFile(new URL('../supabase/bootstrap-owner.sql',import.meta.url),'utf8')
      const seed = await readFile(new URL('../supabase/seed.sql',import.meta.url),'utf8')
      await expect(pg.exec(bootstrap)).rejects.toThrow('User UID')
      await pg.exec(bootstrap.replace('REPLACE_WITH_V2_AUTH_USER_UUID',owner))
      await expect(pg.exec(bootstrap.replace('REPLACE_WITH_V2_AUTH_USER_UUID',cashier))).rejects.toThrow('already has an owner')
      await pg.exec(seed)
      await pg.exec(seed)
      const samples = await pg.query("select sku,stock from public.products where shop_id=$1 and sku like 'DEV-%' order by sku",[shop])
      expect(samples.rows).toEqual([{ sku: 'DEV-A55-COVER',stock: 10 },{ sku: 'DEV-ADAPTER20',stock: 6 }])
    } finally {
      await access(owner)
    }
  })

  it('lets billing staff track customer requests only in their shop', async () => {
    await access(cashier)
    try {
      const request = (await pg.query<{ id: string }>(
        `insert into public.customer_requests(shop_id,customer_name,customer_phone,request_type,item_requested,quantity)
         values ($1,'Test customer','555-0101','out_of_stock','Phone Pro 256 GB',1) returning id`,[shop],
      )).rows[0].id
      await pg.query("update public.customer_requests set status='ordered' where id=$1",[request])
      expect((await pg.query('select customer_name,item_requested,status,created_by from public.customer_requests where id=$1',[request])).rows)
        .toEqual([{ customer_name: 'Test customer',item_requested: 'Phone Pro 256 GB',status: 'ordered',created_by: cashier }])
      await expect(pg.query(
        `insert into public.customer_requests(shop_id,customer_name,customer_phone,request_type,item_requested)
         values ($1,'Other shop customer','555-0102','new_product','New model')`,[secondShop],
      )).rejects.toThrow('row-level security')
      await access(outsider)
      expect((await pg.query('select id from public.customer_requests where shop_id=$1',[shop])).rows).toEqual([])
    } finally {
      await access(owner)
    }
  })

  it('sells an accessory once, records payment, and retains the original brand snapshot', async () => {
    const id = await product('quantity',10)
    expect((await pg.query('select code from public.item_codes where product_id=$1',[id])).rows).toHaveLength(1)
    const request = randomUUID()
    const bill = await sale([{ productId: id,qty: 1 }],20000,{ request })
    expect(await sale([{ productId: id,qty: 1 }],20000,{ request })).toBe(bill)
    expect(await stock(id)).toBe(9)
    const saved = await pg.query<{ total: number; tax: number; paid: number; paper: string; shop_snapshot: { print_artwork: boolean } }>(
      'select total,tax,paid,paper,shop_snapshot from public.sales_invoices where id=$1',[bill])
    expect(saved.rows[0]).toMatchObject({ total: 20000,tax: 3051,paid: 20000,paper: 'A5',shop_snapshot: { print_artwork: true } })
    expect((await pg.query('select amount from public.payments where invoice_id=$1',[bill])).rows).toEqual([{ amount: 20000 }])
    const line = (await pg.query<{ id: string }>('select id from public.sales_invoice_items where invoice_id=$1',[bill])).rows[0].id
    const returned = await pg.query('select public.return_sale_item($1,$2,$3,1,$4,true,$5,$6)',[shop,bill,line,'Customer return','Cash',randomUUID()])
    expect(returned.rows).toHaveLength(1)
    expect(await stock(id)).toBe(10)
    await expect(pg.query('select public.return_sale_item($1,$2,$3,1,$4,true,$5,$6)',[shop,bill,line,'Customer return','Cash',randomUUID()])).rejects.toThrow('Return quantity')
  })

  it('creates and sells opening stock without requiring a purchase cost', async () => {
    try {
      const id = (await pg.query<{ id: string }>('select public.save_product($1,null,$2) as id',[shop,{
        name: 'No-cost opening stock',sku: randomUUID(),kind: 'quantity',rate: 20000,opening: 2,
        gst_bps: 1800,minimum_stock: 2,warranty_days: 0,
      }])).rows[0].id
      expect(await stock(id)).toBe(2)
      await pg.exec('reset role')
      expect((await pg.query('select unit_cost from private.product_costs where product_id=$1',[id])).rows)
        .toEqual([{ unit_cost: 0 }])
      await access(owner)
      const bill = await sale([{ productId: id,qty: 1 }],20000)
      expect(await stock(id)).toBe(1)
      await pg.exec('reset role')
      expect((await pg.query(
        'select unit_cost from private.sale_costs where item_id=(select id from public.sales_invoice_items where invoice_id=$1)',[bill],
      )).rows).toEqual([{ unit_cost: 0 }])
    } finally {
      await access(owner)
    }
  })

  it('deletes unused products and archives products with sales history', async () => {
    const unused = await product('quantity',0)
    expect((await pg.query<{ outcome: string }>('select public.delete_product($1,$2) as outcome',[shop,unused])).rows)
      .toEqual([{ outcome: 'deleted' }])
    expect((await pg.query('select id from public.products where id=$1',[unused])).rows).toEqual([])
    expect((await pg.query('select code from public.item_codes where product_id=$1',[unused])).rows).toEqual([])

    const used = await product('quantity',1)
    await sale([{ productId: used,qty: 1 }],20000)
    expect(await stock(used)).toBe(0)
    expect((await pg.query<{ outcome: string }>('select public.delete_product($1,$2) as outcome',[shop,used])).rows)
      .toEqual([{ outcome: 'archived' }])
    expect((await pg.query('select active from public.products where id=$1',[used])).rows).toEqual([{ active: false }])
    expect((await pg.query('select id from public.sales_invoice_items where product_id=$1',[used])).rows).toHaveLength(1)
    await pg.query('select public.set_product_active($1,$2,true)',[shop,used])
    expect((await pg.query('select active from public.products where id=$1',[used])).rows).toEqual([{ active: true }])
  })

  it('receives a category label into a new stock item and retries without doubling stock', async () => {
    const category = (await pg.query<{ id: string }>("select id from public.categories where shop_id=$1 and name='Back Covers'",[shop])).rows[0].id
    const code = categoryLabelCode(category,27995)
    const inspect = 'select public.inspect_stock_barcode($1,$2) as target'
    const receive = 'select public.receive_stock_barcode($1,$2,$3,$4,$5) as id'
    const target = (await pg.query(inspect,[shop,code])).rows[0]
    expect(target).toMatchObject({ target: { id:null,name:'Back Covers',rate:27995,stock:0 } })

    const request = randomUUID()
    const id = (await pg.query<{ id: string }>(receive,[shop,code,4,10000,request])).rows[0].id
    expect((await pg.query(receive,[shop,code,4,10000,request])).rows).toEqual([{ id }])
    await expect(pg.query(receive,[shop,code,5,10000,request])).rejects.toThrow('already been recorded')
    expect(await stock(id)).toBe(4)

    expect((await pg.query(receive,[shop,code,6,15000,randomUUID()])).rows).toEqual([{ id }])
    expect((await pg.query(inspect,[shop,code])).rows[0]).toMatchObject({ target: { id,stock:10 } })
    const productCode = (await pg.query<{ code: string }>('select code from public.item_codes where product_id=$1',[id])).rows[0].code
    expect((await pg.query(receive,[shop,productCode,2,13000,randomUUID()])).rows).toEqual([{ id }])
    expect(await stock(id)).toBe(12)
    const log = (await pg.query('select quantity,kind from public.stock_movements where product_id=$1 order by previous',[id])).rows
    expect(log).toEqual([4,6,2].map(quantity => ({ quantity,kind:'barcode_receipt' })))

    try {
      await pg.exec('reset role')
      expect((await pg.query('select unit_cost from private.product_costs where product_id=$1',[id])).rows).toEqual([{ unit_cost:13000 }])
      await access(cashier)
      await expect(pg.query(receive,[shop,code,1,13000,randomUUID()])).rejects.toThrow('Your role cannot')
    } finally {
      await access(owner)
    }
  })

  it('rolls back stock when payment fails and rejects selling the last item twice', async () => {
    const id = await product('quantity',1)
    await expect(sale([{ productId: id,qty: 1 }],20001)).rejects.toThrow('Payments exceed')
    expect(await stock(id)).toBe(1)
    const outcomes = await Promise.allSettled([
      sale([{ productId: id,qty: 1 }],20000),
      sale([{ productId: id,qty: 1 }],20000),
    ])
    expect(outcomes.map(outcome => outcome.status).sort()).toEqual(['fulfilled','rejected'])
    expect(await stock(id)).toBe(0)
  })

  it('bills spare parts and reduces their stock once when payment is collected', async () => {
    const original = (await pg.query<{ id: string }>(
      "select id from public.spare_part_categories where shop_id=$1 and name='Original'",[shop],
    )).rows[0].id
    const spare = (await pg.query<{ id: string }>(
      `insert into public.spare_parts(shop_id,name,quantity,rate,unit_cost,gst_bps,category_id)
       values($1,'Test display spare',3,10000,7000,0,$2) returning id`,[shop,original],
    )).rows[0].id
    const customer = (await pg.query<{ id: string }>(
      "insert into public.customers(shop_id,name) values($1,'Spare customer') returning id",[shop],
    )).rows[0].id
    await access(cashier)
    await sale([{ sparePartId: spare,qty: 1 }],10000)
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 2 }])
    await access(owner)

    const unpaid = await sale([{ sparePartId: spare,qty: 1 }],0,{ customer })
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 2 }])
    const line = (await pg.query<{ product_id: string | null; spare_part_id: string; snapshot: { name: string } }>(
      'select product_id,spare_part_id,snapshot from public.sales_invoice_items where invoice_id=$1',[unpaid],
    )).rows[0]
    expect(line).toMatchObject({ product_id: null,spare_part_id: spare,snapshot: { name: 'Test display spare',spare_category: 'Original' } })
    await pg.exec('reset role')
    expect((await pg.query(
      'select unit_cost from private.sale_costs where item_id=(select id from public.sales_invoice_items where invoice_id=$1)',[unpaid],
    )).rows).toEqual([{ unit_cost: 7000 }])
    await access(owner)

    await pg.query("select public.collect_payment($1,$2,'Cash',1000,$3)",[shop,unpaid,randomUUID()])
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 1 }])
    await pg.query("select public.collect_payment($1,$2,'Cash',1000,$3)",[shop,unpaid,randomUUID()])
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 1 }])

    const secondUnpaid = await sale([{ sparePartId: spare,qty: 1 }],0,{ customer })
    await pg.query("select public.collect_payment($1,$2,'Cash',1000,$3)",[shop,secondUnpaid,randomUUID()])
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 0 }])
    const returnedLine = (await pg.query<{ id: string }>('select id from public.sales_invoice_items where invoice_id=$1',[unpaid])).rows[0].id
    await pg.query("select public.return_sale_item($1,$2,$3,1,'Customer return',true,'Cash',$4)",[shop,unpaid,returnedLine,randomUUID()])
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows).toEqual([{ quantity: 1 }])

    const partiallyReturned = (await pg.query<{ id: string }>(
      `insert into public.spare_parts(shop_id,name,quantity,rate,gst_bps)
       values($1,'Partially returned spare',2,10000,0) returning id`,[shop],
    )).rows[0].id
    const pending = await sale([{ sparePartId: partiallyReturned,qty: 2 }],0,{ customer })
    const pendingLine = (await pg.query<{ id: string }>(
      'select id from public.sales_invoice_items where invoice_id=$1',[pending],
    )).rows[0].id
    await pg.query("select public.return_sale_item($1,$2,$3,1,'Returned before payment',true,'Cash',$4)",[shop,pending,pendingLine,randomUUID()])
    await pg.query("select public.collect_payment($1,$2,'Cash',1000,$3)",[shop,pending,randomUUID()])
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[partiallyReturned])).rows).toEqual([{ quantity: 1 }])
  })

  it('seeds spare categories and limits category management to the owner', async () => {
    await access(owner)
    expect((await pg.query('select name from public.spare_part_categories where shop_id=$1 order by name',[shop])).rows)
      .toEqual([{ name: 'Compatible' },{ name: 'Original' }])

    await access(cashier)
    expect((await pg.query('select name from public.spare_part_categories where shop_id=$1 order by name',[shop])).rows)
      .toEqual([{ name: 'Compatible' },{ name: 'Original' }])
    await expect(pg.query("insert into public.spare_part_categories(shop_id,name) values($1,'Refurbished')",[shop]))
      .rejects.toThrow('row-level security')

    await access(owner)
    const custom = (await pg.query<{ id: string }>(
      "insert into public.spare_part_categories(shop_id,name) values($1,'Refurbished') returning id",[shop],
    )).rows[0].id
    await pg.query("update public.spare_part_categories set name='Aftermarket' where shop_id=$1 and id=$2",[shop,custom])
    expect((await pg.query('select name from public.spare_part_categories where shop_id=$1 and id=$2',[shop,custom])).rows)
      .toEqual([{ name: 'Aftermarket' }])
    await pg.query('delete from public.spare_part_categories where shop_id=$1 and id=$2',[shop,custom])
  })

  it('registers Mobile Phones-category quantity products as individual sellable devices', async () => {
    const existingCategory = (await pg.query<{ id: string }>(
      "select id from public.categories where shop_id=$1 and name='Mobile Phones'",[shop],
    )).rows[0]
    const category = existingCategory?.id ?? (await pg.query<{ id: string }>(
      "insert into public.categories(shop_id,name) values ($1,'Mobile Phones') returning id",[shop],
    )).rows[0].id
    const phone = (await pg.query<{ id: string }>('select public.save_product($1,null,$2) as id',[shop,{
      name: 'Phone model',sku: randomUUID(),category_id: category,kind: 'quantity',rate: 1500000,unit_cost: 1100000,
      opening: 2,gst_bps: 1800,minimum_stock: 2,warranty_days: 365,
    }])).rows[0].id
    const register = 'select public.register_mobile($1,$2,$3) as id'
    const first = (await pg.query<{ id: string }>(register,[shop,phone,{ serial: 'PHONE-' + randomUUID(),rate: 1500000,unit_cost: 1100000 }])).rows[0].id
    const second = (await pg.query<{ id: string }>(register,[shop,phone,{ serial: 'PHONE-' + randomUUID(),rate: 1500000,unit_cost: 1100000 }])).rows[0].id
    expect(await stock(phone)).toBe(2)
    await pg.query(register,[shop,phone,{ serial: 'PHONE-' + randomUUID(),rate: 1500000,unit_cost: 1100000 }])
    expect(await stock(phone)).toBe(3)
    const barcode = 'VM' + first.replaceAll('-','').toUpperCase()
    expect((await pg.query('select mobile_id from public.item_codes where shop_id=$1 and code=$2',[shop,barcode])).rows)
      .toEqual([{ mobile_id: first }])

    await expect(sale([{ productId: phone,qty: 1 }],1500000)).rejects.toThrow('Select a registered phone')
    const bill = await sale([{ productId: phone,mobileId: first,qty: 1 }],1500000)
    expect((await pg.query('select mobile_id from public.sales_invoice_items where invoice_id=$1',[bill])).rows)
      .toEqual([{ mobile_id: first }])
    expect((await pg.query('select status from public.mobile_units where id=$1',[first])).rows)
      .toEqual([{ status: 'sold' }])
    expect(await stock(phone)).toBe(2)
    expect((await pg.query('select status from public.mobile_units where id=$1',[second])).rows)
      .toEqual([{ status: 'available' }])
    const invoice = (await pg.query<{ issued_at: Date; customer: object }>(
      'select issued_at,customer from public.sales_invoices where id=$1',[bill])).rows[0]
    await pg.query('select public.revise_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[
      shop,bill,randomUUID(),invoice.issued_at,invoice.customer,'inclusive',false,'A5',
      [{ productId:phone,mobileId:first,qty:1,rate:1500000,discount:0 }],[{ method:'Cash',amount:1500000 }],'Correcting device details',
    ])
    expect(await stock(phone)).toBe(2)
    expect((await pg.query('select status from public.mobile_units where id=$1',[first])).rows)
      .toEqual([{ status: 'sold' }])
  })

  it('records both IMEIs, rejects duplicates and issues a warranty', async () => {
    const id = await product('serialized',0,1500000,365)
    const input = { imei1: '490154203237519',imei2: '356938035643809',serial: 'TESTVM1',ram: '8 GB',storage: '128 GB',colour: 'Blue',rate: 1500000,unit_cost: 1100000 }
    await expect(pg.query('select public.register_mobile($1,$2,$3)',[shop,id,{ ...input,imei1: '49015420323751' }]))
      .rejects.toThrow('Enter valid 15-digit IMEIs')
    const mobile = (await pg.query<{ id: string }>('select public.register_mobile($1,$2,$3) as id',[shop,id,input])).rows[0].id
    await expect(pg.query('select public.register_mobile($1,$2,$3)',[shop,id,{ ...input,imei1: input.imei2,imei2: '',serial: '' }])).rejects.toThrow('duplicate key')
    const bill = await sale([{ productId: id,mobileId: mobile,qty: 1 }],1500000)
    expect((await pg.query('select status from public.mobile_units where id=$1',[mobile])).rows).toEqual([{ status: 'sold' }])
    const line = (await pg.query<{ snapshot: object }>('select snapshot from public.sales_invoice_items where invoice_id=$1',[bill])).rows[0]
    expect(line.snapshot).toMatchObject({ imei1: input.imei1, imei2: input.imei2, warranty_days: 365 })
    expect((await pg.query('select expires_on-starts_on as days from public.warranties where shop_id=$1',[shop])).rows).toContainEqual({ days: 365 })
    await expect(sale([{ productId: id,mobileId: mobile,qty: 1 }],1500000)).rejects.toThrow('device is unavailable')
  })

  it('issues a warranty bill for a phone, a serial-only laptop, and an accessory', async () => {
    const phone = await product('serialized',0,1500000)
    const laptop = await product('serialized',0,4500000)
    const accessory = await product('quantity',3,20000,90)
    const register = 'select public.register_mobile($1,$2,$3) as id'
    const imei = '352099001761481'
    const phoneUnit = (await pg.query<{ id: string }>(register,[shop,phone,{
      imei1: imei,ram: '8 GB',storage: '128 GB',colour: 'Blue',rate: 1500000,unit_cost: 1100000,
    }])).rows[0].id
    const laptopUnit = (await pg.query<{ id: string }>(register,[shop,laptop,{
      serial: 'laptop-001',ram: '16 GB',storage: '512 GB',rate: 4500000,unit_cost: 3400000,
    }])).rows[0].id
    const warranty = { starts_on: '2026-12-11', expires_on: '2027-12-11' }
    const request = randomUUID()
    const submit = 'select public.create_warranty_sale($1,$2,$3) as id'
    const payload = { mode: 'inclusive',customer: {},payments: [{ method: 'Cash',amount: 6020000 }],lines: [
      { productId: phone,mobileId: phoneUnit,qty: 1,warranty: { ...warranty,model: 'Phone Pro',variant: 'Dual SIM' } },
      { productId: laptop,mobileId: laptopUnit,qty: 1,warranty: { ...warranty,model: 'Laptop Pro',variant: 'i5' } },
      { productId: accessory,qty: 1,warranty },
    ] }
    try {
      await access(cashier)
      const bill = (await pg.query<{ id: string }>(submit,[shop,request,payload])).rows[0].id
      expect((await pg.query(submit,[shop,request,payload])).rows).toEqual([{ id: bill }])
      expect((await pg.query('select billing_type,total from public.sales_invoices where id=$1',[bill])).rows)
        .toEqual([{ billing_type: 'warranty',total: 6020000 }])
      const entries = (await pg.query<{ snapshot: object }>('select snapshot from public.sales_invoice_items where invoice_id=$1',[bill])).rows.map(row => row.snapshot)
      expect(entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ model: 'Phone Pro',variant: 'Dual SIM',imei1: imei,ram: '8 GB',warranty_start: warranty.starts_on,warranty_end: warranty.expires_on }),
        expect.objectContaining({ model: 'Laptop Pro',variant: 'i5',serial: 'LAPTOP-001',storage: '512 GB' }),
      ]))
      expect((await pg.query('select model,serial from public.find_warranties_at_counter($1,$2)',[shop,'laptop-001'])).rows)
        .toEqual([{ model: 'Laptop Pro',serial: 'LAPTOP-001' }])
      await access(owner)
      expect((await pg.query('select w.id from public.warranties w join public.sales_invoice_items i on i.id=w.item_id where i.invoice_id=$1',[bill])).rows).toHaveLength(3)

      const normal = (await pg.query<{ id: string }>('select public.create_sale($1,$2,$3) as id',[shop,randomUUID(),{
        mode: 'inclusive',billing_type: 'normal',lines: [{ productId: accessory,qty: 1 }],payments: [{ method: 'Cash',amount: 20000 }],
      }])).rows[0].id
      expect((await pg.query('select w.id from public.warranties w join public.sales_invoice_items i on i.id=w.item_id where i.invoice_id=$1',[normal])).rows).toHaveLength(0)
      await expect(pg.query(submit,[shop,randomUUID(),{
        mode: 'inclusive',lines: [{ productId: accessory,qty: 1,warranty: { ...warranty,expires_on: '2026-12-10' } }],payments: [{ method: 'Cash',amount: 20000 }],
      }])).rejects.toThrow('Warranty end')
      expect(await stock(accessory)).toBe(1)
    } finally {
      await access(owner)
    }
  })

  it('accepts a repeated identifier on one warranty item and blocks reuse across items', async () => {
    const item = await product('quantity',3,65000,180)
    const imei = '490154203237518'
    const warranty = { starts_on: '2026-12-11',expires_on: '2027-06-09',imei1: imei,imei2: ' ' + imei,serial: imei }
    const line = { productId: item,qty: 1,warranty }
    const submit = 'select public.create_warranty_sale($1,$2,$3) as id'
    const bill = (await pg.query<{ id: string }>(submit,[shop,randomUUID(),{
      mode: 'inclusive',lines: [line],payments: [{ method: 'Cash',amount: 65000 }],
    }])).rows[0].id
    const { snapshot } = (await pg.query<{ snapshot: Record<string, unknown> }>('select snapshot from public.sales_invoice_items where invoice_id=$1',[bill])).rows[0]
    expect(snapshot).toMatchObject({ imei1: imei,warranty_end: warranty.expires_on })
    expect(snapshot).not.toHaveProperty('imei2')
    expect(snapshot).not.toHaveProperty('serial')

    await expect(pg.query(submit,[shop,randomUUID(),{
      mode: 'inclusive',lines: [line,line],payments: [{ method: 'Cash',amount: 130000 }],
    }])).rejects.toThrow('can only appear once on a warranty bill')
    expect(await stock(item)).toBe(2)
  })

  it('opens claims only within active coverage and makes counter retries safe', async () => {
    const item = await product('quantity',3)
    const periods = (await pg.query<{ today: string; before: string; next: string }>(`select day::text as today,(day-1)::text as before,(day+1)::text as next
      from (select (now() at time zone 'Asia/Kolkata')::date as day) as india`)).rows[0]
    const sellWithCoverage = async (serial: string, starts_on: string, expires_on: string) => {
      await pg.query('select public.create_warranty_sale($1,$2,$3)',[shop,randomUUID(),{
        mode: 'inclusive',lines: [{ productId: item,qty: 1,warranty: { serial,starts_on,expires_on } }],payments: [{ method: 'Cash',amount: 20000 }],
      }])
      return (await pg.query<{ id: string }>('select id from public.find_warranties_at_counter($1,$2)',[shop,serial])).rows[0].id
    }
    const expired = await sellWithCoverage('CLAIM-PAST',periods.before,periods.before)
    const upcoming = await sellWithCoverage('CLAIM-NEXT',periods.next,periods.next)
    const covered = await sellWithCoverage('CLAIM-TODAY',periods.today,periods.today)
    const open = "select public.open_warranty_claim_at_counter($1,$2,'Reported issue',$3) as id"
    try {
      await access(cashier)
      await expect(pg.query(open,[shop,expired,randomUUID()])).rejects.toThrow('active coverage period')
      await expect(pg.query(open,[shop,upcoming,randomUUID()])).rejects.toThrow('active coverage period')
      await expect(pg.query(open,[secondShop,covered,randomUUID()])).rejects.toThrow('Your role cannot')
      const request = randomUUID()
      expect((await pg.query(open,[shop,covered,request])).rows).toEqual([{ id: request }])
      expect((await pg.query(open,[shop,covered,request])).rows).toEqual([{ id: request }])
      await expect(pg.query("select public.save_claim($1,$2,$3,'','approved','')",[shop,covered,request])).rejects.toThrow('Your role cannot')
      await access(owner)
      expect((await pg.query('select id,status from public.warranty_claims where warranty_id=$1',[covered])).rows)
        .toEqual([{ id: request,status: 'open' }])
      await expect(pg.query("select public.save_claim($1,$2,null,'Early claim','open','')",[shop,upcoming])).rejects.toThrow('active coverage period')
    } finally {
      await access(owner)
    }
  })

  it('calculates exclusive GST and makes partial-payment retries idempotent', async () => {
    const id = await product('service',0,18000)
    const customer = (await pg.query<{ id: string }>('insert into public.customers(shop_id,name) values($1,$2) returning id',[shop,'Test person'])).rows[0].id
    const bill = await sale([{ productId: id,qty: 1,discount: 3000 }],10000,{ mode: 'exclusive',interstate: true,customer })
    const request = randomUUID()
    await pg.query('select public.collect_payment($1,$2,$3,$4,$5)',[shop,bill,'UPI',3000,request])
    await pg.query('select public.collect_payment($1,$2,$3,$4,$5)',[shop,bill,'UPI',3000,request])
    expect((await pg.query('select subtotal,tax,total,paid,interstate from public.sales_invoices where id=$1',[bill])).rows)
      .toEqual([{ subtotal: 15000,tax: 2700,total: 17700,paid: 13000,interstate: true }])
  })

  it('changes a non-GST issue timestamp with a reason and retains its audit history', async () => {
    await pg.query('update public.shops set allow_no_tax=true where id=$1',[shop])
    const id = await product('quantity',2,20000,30)
    const bill = await sale([{ productId: id,qty: 1 }],20000,{ mode: 'none' })
    const before = (await pg.query<{ number: string; customer: object; issued_at: Date }>(
      'select number,customer,issued_at from public.sales_invoices where id=$1',[bill])).rows[0]
    const beforeWarranty = (await pg.query(
      'select w.starts_on,w.expires_on from public.warranties w join public.sales_invoice_items i on i.id=w.item_id where i.invoice_id=$1',[bill])).rows
    const earlier = '2025-03-10T18:45:00+05:30'
    const revised = 'select public.revise_invoice_details($1,$2,$3,$4,$5)'
    const reason = 'Correcting the receipt date'
    await pg.query(revised,[shop,bill,earlier,before.customer,reason])
    await pg.query(revised,[shop,bill,earlier,before.customer,reason])
    const after = (await pg.query<{ number: string; issued_at: Date }>(
      'select number,issued_at from public.sales_invoices where id=$1',[bill])).rows[0]
    expect(after).toEqual({ number: before.number, issued_at: new Date('2025-03-10T13:15:00Z') })
    const log = (await pg.query<{ reason: string; original: Date; changed: Date; changed_by: string }>(
      "select reason,(previous->>'issued_at')::timestamptz as original,(current->>'issued_at')::timestamptz as changed,changed_by from public.invoice_revisions where invoice_id=$1",[bill])).rows
    expect(log).toEqual([{ reason,original:before.issued_at,changed:after.issued_at,changed_by:owner }])
    expect((await pg.query(
      'select w.starts_on,w.expires_on from public.warranties w join public.sales_invoice_items i on i.id=w.item_id where i.invoice_id=$1',[bill])).rows).toEqual(beforeWarranty)
    expect(await stock(id)).toBe(1)

    const gst = await sale([{ productId: id,qty: 1 }],20000)
    const gstBefore = (await pg.query<{ issued_at: Date; customer: object; total: number }>(
      'select issued_at,customer,total from public.sales_invoices where id=$1',[gst])).rows[0]
    const gstCustomer = { name:'Updated GST customer',phone:'9876543210',address:'New address',gstin:'29ABCDE1234F1Z5' }
    await pg.query(revised,[shop,gst,gstBefore.issued_at,gstCustomer,null])
    expect((await pg.query<{ issued_at: Date; customer: object; total: number }>(
      'select issued_at,customer,total from public.sales_invoices where id=$1',[gst])).rows[0])
      .toEqual({ ...gstBefore, customer: gstCustomer })
    expect((await pg.query<{ reason: string }>(
      'select reason from public.invoice_revisions where invoice_id=$1',[gst])).rows)
      .toEqual([{ reason:'Customer details updated' }])
    await expect(pg.query(revised,[shop,gst,earlier,gstCustomer,null])).rejects.toThrow('GST invoice date and time cannot be changed')
    try {
      await access(cashier)
      await expect(pg.query(revised,[shop,bill,'2026-09-01T10:00:00+05:30',before.customer,reason])).rejects.toThrow('Your role cannot')
    } finally {
      await access(owner)
    }
  })

  it('revises all invoice fields while retaining prior return credits and adjusting stock', async () => {
    const first = await product('quantity',5,20000,30)
    const second = await product('quantity',4,30000)
    const customer = (await pg.query<{ id: string }>(
      "insert into public.customers(shop_id,name) values($1,'Revision customer') returning id",[shop])).rows[0].id
    const bill = await sale([{ productId:first,qty:2 }],20000,{ mode:'inclusive',customer })
    const returnedLine = (await pg.query<{ id: string }>(
      'select id from public.sales_invoice_items where invoice_id=$1 and not superseded',[bill])).rows[0].id
    await pg.query("select public.return_sale_item($1,$2,$3,1,'Customer return',true,'UPI',$4)",[shop,bill,returnedLine,randomUUID()])
    const prior = (await pg.query<{ issued_at: Date; customer: object }>(
      'select issued_at,customer from public.sales_invoices where id=$1',[bill])).rows[0]
    const request = randomUUID()
    const revise = `select public.revise_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`
    const args = [shop,bill,request,prior.issued_at,prior.customer,'exclusive',true,'A4',
      [{ productId:second,qty:1,rate:30000,discount:0 }],
      [{ method:'Card',amount:10000 },{ method:'UPI',amount:-5000 }],'Correcting products and tax']
    await pg.query(revise,args)
    await pg.query(revise,args)

    expect(await stock(first)).toBe(5)
    expect(await stock(second)).toBe(3)
    expect((await pg.query<{ total: number; tax: number; paid: number; mode: string; interstate: boolean; paper: string }>(
      'select total,tax,paid,mode,interstate,paper from public.sales_invoices where id=$1',[bill])).rows[0])
      .toEqual({ total:35400,tax:5400,paid:10000,mode:'exclusive',interstate:true,paper:'A4' })
    expect((await pg.query<{ name: string; qty: number; superseded: boolean }>(
      `select i.snapshot->>'name' as name,i.qty,i.superseded from public.sales_invoice_items i
        where i.invoice_id=$1 order by i.superseded desc`,[bill])).rows)
      .toEqual([{ name:'Test quantity',qty:2,superseded:true },{ name:'Test quantity',qty:1,superseded:false }])
    expect((await pg.query('select amount,refunded from public.sales_returns where invoice_id=$1',[bill])).rows)
      .toEqual([{ amount:20000,refunded:5000 }])
    expect((await pg.query<{ method: string; amount: number }>(
      'select method,amount from public.payments where invoice_id=$1 order by amount',[bill])).rows)
      .toEqual([{ method:'UPI',amount:-5000 },{ method:'Card',amount:10000 }])
    expect((await pg.query('select request_id from public.invoice_revisions where invoice_id=$1',[bill])).rows)
      .toEqual([{ request_id:request }])

    await expect(pg.query(revise,[shop,bill,randomUUID(),prior.issued_at,prior.customer,'exclusive',true,'A4',
      [{ productId:second,qty:1,rate:30000,discount:0 }],
      [{ method:'Card',amount:20401 },{ method:'UPI',amount:-5000 }],'Invalid overpayment']))
      .rejects.toThrow('Payments exceed the revised balance')
    expect(await stock(first)).toBe(5)
    expect(await stock(second)).toBe(3)
  })

  it('reconciles spare-part stock when replacing an invoice item', async () => {
    const original = (await pg.query<{ id: string }>(
      "select id from public.spare_part_categories where shop_id=$1 and name='Original'",[shop],
    )).rows[0].id
    const spare = (await pg.query<{ id: string }>(
      `insert into public.spare_parts(shop_id,name,quantity,rate,unit_cost,gst_bps,category_id)
       values($1,'Revised spare',3,10000,7000,0,$2) returning id`,[shop,original],
    )).rows[0].id
    const productId = await product('quantity',2,20000)
    const bill = await sale([{ productId,qty:1 }],20000)
    const invoice = (await pg.query<{ issued_at: Date; customer: object }>(
      'select issued_at,customer from public.sales_invoices where id=$1',[bill])).rows[0]
    await pg.query('select public.revise_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[
      shop,bill,randomUUID(),invoice.issued_at,invoice.customer,'exclusive',false,'A5',
      [{ sparePartId:spare,qty:1,rate:10000,discount:0 }],[{ method:'Cash',amount:10000 }],'Replacing item with spare part',
    ])
    expect(await stock(productId)).toBe(2)
    expect((await pg.query('select quantity from public.spare_parts where id=$1',[spare])).rows)
      .toEqual([{ quantity:2 }])
    expect((await pg.query<{ spare_part_id: string; superseded: boolean; spare_stock_deducted: boolean }>(
      'select spare_part_id,superseded,spare_stock_deducted from public.sales_invoice_items where invoice_id=$1 order by superseded desc',[bill])).rows)
      .toEqual([{ spare_part_id:null,superseded:true,spare_stock_deducted:false },{ spare_part_id:spare,superseded:false,spare_stock_deducted:true }])
  })

  it('lets Staff check out and print their own invoices while protecting management actions', async () => {
    const id = await product('quantity',3)
    const ownerBill = await sale([{ productId: id,qty: 1 }],20000)
    const manager = randomUUID()
    await pg.exec('reset role')
    await pg.query('insert into auth.users(id) values ($1)',[manager])
    await pg.query("insert into public.staff_members(shop_id,user_id,name,role) values ($1,$2,'Test manager','manager')",[shop,manager])
    try {
      await access(cashier)
      await expect(sale([{ productId: id,qty: 1,discount: 100 }],19900)).rejects.toThrow('Your role cannot')
      const customer = (await pg.query<{ id: string }>("insert into public.customers(shop_id,name) values ($1,'Billing customer') returning id",[shop])).rows[0].id
      const staffBill = await sale([{ productId: id,qty: 1 }],12000,{ customer })
      expect((await pg.query('select id from public.sales_invoices where id in ($1,$2)',[staffBill,ownerBill])).rows)
        .toEqual([{ id: staffBill }])
      expect((await pg.query('select invoice_id from public.sales_invoice_items where invoice_id in ($1,$2)',[staffBill,ownerBill])).rows)
        .toEqual([{ invoice_id: staffBill }])
      expect((await pg.query('select invoice_id from public.payments where invoice_id in ($1,$2)',[staffBill,ownerBill])).rows)
        .toEqual([{ invoice_id: staffBill }])
      expect((await pg.query("update public.customers set name='Changed' where id=$1 returning id",[customer])).rows).toHaveLength(0)
      expect((await pg.query('update public.shops set footer=footer where id=$1 returning id',[shop])).rows).toHaveLength(0)
      await expect(pg.query('update public.products set stock=100 where id=$1',[id])).rejects.toThrow('permission denied')
      await expect(pg.query('select public.open_register($1,100)',[shop])).rejects.toThrow('Your role cannot')
      const collect = "select public.collect_payment($1,$2,'Cash',8000,$3)"
      await expect(pg.query(collect,[shop,staffBill,randomUUID()])).rejects.toThrow('Your role cannot')
      await expect(pg.query('select public.shop_report($1,current_date,current_date)',[shop])).rejects.toThrow('Your role cannot')
      expect((await pg.query('select * from public.shops where id=$1',[secondShop])).rows).toHaveLength(0)

      await access(manager)
      expect((await pg.query('select id from public.sales_invoices where id in ($1,$2)',[staffBill,ownerBill])).rows).toHaveLength(2)
      expect((await pg.query('update public.shops set footer=footer where id=$1 returning id',[shop])).rows).toEqual([{ id: shop }])
      await pg.query(collect,[shop,staffBill,randomUUID()])
      expect((await pg.query('select paid from public.sales_invoices where id=$1',[staffBill])).rows).toEqual([{ paid: 20000 }])
      await expect(pg.query("select public.change_staff($1,$2,'manager',true)",[shop,cashier])).rejects.toThrow('Your role cannot')

      await access(outsider)
      expect((await pg.query('select * from public.products where shop_id=$1',[shop])).rows).toHaveLength(0)
      await expect(sale([{ productId: id,qty: 1 }],20000)).rejects.toThrow('Your role cannot')
      await access(outsider,'anon')
      await expect(pg.query('select * from public.sales_invoices')).rejects.toThrow('permission denied')
    } finally {
      await access(owner)
    }
  })

  it('lets inventory roles manage spare parts and billing staff read them without managing inventory', async () => {
    const manager = randomUUID()
    await pg.exec('reset role')
    await pg.query('insert into auth.users(id) values ($1)',[manager])
    await pg.query("insert into public.staff_members(shop_id,user_id,name,role) values ($1,$2,'Spare manager','manager')",[shop,manager])
    try {
      await access(manager)
      const created = (await pg.query<{ id: string }>(
        `insert into public.spare_parts(shop_id,name,part_number,compatible_models,details,quantity)
         values ($1,'Phone display','LCD-01',array['Phone A','Phone B'],'OLED display',4) returning id`,[shop])).rows[0].id
      await pg.query("update public.spare_parts set quantity=2,compatible_models=array['Phone B','Phone C'] where id=$1",[created])
      expect((await pg.query('select name,compatible_models,quantity from public.spare_parts where id=$1',[created])).rows)
        .toEqual([{ name: 'Phone display', compatible_models: ['Phone B','Phone C'], quantity: 2 }])
      await access(owner)
      expect((await pg.query("select action from public.audit_logs where entity='spare_parts' and record_id=$1 order by id",[created])).rows)
        .toEqual([{ action: 'insert' },{ action: 'update' }])

      await access(cashier)
      expect((await pg.query('select id from public.spare_parts where id=$1',[created])).rows).toEqual([{ id: created }])
      await expect(pg.query("insert into public.spare_parts(shop_id,name) values($1,'Blocked spare')",[shop]))
        .rejects.toThrow('row-level security')
      await access(manager)
      await pg.query('delete from public.spare_parts where id=$1',[created])
      expect((await pg.query('select id from public.spare_parts where id=$1',[created])).rows).toHaveLength(0)
    } finally {
      await access(owner)
    }
  })

  it('bills repair labour and parts atomically and preserves parts costs in reporting', async () => {
    const id = await product('quantity',2,35000)
    const customer = (await pg.query<{ id: string }>('insert into public.customers(shop_id,name) values($1,$2) returning id',[shop,'Repair test'])).rows[0].id
    const data = { customer_id: customer,device: 'Test device',issue: 'Display',estimate: 50000,labour: 15000,warranty_days: 30 }
    const job = (await pg.query<{ id: string }>('select public.record_repair($1,null,$2) as id',[shop,data])).rows[0].id
    await pg.query('select public.consume_repair_part($1,$2,$3,1)',[shop,job,id])
    await pg.query('select public.record_repair($1,$2,$3)',[shop,job,{ ...data,status: 'ready' }])
    const bill = (await pg.query<{ id: string }>('select public.bill_repair($1,$2,$3,$4,50000) as id',[shop,job,randomUUID(),'Cash'])).rows[0].id
    expect(await stock(id)).toBe(1)
    expect((await pg.query('select total,paid from public.sales_invoices where id=$1',[bill])).rows).toEqual([{ total: 50000,paid: 50000 }])
    expect((await pg.query('select public.shop_report($1,current_date-1,current_date+1) as report',[shop])).rows).toHaveLength(1)
  })
})

