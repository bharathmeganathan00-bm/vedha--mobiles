import { Suspense, lazy, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import {
  Barcode, Bell, Boxes, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardList, CreditCard, Gauge,
  LogOut, Menu, Moon, Package, PanelLeftClose, PanelLeftOpen, ReceiptText, Search, Settings2,
  ShieldCheck, ShoppingCart, Smartphone, Sun, Tags, Truck, UserRound, Users, Wallet, Wrench,
} from 'lucide-react'
import { db, result, shopLogo, supabase } from './api'
import { originalLogo } from './branding'
import { can, displayRole, type Shop, type Staff } from './domain'
import { Workspace } from './workspace'
import { Button, Empty, ErrorLine, Loading, Modal } from './ui'
import { Localized, NoTranslate, useLanguage } from './locale'
import Login from './pages/Login'

const Billing = lazy(() => import('./pages/Billing'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Sales = lazy(() => import('./pages/Sales'))
const CustomerRequests = lazy(() => import('./pages/CustomerRequests'))
const InvoicePage = lazy(() => import('./pages/InvoicePage'))
const Inventory = lazy(() => import('./pages/Inventory'))
const Spares = lazy(() => import('./pages/Spares'))
const StockIntake = lazy(() => import('./pages/StockIntake'))
const BarcodeLabels = lazy(() => import('./pages/BarcodeLabels'))
const Business = lazy(() => import('./pages/Business'))
const Settings = lazy(() => import('./pages/Settings'))
const BrandPreview = lazy(() => import('./pages/BrandPreview'))

const navigation = [
  { name: 'Counter', items: [
    { path: '/', label: 'Billing Counter', icon: ShoppingCart, right: 'bill' },
    { path: '/dashboard', label: 'Dashboard', icon: Gauge, right: 'reports' },
    { path: '/sales', label: 'Sales & Invoices', icon: ReceiptText, right: 'sales' },
    { path: '/customer-requests', label: 'Customer Requests', icon: ClipboardList, right: 'bill' },
    { path: '/cash', label: 'Cash Register', icon: Wallet, right: 'cash' },
  ] },
  { name: 'Inventory', items: [
    { path: '/products', label: 'Products', icon: Package, right: 'inventory' },
    { path: '/spares', label: 'Spare Parts', icon: Wrench, right: 'inventory' },
    { path: '/mobiles', label: 'Mobile Inventory', icon: Smartphone, right: 'inventory' },
    { path: '/categories', label: 'Categories', icon: Tags, right: 'inventory' },
    { path: '/barcodes', label: 'Barcode Labels', icon: Barcode, right: 'inventory' },
    { path: '/stock', label: 'Stock Management', icon: Boxes, right: 'inventory' },
    { path: '/purchases', label: 'Purchases', icon: ClipboardList, right: 'purchase' },
    { path: '/suppliers', label: 'Suppliers', icon: Truck, right: 'suppliers' },
  ] },
  { name: 'Service & management', items: [
    { path: '/repairs', label: 'Repair & Services', icon: Wrench, right: 'repair' },
    { path: '/warranties', label: 'Warranty Management', icon: ShieldCheck, right: 'sales' },
    { path: '/customers', label: 'Customers', icon: Users, right: 'customers' },
    { path: '/staff', label: 'Staff Management', icon: UserRound, right: 'staff' },
    { path: '/expenses', label: 'Expenses', icon: CreditCard, right: 'expenses' },
    { path: '/reports', label: 'Reports', icon: ChartNoAxesCombined, right: 'reports' },
    { path: '/settings', label: 'Settings', icon: Settings2, right: 'settings' },
  ] },
]

function Shell({ shop, staff }: { shop: Shop; staff: Staff }) {
  const { t } = useLanguage()
  const query = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()
  const [collapse, setCollapse] = useState(false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [theme, setTheme] = useState(() => localStorage.getItem('vedha-theme') ?? 'dark')
  const [search, setSearch] = useState<string | null>(null)
  const [profile, setProfile] = useState(false)
  const [notify, setNotify] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [shellError, setShellError] = useState('')
  const { data: logo = originalLogo } = useQuery({ queryKey: ['logo', shop.logo_path], queryFn: async () => await shopLogo(shop) ?? originalLogo })
  const low = useQuery({
    queryKey: ['low-stock', shop.id], enabled: notify && can(staff.role, 'inventory'),
    queryFn: async () => result<{ id: string; name: string; stock: number; minimum_stock: number }[]>(
      await db().from('products').select('id,name,stock,minimum_stock').eq('shop_id', shop.id).eq('active', true).neq('kind', 'service')
        .order('stock').limit(100)).filter(product => product.stock <= product.minimum_stock),
  })
  const visible = navigation.map(group => ({ ...group, items: group.items.filter(item => can(staff.role, item.right)) }))
  const links = visible.flatMap(group => group.items)
  const section = links.find(item => item.path !== '/' && location.pathname.startsWith(item.path)) ?? links.find(item => item.path === '/')

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('vedha-theme', theme)
  }, [theme])

  async function signOut() {
    const { error } = await db().auth.signOut()
    if (error) setShellError(error.message)
    else { query.clear(); navigate('/') }
  }

  const billingOnly = displayRole(staff.role) === 'staff'
  const authorized = (right: string, page: React.ReactNode) => {
    if (can(staff.role, right)) return page
    return billingOnly ? <Navigate to="/" replace /> : <Empty title="Access restricted" message="Choose a section available to your role." />
  }

  return <Localized><Workspace.Provider value={{ shop, staff, logo }}>
    <div className={'app-layout ' + (collapse ? 'sidebar-collapsed ' : '') + (mobileMenu ? 'mobile-menu-open' : '')}>
      {mobileMenu && <button aria-label={t('Close menu')} className="sidebar-scrim" onClick={() => setMobileMenu(false)} />}
      <aside className="sidebar">
        <div className="sidebar-brand"><div className="logo-frame"><img src={logo} alt="" /></div><div><strong><NoTranslate>{shop.name}</NoTranslate></strong><small>Retail workspace</small></div></div>
        <nav aria-label="Main navigation">{visible.map(group => group.items.length > 0 && <div className="nav-group" key={group.name}>
          <p>{t(group.name)}</p>{group.items.map(({ path, label, icon: Icon }) => <NavLink title={t(label)} key={path} to={path} end={path === '/'} onClick={() => setMobileMenu(false)}><Icon size={17} /><span>{t(label)}</span></NavLink>)}
        </div>)}</nav>
        <button className="sidebar-collapse" onClick={() => setCollapse(!collapse)} aria-label={t(collapse ? 'Expand sidebar' : 'Collapse sidebar')}>
          {collapse ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}<span>{t(collapse ? 'Expand sidebar' : 'Collapse sidebar')}</span>
        </button>
      </aside>
      <div className="app-content">
        <header className="topbar">
          <Button className="icon-button mobile-toggle" aria-label={mobileMenu ? 'Close menu' : 'Open menu'} aria-expanded={mobileMenu} onClick={() => setMobileMenu(!mobileMenu)}><Menu size={20} /></Button>
          <div className="breadcrumbs">{t('Workspace')} <ChevronRight size={14} /> <strong>{section ? t(section.label) : ''}</strong></div>
          <div className="top-actions">
            {!billingOnly && <button className="global-search" aria-label={t('Search workspace')} onClick={() => setSearch('')}><Search size={15} /><span>{t('Search workspace')}</span></button>}
            <span className={'connection ' + (online ? 'connected' : '')}><i />{t(online ? 'Online' : 'Offline')}</span>
            {can(staff.role, 'inventory') && <Button className="icon-button" aria-label="Notifications" onClick={() => setNotify(true)}><Bell size={18} /></Button>}
            <Button className="icon-button" aria-label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</Button>
            <button className="profile" onClick={() => setProfile(true)} aria-label="Staff profile">
              <span>{staff.name.slice(0, 2).toUpperCase()}</span><ChevronDown size={13} />
            </button>
          </div>
        </header>
        <main className="workspace-main"><Suspense fallback={<Loading />}><Routes>
          <Route path="/" element={can(staff.role, 'bill') ? <Billing /> : <Navigate to={links[0]?.path ?? '/restricted'} replace />} />
          <Route path="/dashboard" element={authorized('reports', <Dashboard />)} />
          <Route path="/reports" element={authorized('reports', <Dashboard reports />)} />
          <Route path="/sales" element={authorized('sales', <Sales />)} />
          <Route path="/customer-requests" element={authorized('bill', <CustomerRequests />)} />
          <Route path="/sales/:id" element={authorized(billingOnly ? 'bill' : 'sales', <InvoicePage />)} />
          {['products','mobiles','categories','stock'].map(page => <Route key={page} path={'/' + page} element={authorized('inventory', <Inventory key={page} page={page} />)} />)}
          <Route path="/spares" element={authorized('inventory', <Spares />)} />
          <Route path="/stock/receive" element={authorized('inventory', <StockIntake />)} />
          <Route path="/barcodes" element={authorized('inventory', <BarcodeLabels />)} />
          <Route path="/barcodes/device/:id" element={authorized('inventory', <BarcodeLabels />)} />
          {([['purchases','purchase'],['suppliers','suppliers'],['customers','customers'],['repairs','repair'],['warranties','sales'],['expenses','expenses'],['cash','cash']] as const)
            .map(([page, right]) => <Route key={page} path={'/' + page} element={authorized(right, <Business key={page} page={page} />)} />)}
          <Route path="/settings" element={authorized('settings', <Settings key="settings" />)} />
          <Route path="/staff" element={authorized('staff', <Settings key="staff" staffPage />)} />
          <Route path="/reset-password" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Empty title="Page unavailable" />} />
        </Routes></Suspense></main>
      </div>
    </div>
    {search !== null && <Modal title="Search workspace" close={() => setSearch(null)}><input aria-label="Search sections" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search sections…" autoFocus />
      <div className="search-results">{links.filter(item => item.label.toLowerCase().includes(search.toLowerCase())).map(item => <Button className="quiet" key={item.path} onClick={() => { navigate(item.path); setSearch(null) }}><item.icon size={16} />{item.label}</Button>)}</div>
    </Modal>}
    {notify && <Modal title="Notifications" close={() => setNotify(false)}>
      {low.isLoading ? <Loading /> : low.error ? <ErrorLine text={low.error.message} /> : low.data?.length
        ? low.data.map(product => <div className="list-row" key={product.id}><strong><NoTranslate>{product.name}</NoTranslate></strong><span>{product.stock} remaining</span></div>)
        : <Empty title="No notifications" />}
    </Modal>}
    {profile && <Modal title="Staff profile" close={() => setProfile(false)}><p><strong><NoTranslate>{staff.name}</NoTranslate></strong> · {displayRole(staff.role)}</p>
      <ErrorLine text={shellError} /><Button className="quiet" onClick={() => void signOut()}><LogOut size={16} /> Sign out</Button>
    </Modal>}
  </Workspace.Provider></Localized>
}

function Protected({ session }: { session: Session }) {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState('')
  const query = useQuery({
    queryKey: ['workspace', session.user.id],
    queryFn: async () => {
      const staff = result<Staff | null>(await db().from('staff_members').select('*').eq('user_id', session.user.id).eq('active', true).order('created_at').limit(1).maybeSingle())
      if (!staff) return null
      const shop = result<Shop>(await db().from('shops').select('*').eq('id', staff.shop_id).single())
      return { shop, staff }
    },
  })
  async function retry() {
    setRetrying(true)
    setRetryError('')
    try {
      if (!query.error && session.user.app_metadata.vedha_staff_provisioning) {
        const { error } = await db().rpc('restore_my_staff_membership')
        if (error?.code === 'PGRST202') setRetryError('Ask the shop owner to apply the latest staff database migration.')
        else if (error) setRetryError('Staff access could not be restored. Ask the shop owner to review your role.')
      }
      await query.refetch()
    } catch {
      setRetryError('Could not check staff access. Try again.')
    } finally {
      setRetrying(false)
    }
  }

  if (query.isLoading) return <Loading />
  if (!query.data) return <main className="account-error">
    <img src={originalLogo} alt="Vedha Mobiles" />
    <Empty title={query.error ? 'Workspace unavailable' : 'No active staff membership'} message={retryError || query.error?.message || 'Ask the shop owner to activate your account.'} />
    <div className="row">
      <Button className="quiet" disabled={retrying} onClick={() => void retry()}>{retrying ? 'Checking access…' : 'Retry'}</Button>
      <Button className="primary" onClick={() => void db().auth.signOut()}>Sign out</Button>
    </div>
  </main>
  return <Shell {...query.data} />
}

export default function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!supabase)
  const [recovery, setRecovery] = useState(false)
  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, current) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      setSession(current)
      setReady(true)
    })
    return () => subscription.unsubscribe()
  }, [])
  if (location.pathname === '/bill-preview') return <Suspense fallback={<Loading />}><BrandPreview /></Suspense>
  if (!ready) return <Loading />
  const passwordSetup = recovery || (Boolean(session) && location.pathname === '/reset-password')
  if (!session || passwordSetup) return <Login recovery={passwordSetup} recovered={() => { setRecovery(false); navigate('/', { replace: true }) }} />
  return <Protected key={session.user.id} session={session} />
}

