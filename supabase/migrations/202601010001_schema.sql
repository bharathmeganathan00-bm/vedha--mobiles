create schema if not exists private;

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  phone text not null default '',
  gstin text not null default '',
  email text not null default '',
  state text not null default 'Tamil Nadu',
  paper text not null default 'A5' check (paper in ('58mm','80mm','A5','A4')),
  print_artwork boolean not null default true,
  use_paper_artwork boolean not null default false,
  logo_path text,
  invoice_prefix text not null default 'VM' check (invoice_prefix ~ '^[A-Za-z0-9]{1,10}$'),
  footer text not null default 'Thank you for visiting Vedha Mobiles!',
  allow_no_tax boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.staff_members (
  shop_id uuid not null references public.shops(id),
  user_id uuid not null references auth.users(id),
  name text not null,
  role text not null check (role in ('owner','admin','manager','cashier','technician','inventory','accountant')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (shop_id,user_id)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  unique (shop_id,id),
  unique (shop_id,name)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  gstin text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (shop_id,id)
);
create index customers_shop_phone on public.customers (shop_id,phone);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  gstin text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (shop_id,id)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  name text not null,
  sku text not null,
  category_id uuid,
  kind text not null check (kind in ('quantity','serialized','service')),
  brand text not null default '',
  model text not null default '',
  description text not null default '',
  rate integer not null check (rate >= 0),
  gst_bps integer not null default 1800 check (gst_bps between 0 and 10000),
  hsn text not null default '',
  stock integer not null default 0 check (stock >= 0),
  minimum_stock integer not null default 2 check (minimum_stock >= 0),
  warranty_days integer not null default 0 check (warranty_days between 0 and 3650),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (shop_id,id),
  unique (shop_id,sku),
  foreign key (shop_id,category_id) references public.categories(shop_id,id)
);
create index products_shop_name on public.products (shop_id,name);

create table private.product_costs (
  product_id uuid primary key references public.products(id),
  unit_cost integer not null check (unit_cost >= 0)
);

create table public.mobile_units (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  product_id uuid not null,
  ram text not null default '',
  storage text not null default '',
  colour text not null default '',
  rate integer not null check (rate >= 0),
  status text not null default 'available' check (status in ('available','reserved','sold','returned','damaged','supplier_return')),
  created_at timestamptz not null default now(),
  unique (shop_id,id),
  foreign key (shop_id,product_id) references public.products(shop_id,id)
);

create table private.mobile_costs (
  mobile_id uuid primary key references public.mobile_units(id),
  unit_cost integer not null check (unit_cost >= 0)
);

-- Barcodes, both IMEIs and serial numbers share one lookup namespace per shop.
create table public.item_codes (
  shop_id uuid not null references public.shops(id),
  code text not null check (length(code) between 1 and 120),
  product_id uuid,
  mobile_id uuid,
  kind text not null check (kind in ('barcode','imei1','imei2','serial')),
  primary key (shop_id,code),
  check ((product_id is null) <> (mobile_id is null)),
  foreign key (shop_id,product_id) references public.products(shop_id,id),
  foreign key (shop_id,mobile_id) references public.mobile_units(shop_id,id)
);
create index item_codes_product on public.item_codes (shop_id,product_id);
create unique index item_codes_device_kind on public.item_codes (shop_id,mobile_id,kind) where kind <> 'barcode';

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  product_id uuid not null,
  previous integer not null,
  quantity integer not null check (quantity <> 0),
  updated integer not null,
  kind text not null,
  reference_id uuid,
  reason text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (shop_id,product_id) references public.products(shop_id,id)
);
create index stock_movements_shop_date on public.stock_movements (shop_id,created_at desc);

create table private.invoice_sequences (
  shop_id uuid not null references public.shops(id),
  financial_year integer not null,
  last_value integer not null,
  primary key (shop_id,financial_year)
);

create table public.sales_invoices (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  request_id uuid not null,
  number text not null,
  customer_id uuid,
  customer jsonb not null default '{}',
  shop_snapshot jsonb not null,
  mode text not null check (mode in ('none','inclusive','exclusive')),
  interstate boolean not null default false,
  paper text not null check (paper in ('58mm','80mm','A5','A4')),
  subtotal bigint not null default 0,
  discount bigint not null default 0,
  tax bigint not null default 0,
  total bigint not null default 0,
  paid bigint not null default 0 check (paid >= 0 and paid <= total),
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  issued_at timestamptz not null default now(),
  unique (shop_id,id),
  unique (shop_id,request_id),
  unique (shop_id,number),
  foreign key (shop_id,customer_id) references public.customers(shop_id,id)
);
create index invoices_shop_date on public.sales_invoices (shop_id,issued_at desc);
create index invoices_shop_customer on public.sales_invoices (shop_id,customer_id);

