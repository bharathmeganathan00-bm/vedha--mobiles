import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Boxes, CreditCard, Download, IndianRupee, Package, Printer, ReceiptText, TrendingUp, Wrench } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { rpc, errorText } from '../api'
import { money, rupees, shopDate } from '../domain'
import { exportRows } from '../export'
import { Button, ErrorLine, Field, Loading, PageHeading } from '../ui'
import { useWorkspace } from '../workspace'
import { DataTable } from '../Table'
import { Localized } from '../locale'

type Report = {
  sales: number; expenses: number; count: number; tax: number; profit: number; stock: number; low_stock: number
  repairs: number; customers_due: number; supplier_due: number
  series: { day: string; sales: number; expenses: number }[]; payments: Record<string, number>
}

export default function Dashboard({ reports }: { reports?: boolean }) {
  const { shop } = useWorkspace()
  const today = shopDate()
  const [start, setStart] = useState(reports ? today.slice(0,8) + '01' : today)
  const [end, setEnd] = useState(today)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const valid = !!start && !!end && start <= end
  const report = useQuery({ queryKey: ['report', shop.id, start, end], enabled: valid,
    queryFn: () => rpc<Report>('shop_report', { p_shop: shop.id, p_start: start, p_end: end }) })
  const data = report.data
  const rows = (data?.series ?? []).filter(row => row.day.includes(search)).map(row => ({ ...row, id: row.day }))
  const cards = data ? [
    { name: 'Net sales', value: money(data.sales), icon: IndianRupee, path: '/sales' },
    { name: 'Gross profit', value: money(data.profit), icon: TrendingUp, path: '/reports' },
    { name: 'Expenses', value: money(data.expenses), icon: CreditCard, path: '/expenses' },
    { name: 'Invoices', value: data.count, icon: ReceiptText, path: '/sales' },
    { name: 'Units in stock', value: data.stock, icon: Boxes, path: '/stock' },
    { name: 'Low stock', value: data.low_stock, icon: Package, path: '/products' },
    { name: 'Open repairs', value: data.repairs, icon: Wrench, path: '/repairs' },
    { name: 'Customer balances', value: money(data.customers_due), icon: CreditCard, path: '/customers' },
    { name: 'Supplier balances', value: money(data.supplier_due), icon: CreditCard, path: '/suppliers' },
    { name: 'Net GST', value: money(data.tax), icon: ReceiptText, path: '/reports' },
  ] : []

  async function download(kind: 'csv' | 'xlsx' | 'pdf') {
    try {
      await exportRows(kind,'Vedha Sales Report',['Date','Net sales (INR)','Expenses (INR)'],
        rows.map(row => [row.day,Number(rupees(row.sales)),Number(rupees(row.expenses))]))
    } catch (issue) { setError(errorText(issue)) }
  }

  return <Localized><>
    <PageHeading title={reports ? 'Reports' : 'Dashboard'} description="Sales, expenses, payments and shop balances."
      actions={reports && <><Button className="quiet" onClick={() => window.print()}><Printer size={16} /> Print</Button>{(['csv','xlsx','pdf'] as const).map(kind =>
        <Button className="quiet" key={kind} disabled={!rows.length} onClick={() => void download(kind)}><Download size={15} /> {kind.toUpperCase()}</Button>)}</>} />
    <div className="panel row filter-bar"><Field label="From"><input type="date" value={start} onChange={event => setStart(event.target.value)} /></Field><Field label="To"><input type="date" value={end} onChange={event => setEnd(event.target.value)} /></Field>
      <Button className="quiet" onClick={() => { setStart(today); setEnd(today) }}>Today</Button><Button className="quiet" onClick={() => { setStart(today.slice(0,8) + '01'); setEnd(today) }}>This month</Button>
    </div>
    <ErrorLine text={!valid ? 'Choose a valid date range.' : error || report.error?.message} />
    {report.isLoading && <Loading />}
    {data && <>
      <div className="stats-grid">{cards.map(({ name, value, icon: Icon, path }) => <Link className="panel stat-card" to={path} key={name}>
        <span className="feature-icon"><Icon size={17} /></span><ArrowUpRight className="stat-arrow" size={15} /><span>{name}</span><strong>{value}</strong>
      </Link>)}</div>
      <div className="dashboard-chart panel"><h2>Sales and expenses</h2>
        <ResponsiveContainer width="100%" height={265}><LineChart data={data.series.map(row => ({ ...row, sales: row.sales / 100, expenses: row.expenses / 100 }))}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="4 4" vertical={false} /><XAxis dataKey="day" tickFormatter={value => value.slice(5)} stroke="var(--muted)" /><YAxis stroke="var(--muted)" />
          <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 10 }} />
          <Line type="monotone" dataKey="sales" name="Sales" stroke="#67a3ff" strokeWidth={2} /><Line type="monotone" dataKey="expenses" name="Expenses" stroke="#f4a75d" strokeWidth={2} />
        </LineChart></ResponsiveContainer>
      </div>
      <div className="panel dashboard-chart"><h2>Net collections by payment method</h2>
        {Object.entries(data.payments).length ? Object.entries(data.payments).map(([method, value]) => <div className="list-row" key={method}><span>{method}</span><strong>{money(value)}</strong></div>) : <p className="muted">No payments in this period.</p>}
      </div>
      {reports && <>
        <div className="catalog-heading"><h2>Daily report</h2><input aria-label="Filter daily report" placeholder="Filter by date" value={search} onChange={event => setSearch(event.target.value)} /></div>
        <DataTable rows={rows} exportable={!reports} columns={[
          { label: 'Date', render: row => row.day, sort: row => row.day },
          { label: 'Net sales', render: row => money(row.sales), sort: row => row.sales },
          { label: 'Expenses', render: row => money(row.expenses), sort: row => row.expenses },
          { label: 'Sales less expenses', render: row => money(row.sales - row.expenses), sort: row => row.sales - row.expenses },
        ]} />
      </>}
    </>}
  </></Localized>
}

