import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, BarChart3, IndianRupee, Receipt, TrendingUp, Percent } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency } from '../lib/utils';
import { Button, Card, Badge, Input, PageHeader, StatCard, LoadingSpinner } from '../components/ui';

function defaultRange() {
  const to = new Date();
  const from = new Date(Date.now() - 29 * 86400 * 1000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function ReportsPage() {
  const { user, activeConfig, t, can } = useApp();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';
  const init = defaultRange();
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const [tab, setTab] = useState<'overview' | 'products' | 'categories' | 'gst' | 'staff' | 'branches' | 'counters'>('overview');

  const query = useQuery({
    queryKey: ['reports-summary', user?.activeBranchId, from, to],
    queryFn: () => api.get<any>(`/reports/summary?from=${from}&to=${to}`),
  });

  const exportFile = (format: 'csv' | 'pdf') => {
    window.open(api.downloadUrl(`/reports/export?format=${format}&from=${from}&to=${to}`), '_blank');
  };

  const d = query.data;

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title={t('reports.title')}
        subtitle="Real-time PostgreSQL sales, GST, profitability, counter reconciliation & inventory analytics."
        actions={
          can('reports.export') && (
            <>
              <Button variant="secondary" size="sm" onClick={() => exportFile('csv')}><Download className="w-3.5 h-3.5" /> {t('common.exportCsv')}</Button>
              <Button variant="primary" size="sm" onClick={() => exportFile('pdf')}><Download className="w-3.5 h-3.5" /> {t('common.exportPdf')}</Button>
            </>
          )
        }
      />

      <Card className="p-3.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-ink-muted font-medium">From</span>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-ink-muted font-medium">To</span>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        </div>
      </Card>

      {query.isLoading || !d ? (
        <LoadingSpinner />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Total Sales" value={formatCurrency(d.overview.totalSales, sym)} sub={`${d.overview.invoiceCount} invoices`} icon={<IndianRupee className="w-5 h-5" />} tone="teal" />
            <StatCard label="GST Collected" value={formatCurrency(d.overview.totalTax, sym)} sub={`CGST ${sym}${d.overview.cgst.toFixed(0)} • SGST ${sym}${d.overview.sgst.toFixed(0)}`} icon={<Receipt className="w-5 h-5" />} tone="sky" />
            <StatCard label="Est. Gross Profit" value={formatCurrency(d.overview.estimatedGrossProfit, sym)} sub={`Margin: ${d.overview.grossMarginPct}%`} icon={<TrendingUp className="w-5 h-5" />} tone="amber" />
            <StatCard label="Net Profit (after Exp.)" value={formatCurrency(d.overview.estimatedNetProfit, sym)} sub={`Exp: ${formatCurrency(d.overview.totalExpenses, sym)}`} icon={<Percent className="w-5 h-5" />} tone="teal" />
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-borderc pb-2">
            {[
              { id: 'overview', label: 'Daily Trend' },
              { id: 'products', label: 'Product-wise' },
              { id: 'categories', label: 'Category-wise' },
              { id: 'gst', label: 'GST & Tax Slabs' },
              { id: 'staff', label: 'Cashiers & Payments' },
              { id: 'branches', label: 'Branch-wise' },
              { id: 'counters', label: 'Counters & Dues' },
            ].map((tb) => (
              <button key={tb.id} onClick={() => setTab(tb.id as any)} className={cn('px-3 py-1.5 rounded-lg text-xs font-semibold', tab === tb.id ? 'bg-primary text-primary-foreground' : 'text-ink-muted hover:bg-surface-muted')}>
                {tb.label}
              </button>
            ))}
          </div>

          {tab === 'overview' && (
            <Card className="p-4">
              <div className="flex items-center gap-2 mb-3">
                <BarChart3 className="w-4 h-4 text-primary" />
                <h2 className="text-sm font-semibold">Daily Sales vs Profit</h2>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={d.daily}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.25)" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v: number) => formatCurrency(v, sym)} />
                    <Bar dataKey="sales" name="Sales" fill="#0F766E" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="profit" name="Est. Profit" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-3 border-t border-borderc text-xs">
                <div><span className="text-ink-muted">Discounts Given</span><p className="font-bold">{formatCurrency(d.overview.totalDiscounts, sym)}</p></div>
                <div><span className="text-ink-muted">Returns ({d.overview.returnCount})</span><p className="font-bold text-rose-600">{formatCurrency(d.overview.totalRefunds, sym)}</p></div>
                <div><span className="text-ink-muted">Purchases ({d.overview.purchaseCount})</span><p className="font-bold">{formatCurrency(d.overview.totalPurchases, sym)}</p></div>
                <div><span className="text-ink-muted">IGST Collected</span><p className="font-bold">{formatCurrency(d.overview.igst, sym)}</p></div>
              </div>
            </Card>
          )}

          {tab === 'products' && (
            <Card className="overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                  <tr><th className="text-left p-3">Product</th><th className="text-left p-3">SKU</th><th className="text-right p-3">Qty</th><th className="text-right p-3">Tax</th><th className="text-right p-3">Revenue</th></tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {d.productWise.map((p: any) => (
                    <tr key={p.productId}><td className="p-3 font-medium">{p.productName}</td><td className="p-3 font-mono">{p.sku}</td><td className="p-3 text-right tabular-nums">{p.qty}</td><td className="p-3 text-right tabular-nums">{formatCurrency(p.tax, sym)}</td><td className="p-3 text-right font-bold tabular-nums">{formatCurrency(p.revenue, sym)}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'categories' && (
            <Card className="overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr><th className="text-left p-3">Category</th><th className="text-right p-3">Qty Sold</th><th className="text-right p-3">Revenue</th></tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {d.categoryWise.map((c: any) => (
                    <tr key={c.category}><td className="p-3 font-semibold">{c.category}</td><td className="p-3 text-right tabular-nums">{c.qty}</td><td className="p-3 text-right font-bold tabular-nums">{formatCurrency(c.revenue, sym)}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'gst' && (
            <Card className="overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr><th className="text-left p-3">GST Slab</th><th className="text-right p-3">Taxable Value</th><th className="text-right p-3">CGST</th><th className="text-right p-3">SGST</th><th className="text-right p-3">IGST</th><th className="text-right p-3">Total Tax</th></tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {d.gstSlabs.map((g: any) => (
                    <tr key={g.gstRate}><td className="p-3 font-bold">{g.gstRate}%</td><td className="p-3 text-right tabular-nums">{formatCurrency(g.taxable, sym)}</td><td className="p-3 text-right tabular-nums">{formatCurrency(g.cgst, sym)}</td><td className="p-3 text-right tabular-nums">{formatCurrency(g.sgst, sym)}</td><td className="p-3 text-right tabular-nums">{formatCurrency(g.igst, sym)}</td><td className="p-3 text-right font-bold tabular-nums">{formatCurrency(g.totalTax, sym)}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'staff' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="overflow-hidden">
                <div className="p-3 font-semibold text-sm border-b border-borderc">Cashier-wise Sales</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Cashier</th><th className="text-right p-2.5">Bills</th><th className="text-right p-2.5">Sales</th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {d.cashierWise.map((c: any) => <tr key={c.cashierId}><td className="p-2.5 font-medium">{c.name}</td><td className="p-2.5 text-right">{c.bills}</td><td className="p-2.5 text-right font-bold">{formatCurrency(c.sales, sym)}</td></tr>)}
                  </tbody>
                </table>
              </Card>
              <Card className="overflow-hidden">
                <div className="p-3 font-semibold text-sm border-b border-borderc">Payment Methods</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Method</th><th className="text-right p-2.5">Txns</th><th className="text-right p-2.5">Amount</th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {d.paymentMethods.map((p: any) => <tr key={p.method}><td className="p-2.5 font-medium">{p.method}</td><td className="p-2.5 text-right">{p.count}</td><td className="p-2.5 text-right font-bold">{formatCurrency(p.amount, sym)}</td></tr>)}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {tab === 'branches' && (
            <Card className="overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs border-b border-borderc">
                  <tr><th className="text-left p-3">Branch</th><th className="text-right p-3">Bills</th><th className="text-right p-3">Sales</th><th className="text-right p-3">Tax</th><th className="text-right p-3">Est. Profit</th></tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {d.branchWise.map((b: any) => <tr key={b.branchId}><td className="p-3 font-semibold">{b.name}</td><td className="p-3 text-right">{b.bills}</td><td className="p-3 text-right font-bold">{formatCurrency(b.sales, sym)}</td><td className="p-3 text-right">{formatCurrency(b.tax, sym)}</td><td className="p-3 text-right font-semibold text-emerald-600">{formatCurrency(b.profit, sym)}</td></tr>)}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'counters' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="overflow-hidden">
                <div className="p-3 font-semibold text-sm border-b border-borderc">Counter Opening &amp; Closing</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Counter</th><th className="text-right p-2.5">Open</th><th className="text-right p-2.5">Actual</th><th className="text-right p-2.5">Variance</th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {d.counterSessions.map((cs: any) => (
                      <tr key={cs.id}>
                        <td className="p-2.5">{cs.counter}<br /><span className="text-ink-muted">{cs.cashier}</span></td>
                        <td className="p-2.5 text-right tabular-nums">{formatCurrency(cs.openingFloat, sym)}</td>
                        <td className="p-2.5 text-right tabular-nums">{cs.actual !== null ? formatCurrency(cs.actual, sym) : <Badge tone="green">OPEN</Badge>}</td>
                        <td className="p-2.5 text-right font-bold tabular-nums">{cs.variance !== null ? formatCurrency(cs.variance, sym) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <Card className="overflow-hidden">
                <div className="p-3 font-semibold text-sm border-b border-borderc">Supplier Outstanding Dues</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Supplier</th><th className="text-right p-2.5">Balance Due</th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {d.supplierOutstanding.map((s: any) => <tr key={s.id}><td className="p-2.5 font-medium">{s.name}</td><td className="p-2.5 text-right font-bold text-rose-600">{formatCurrency(s.outstandingBalance, sym)}</td></tr>)}
                  </tbody>
                </table>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
