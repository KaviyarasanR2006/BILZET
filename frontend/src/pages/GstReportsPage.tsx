import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Download, Printer, Receipt, IndianRupee, Percent, FileSpreadsheet, Crown } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency } from '../lib/utils';
import { Button, Badge, Card, Input, PageHeader, StatCard, LoadingSpinner } from '../components/ui';

type Period = 'daily' | 'weekly' | 'monthly' | 'fy' | 'custom';
type GstTab = 'slabs' | 'invoices' | 'gstr1' | 'gstr3b';

export function GstReportsPage() {
  const { user, activeConfig, entitlements } = useApp();
  const navigate = useNavigate();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [period, setPeriod] = useState<Period>('monthly');
  const [from, setFrom] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [tab, setTab] = useState<GstTab>('slabs');

  const queryParams = `period=${period}${period === 'custom' ? `&from=${from}&to=${to}` : ''}${user?.activeBranchId ? `&branchId=${user.activeBranchId}` : ''}`;

  const q = useQuery({
    queryKey: ['gst-report', user?.activeBranchId, period, from, to],
    queryFn: () => api.get<any>(`/reports/gst?${queryParams}`),
    retry: (count, err) => (err instanceof ApiError && err.code === 'FEATURE_LOCKED' ? false : count < 2),
  });

  const exportFile = (format: 'csv' | 'xlsx' | 'pdf') => {
    window.open(api.downloadUrl(`/reports/gst/export?format=${format}&${queryParams}`), '_blank');
  };

  const locked = q.error instanceof ApiError && q.error.code === 'FEATURE_LOCKED';
  const d = q.data;

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto animate-page">
      <PageHeader
        title="GST Reports (GSTR-1 & GSTR-3B)"
        subtitle="Decimal-safe taxable sales, CGST/SGST/IGST breakdown, exempt sales, HSN summary & purchase-side ITC."
        actions={
          !locked && d && (
            <>
              <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5" /> Print</Button>
              <Button variant="secondary" size="sm" onClick={() => exportFile('csv')}><Download className="w-3.5 h-3.5" /> CSV</Button>
              <Button variant="secondary" size="sm" onClick={() => exportFile('xlsx')}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Button>
              <Button variant="primary" size="sm" onClick={() => exportFile('pdf')}><Download className="w-3.5 h-3.5" /> PDF</Button>
            </>
          )
        }
      />

      {/* Period Filter Bar */}
      <Card className="p-3.5 flex flex-wrap items-center gap-2 print:hidden">
        {([
          { id: 'daily', label: 'Today' },
          { id: 'weekly', label: 'Last 7 Days' },
          { id: 'monthly', label: 'This Month' },
          { id: 'fy', label: 'Financial Year' },
          { id: 'custom', label: 'Custom Range' },
        ] as const).map((p) => (
          <button
            key={p.id}
            onClick={() => setPeriod(p.id)}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-semibold transition',
              period === p.id ? 'bg-primary text-primary-foreground' : 'bg-surface-muted/70 text-ink-muted hover:text-ink'
            )}
          >
            {p.label}
          </button>
        ))}
        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 ml-auto text-xs">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-36 h-8" />
            <span className="text-ink-muted">to</span>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-36 h-8" />
          </div>
        )}
      </Card>

      {locked ? (
        <Card className="p-8 text-center space-y-3 max-w-lg mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto">
            <Crown className="w-6 h-6" />
          </div>
          <h2 className="text-base font-extrabold text-ink">GST Reports Require Silver or Gold Plan</h2>
          <p className="text-xs text-ink-muted">
            Your current effective plan is <strong>{entitlements?.effectivePlanName || 'Free'}</strong>. Activate your optional 30-day Gold trial or upgrade to Silver to unlock GSTR-1/GSTR-3B reports and Excel/PDF exports.
          </p>
          <Button variant="accent" onClick={() => navigate('/subscription')}>View Plans &amp; Trial</Button>
        </Card>
      ) : q.isLoading || !d ? (
        <LoadingSpinner label="Computing GST summary..." />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard label="Taxable Sales" value={formatCurrency(d.summary.taxableSales, sym)} sub={`${d.summary.invoiceCount} invoices`} icon={<IndianRupee className="w-5 h-5" />} tone="teal" />
            <StatCard label="Total GST Collected" value={formatCurrency(d.summary.totalGstCollected, sym)} sub={`CGST ${sym}${d.summary.cgst.toFixed(2)} • SGST ${sym}${d.summary.sgst.toFixed(2)}`} icon={<Receipt className="w-5 h-5" />} tone="sky" />
            <StatCard label="Exempt / Zero-Rated" value={formatCurrency(d.summary.exemptSales, sym)} sub={`IGST: ${formatCurrency(d.summary.igst, sym)}`} icon={<Percent className="w-5 h-5" />} tone="amber" />
            <StatCard label="Net GST Payable (after ITC)" value={formatCurrency(d.purchaseTaxSummary.netGstPayable, sym)} sub={`ITC: ${formatCurrency(d.purchaseTaxSummary.inputTaxCredit, sym)} (${d.purchaseTaxSummary.grnCount} GRNs)`} icon={<FileSpreadsheet className="w-5 h-5" />} tone="indigo" />
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-borderc pb-2 print:hidden">
            {[
              { id: 'slabs', label: 'GST Slab Summary' },
              { id: 'invoices', label: `Invoice-Wise (${d.invoices.length})` },
              { id: 'gstr1', label: 'GSTR-1 Prep (B2B/B2C/HSN)' },
              { id: 'gstr3b', label: 'GSTR-3B & Purchase ITC' },
            ].map((tb) => (
              <button
                key={tb.id}
                onClick={() => setTab(tb.id as GstTab)}
                className={cn('px-3 py-1.5 rounded-lg text-xs font-semibold', tab === tb.id ? 'bg-primary text-primary-foreground' : 'text-ink-muted hover:bg-surface-muted')}
              >
                {tb.label}
              </button>
            ))}
          </div>

          {tab === 'slabs' && (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                    <tr>
                      <th className="text-left p-3">GST %</th>
                      <th className="text-right p-3">Lines</th>
                      <th className="text-right p-3">Taxable</th>
                      <th className="text-right p-3">CGST</th>
                      <th className="text-right p-3">SGST</th>
                      <th className="text-right p-3">IGST</th>
                      <th className="text-right p-3">Total GST</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc/60">
                    {!d.slabSummary.length ? (
                      <tr><td colSpan={7} className="p-8 text-center text-xs text-ink-muted">No taxable sales in selected period.</td></tr>
                    ) : d.slabSummary.map((s: any) => (
                      <tr key={s.gstRate}>
                        <td className="p-3 font-bold">{s.gstRate}%</td>
                        <td className="p-3 text-right tabular-nums">{s.lineCount}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(s.taxable, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(s.cgst, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(s.sgst, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(s.igst, sym)}</td>
                        <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(s.totalTax, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'invoices' && (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                    <tr>
                      <th className="text-left p-3">Invoice #</th>
                      <th className="text-left p-3">Date</th>
                      <th className="text-left p-3">Type</th>
                      <th className="text-left p-3">Customer / GSTIN</th>
                      <th className="text-right p-3">Taxable</th>
                      <th className="text-right p-3">CGST</th>
                      <th className="text-right p-3">SGST</th>
                      <th className="text-right p-3">IGST</th>
                      <th className="text-right p-3">Total GST</th>
                      <th className="text-right p-3">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc/60">
                    {!d.invoices.length ? (
                      <tr><td colSpan={10} className="p-8 text-center text-ink-muted">No invoices found for selected period.</td></tr>
                    ) : d.invoices.map((i: any) => (
                      <tr key={i.id}>
                        <td className="p-3 font-semibold">{i.invoiceNumber}</td>
                        <td className="p-3 text-ink-muted whitespace-nowrap">{i.date.slice(0, 10)}</td>
                        <td className="p-3"><Badge tone={i.supplyType === 'B2B' ? 'indigo' : 'slate'}>{i.supplyType}</Badge></td>
                        <td className="p-3"><div>{i.customerName}</div>{i.customerGstin && <div className="font-mono text-[10px] text-ink-muted">{i.customerGstin}</div>}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(i.taxableValue, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(i.cgst, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(i.sgst, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(i.igst, sym)}</td>
                        <td className="p-3 text-right font-semibold tabular-nums">{formatCurrency(i.totalGst, sym)}</td>
                        <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(i.grandTotal, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'gstr1' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Card className="p-4"><p className="text-xs text-ink-muted">B2B Invoices (with GSTIN)</p><p className="text-lg font-extrabold mt-1">{d.gstr1.b2bCount} • {formatCurrency(d.gstr1.b2bValue, sym)}</p></Card>
                <Card className="p-4"><p className="text-xs text-ink-muted">B2C Sales Value</p><p className="text-lg font-extrabold mt-1">{formatCurrency(d.gstr1.b2cValue, sym)}</p></Card>
                <Card className="p-4"><p className="text-xs text-ink-muted">Total Sales Amount</p><p className="text-lg font-extrabold mt-1">{formatCurrency(d.summary.totalSalesAmount, sym)}</p></Card>
              </div>
              <Card className="overflow-hidden">
                <div className="p-3 font-bold text-sm border-b border-borderc">HSN-Wise Summary</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                    <tr><th className="text-left p-3">HSN</th><th className="text-right p-3">GST %</th><th className="text-right p-3">Qty</th><th className="text-right p-3">Taxable</th><th className="text-right p-3">Tax</th><th className="text-right p-3">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-borderc/60">
                    {!d.gstr1.hsnSummary.length ? (
                      <tr><td colSpan={6} className="p-6 text-center text-ink-muted">No HSN rows yet.</td></tr>
                    ) : d.gstr1.hsnSummary.map((h: any, idx: number) => (
                      <tr key={idx}>
                        <td className="p-3 font-mono font-semibold">{h.hsnCode}</td>
                        <td className="p-3 text-right">{h.gstRate}%</td>
                        <td className="p-3 text-right tabular-nums">{h.qty}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(h.taxable, sym)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(h.tax, sym)}</td>
                        <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(h.total, sym)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {tab === 'gstr3b' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-5 space-y-2.5 text-sm">
                <h3 className="font-bold border-b border-borderc pb-2">Table 3.1 — Outward Supplies &amp; Output Tax</h3>
                <div className="flex justify-between"><span className="text-ink-muted">3.1(a) Outward Taxable Supplies</span><strong>{formatCurrency(d.gstr3b.outwardTaxableSupplies, sym)}</strong></div>
                <div className="flex justify-between"><span className="text-ink-muted">3.1(c) Exempt / Nil-Rated Supplies</span><strong>{formatCurrency(d.gstr3b.outwardExemptNilRated, sym)}</strong></div>
                <div className="flex justify-between"><span className="text-ink-muted">Output CGST</span><strong>{formatCurrency(d.gstr3b.outputCgst, sym)}</strong></div>
                <div className="flex justify-between"><span className="text-ink-muted">Output SGST</span><strong>{formatCurrency(d.gstr3b.outputSgst, sym)}</strong></div>
                <div className="flex justify-between"><span className="text-ink-muted">Output IGST</span><strong>{formatCurrency(d.gstr3b.outputIgst, sym)}</strong></div>
                <div className="flex justify-between pt-2 border-t border-borderc"><span>Eligible Input Tax Credit (GRNs)</span><strong className="text-emerald-600">{formatCurrency(d.gstr3b.eligibleItc, sym)}</strong></div>
                <div className="flex justify-between text-base"><strong>Net Payable in Cash (Est.)</strong><strong className="text-primary">{formatCurrency(d.gstr3b.netPayableCash, sym)}</strong></div>
              </Card>
              <Card className="overflow-hidden">
                <div className="p-3 font-bold text-sm border-b border-borderc">Purchase-Side Tax Invoices (ITC Source)</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                      <tr><th className="text-left p-2.5">GRN #</th><th className="text-left p-2.5">Supplier</th><th className="text-right p-2.5">Taxable</th><th className="text-right p-2.5">GST (ITC)</th></tr>
                    </thead>
                    <tbody className="divide-y divide-borderc/60">
                      {!d.purchases.length ? (
                        <tr><td colSpan={4} className="p-6 text-center text-ink-muted">No purchase GRNs in selected period.</td></tr>
                      ) : d.purchases.map((p: any) => (
                        <tr key={p.grnNumber}>
                          <td className="p-2.5 font-mono">{p.grnNumber}</td>
                          <td className="p-2.5"><div>{p.supplierName}</div>{p.supplierGstin && <div className="text-[10px] text-ink-muted font-mono">{p.supplierGstin}</div>}</td>
                          <td className="p-2.5 text-right tabular-nums">{formatCurrency(p.taxableValue, sym)}</td>
                          <td className="p-2.5 text-right font-bold tabular-nums">{formatCurrency(p.gstTotal, sym)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
