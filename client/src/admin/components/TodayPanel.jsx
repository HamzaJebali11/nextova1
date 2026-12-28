import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckSquare, Clock, PackageX, PhoneCall, Truck } from 'lucide-react'
import { api } from '../../lib/api'
import CountUp from './CountUp'

// TODAY (Task 6a): what needs you now. Each number opens the Orders list (or page) with the same filter,
// so the count and the list always match. Refreshes every minute; numbers count up only the first time.
export default function TodayPanel() {
  const [d, setD] = useState(null)
  useEffect(() => {
    let off = false
    const load = () => api('/insights/today').then((x) => { if (!off) setD(x) }).catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { off = true; clearInterval(id) }
  }, [])
  const items = [
    ['toConfirm', 'To confirm', CheckSquare, '/admin/orders?status=new,on_hold', 'New and needs confirmation'],
    ['toShip', 'To ship', Truck, '/admin/orders?status=confirmed,processing', 'Confirmed or being prepared'],
    ['overdue', 'Overdue', Clock, '/admin/orders?overdue=1', 'Not delivered 2 days after the order'],
    ['failedToday', 'Failed today', AlertTriangle, d ? `/admin/orders?failedFrom=${d.day}` : '/admin/orders', 'Failed deliveries since 00:00'],
    ['leadsToday', 'Unfinished today', PhoneCall, '/admin/leads', 'Order forms left with a phone number'],
    ['lowStock', 'Low stock', PackageX, '/admin/insights?tab=stock', 'By the low-stock setting'],
  ]
  return (
    <section aria-label="Today" data-today>
      <h2 className="mb-2 text-sm font-semibold text-gray-600">Today</h2>
      {/* one column under 480 px (each card a slim row: label, number), 2 columns, then 3 from 768 px; nothing cropped */}
      <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 md:grid-cols-3 md:gap-3">
        {items.map(([k, label, Icon, to, hint]) => {
          const n = d ? d[k] : null
          const warn = n > 0 && ['overdue', 'failedToday', 'lowStock'].includes(k)
          return (
            <Link key={k} to={to} data-today-item={k} title={hint}
              className="nx-card group flex min-h-11 min-w-0 items-center justify-between gap-3 p-3 hover:border-[#BFD3FB] focus-visible:ring-2 focus-visible:ring-[#2563EB] min-[480px]:block">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-gray-500"><Icon size={14} aria-hidden="true" className={`shrink-0 ${warn ? 'text-red-600' : ''}`} /><span className="truncate">{label}</span></div>
              <div className={`shrink-0 text-xl font-extrabold leading-tight min-[480px]:mt-1 min-[480px]:text-2xl ${warn ? 'text-red-700' : ''}`}>{n === null ? <span className="nx-a-skel inline-block h-7 w-10 rounded" /> : <CountUp value={n} />}</div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