create table public.sales_invoice_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  invoice_id uuid not null,
  product_id uuid not null,
  mobile_id uuid,
  snapshot jsonb not null,
  qty integer not null check (qty > 0),
  rate integer not null,
  gst_bps integer not null,
  discount bigint not null,
  taxable bigint not null,
  tax bigint not null,
  total bigint not null,
  returned_qty integer not null default 0 check (returned_qty between 0 and qty),
  unique (shop_id,id),
  foreign key (shop_id,invoice_id) references public.sales_invoices(shop_id,id),
  foreign key (shop_id,product_id) references public.products(shop_id,id),
  foreign key (shop_id,mobile_id) references public.mobile_units(shop_id,id)
);
create index sale_lines_invoice on public.sales_invoice_items (shop_id,invoice_id);
create table private.sale_costs (
  item_id uuid primary key references public.sales_invoice_items(id),
  unit_cost integer not null check (unit_cost >= 0)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  invoice_id uuid not null,
  method text not null check (method in ('Cash','UPI','Card','Bank transfer')),
  amount bigint not null check (amount <> 0),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  foreign key (shop_id,invoice_id) references public.sales_invoices(shop_id,id)
);
create index payments_invoice on public.payments (shop_id,invoice_id);

create table public.sales_returns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  request_id uuid not null,
  invoice_id uuid not null,
  item_id uuid not null,
  qty integer not null check (qty > 0),
  amount bigint not null check (amount >= 0),
  tax bigint not null check (tax >= 0 and tax <= amount),
  refunded bigint not null check (refunded >= 0 and refunded <= amount),
  reason text not null check (length(trim(reason)) > 0),
  restock boolean not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (shop_id,request_id),
  foreign key (shop_id,invoice_id) references public.sales_invoices(shop_id,id),
  foreign key (shop_id,item_id) references public.sales_invoice_items(shop_id,id)
);
create index returns_shop_date on public.sales_returns (shop_id,created_at desc);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  supplier_id uuid not null,
  reference text not null check (length(trim(reference)) > 0),
  product_id uuid not null,
  qty integer not null check (qty > 0),
  unit_cost integer not null check (unit_cost >= 0),
  total bigint generated always as (qty::bigint * unit_cost) stored,
  paid bigint not null check (paid >= 0 and paid <= qty::bigint * unit_cost),
  purchased_on date not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  unique (shop_id,supplier_id,reference,product_id),
  foreign key (shop_id,supplier_id) references public.suppliers(shop_id,id),
  foreign key (shop_id,product_id) references public.products(shop_id,id)
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  category text not null,
  amount bigint not null check (amount > 0),
  method text not null check (method in ('Cash','UPI','Card','Bank transfer')),
  description text not null default '',
  incurred_on date not null default current_date,
  cancelled boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.repair_jobs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  customer_id uuid not null,
  device text not null,
  imei text not null default '',
  issue text not null,
  work_notes text not null default '',
  technician_id uuid,
  estimate integer not null default 0 check (estimate >= 0),
  labour integer not null default 0 check (labour >= 0),
  warranty_days integer not null default 0 check (warranty_days between 0 and 3650),
  invoice_id uuid,
  status text not null default 'received' check (status in ('received','diagnosing','waiting_parts','in_progress','ready','delivered','cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (shop_id,id),
  foreign key (shop_id,customer_id) references public.customers(shop_id,id),
  foreign key (shop_id,technician_id) references public.staff_members(shop_id,user_id),
  foreign key (shop_id,invoice_id) references public.sales_invoices(shop_id,id)
);

create table public.repair_parts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  job_id uuid not null,
  product_id uuid not null,
  qty integer not null check (qty > 0),
  created_at timestamptz not null default now(),
  foreign key (shop_id,job_id) references public.repair_jobs(shop_id,id),
  foreign key (shop_id,product_id) references public.products(shop_id,id)
);

create table public.warranties (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  item_id uuid not null,
  starts_on date not null,
  expires_on date not null,
  active boolean not null default true,
  unique (shop_id,id),
  unique (shop_id,item_id),
  foreign key (shop_id,item_id) references public.sales_invoice_items(shop_id,id)
);

create table public.warranty_claims (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  warranty_id uuid not null,
  issue text not null,
  status text not null default 'open' check (status in ('open','submitted','approved','rejected','completed')),
  resolution text not null default '',
  created_at timestamptz not null default now(),
  foreign key (shop_id,warranty_id) references public.warranties(shop_id,id)
);

create table public.cash_registers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  user_id uuid not null references auth.users(id),
  opening bigint not null check (opening >= 0),
  expected bigint,
  actual bigint check (actual >= 0),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index register_open_once on public.cash_registers (shop_id,user_id) where closed_at is null;

create table public.audit_logs (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id),
  actor_id uuid,
  action text not null,
  entity text not null,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create table public.invoice_revisions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  invoice_id uuid not null,
  changed_by uuid not null references auth.users(id),
  reason text not null,
  previous jsonb not null,
  current jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (shop_id,invoice_id) references public.sales_invoices(shop_id,id)
);

