import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  Receipt,
  AlertTriangle,
  Clock,
  ShoppingCart,
  RefreshCw,
  TrendingUp,
  Warehouse,
  Users,
  Hourglass,
  Crown,
  Sparkles,
  Package,
  BarChart3,
  Plus,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, formatDate, formatDateTime } from '../lib/utils';
import { Button, Card, Badge, PageHeader, StatCard, AnimatedNumber, DashboardSkeleton, EmptyState } from '../components/ui';

interface DashboardData {
  kpis: {
    todaySales: number;
    todayInvoices: number;
    todayProfit: number;
    todayTax: number;
    monthlyRevenue: number;
    monthlyProfit: number;
    monthlyInvoices: number;
    totalInvoices: number;
    totalProducts: number;
    totalCustomers: number;
    totalStockUnits: number;
    inventoryValue: number;
    customerOutstanding: number;
    pendingPayments: number;
    lowStockCount: number;
    expiringSoonCount: number;
  };
  lastUpdatedAt?: string;
  lowStockProducts?: Array<{
    productId: string;
    name: string;
    sku: string;
    qtyOnHand: number;
    reorderLevel: number;
    unitCode: string;
  }>;
  recentTransactions?: Array<{
    id: string;
    method: string;
    amount: number;
    referenceNo: string;
    invoiceNumber: string;
    customerName: string;
    createdAt: string;
  }>;
  salesTrend: Array<{ date: string; label: string; sales: number; profit: number; invoices: number }>;
  paymentSplit: Array<{ method: string; amount: number }>;
  topProducts: Array<{ productId: string; productName: string; qty: number; revenue: number }>;
  recentInvoices: Array<{
    id: string;
    invoiceNumber: string;
    grandTotal: number;
    paymentStatus: string;
    status: string;
    createdAt: string;
    customer?: { name: string } | null;
    cashier: { name: string };
  }>;
}

const PIE_COLORS = ['#0D9488', '#F59E0B', '#4F46E5', '#0284C7', '#E11D48', '#64748B'];

export function DashboardPage() {
  const { user, activeConfig, entitlements, refreshSession, t, can, toast } = useApp();
  const navigate = useNavigate();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';
  const [startingTrial, setStartingTrial] = useState(false);

  const activateTrial = async () => {
    setStartingTrial(true);
    try {
      await api.post('/subscriptions/activate-trial');
      await refreshSession();
      toast('30-day Gold Premium trial activated!', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to start trial.', 'error');
    } finally {
      setStartingTrial(false);
    }
  };

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['dashboard', user?.activeBranchId],
    queryFn: () => api.get<DashboardData>(`/reports/dashboard${user?.activeBranchId ? `?branchId=${user.activeBranchId}` : ''}`),
  });

  if (isLoading) return <DashboardSkeleton />;

  if (isError) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <p className="font-bold text-ink">Unable to load live database dashboard</p>
        <p className="text-xs text-ink-muted">{error instanceof Error ? error.message : 'Please check server connectivity and try again.'}</p>
        <Button variant="primary" size="sm" onClick={() => refetch()}>Retry</Button>
      </Card>
    );
  }

  const k = data?.kpis;

  return (
    <div className="space-y-5 max-w-[1480px] mx-auto animate-page">
      <PageHeader
        title={t('dashboard.title')}
        subtitle={`Live PostgreSQL overview for ${user?.name} • ${user?.roleName}${data?.lastUpdatedAt ? ` • Updated ${formatDateTime(data.lastUpdatedAt)}` : ''}`}
        badge={
          entitlements?.isTrialing ? (
            <Badge tone="gold" dot>{entitlements.trialDaysRemaining}d Gold Trial Left</Badge>
          ) : entitlements ? (
            <Badge tone={entitlements.effectivePlanCode === 'GOLD' ? 'gold' : entitlements.effectivePlanCode === 'SILVER' ? 'indigo' : 'slate'} dot>
              {entitlements.effectivePlanName} Plan
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => refetch()} loading={isFetching}>
              <RefreshCw className="w-3.5 h-3.5" /> {t('common.refresh')}
            </Button>
            {can('products.create') && (
              <Button variant="secondary" size="sm" onClick={() => navigate('/products')}>
                <Plus className="w-3.5 h-3.5" /> Add Product
              </Button>
            )}
            {can('pos.access') && (
              <Button variant="accent" size="md" onClick={() => navigate('/pos')}>
                <ShoppingCart className="w-4 h-4" /> {t('pos.newBill')}
              </Button>
            )}
          </>
        }
      />

      {/* Trial & Subscription Highlight Card */}
      {entitlements && (
        <Card className="p-4 sm:p-5 bg-gradient-to-r from-teal-950 via-slate-900 to-indigo-950 text-white border-teal-700/40 relative overflow-hidden">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Crown className="w-5 h-5 text-amber-300" />
                <span className="text-sm font-extrabold">
                  {entitlements.isTrialing
                    ? `Free Plan — ${entitlements.trialDaysRemaining} Days Remaining in Your Gold Premium Trial`
                    : `${entitlements.effectivePlanName} Plan • ${entitlements.subscriptionStatus}`}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {entitlements.isTrialing
                  ? `All enterprise features unlocked until ${entitlements.trialEndsAt ? formatDate(entitlements.trialEndsAt) : ''}. No automatic charges.`
                  : entitlements.currentPeriodEnd
                    ? `Active through ${formatDate(entitlements.currentPeriodEnd)}.`
                    : 'Upgrade to Silver (₹1,500/yr) or Gold (₹2,999/yr) to unlock barcode billing, reports & multi-branch.'}
              </p>
              {entitlements.isTrialing && (
                <div className="w-full max-w-md h-2 rounded-full bg-white/15 overflow-hidden mt-2">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 via-emerald-400 to-teal-400 transition-all duration-700"
                    style={{ width: `${Math.max(4, Math.min(100, (entitlements.trialDaysRemaining / Math.max(1, entitlements.trialDaysTotal)) * 100))}%` }}
                  />
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!entitlements.isTrialing && !entitlements.trialUsed && entitlements.effectivePlanCode === 'FREE' && can('subscription.manage') && (
                <Button variant="primary" size="md" loading={startingTrial} onClick={activateTrial}>
                  <Sparkles className="w-4 h-4" /> Activate 30 Days Premium Access
                </Button>
              )}
              <Button variant="accent" size="md" onClick={() => navigate('/subscription')}>
                <Sparkles className="w-4 h-4" />
                {entitlements.effectivePlanCode === 'GOLD' && !entitlements.isTrialing ? 'Manage Subscription' : 'View Plans & Upgrade'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* 8 Real-Database KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
        <StatCard
          label={t('dashboard.todaySales')}
          value={<AnimatedNumber value={k?.todaySales ?? 0} prefix={sym} decimals={2} />}
          sub={`${k?.todayInvoices ?? 0} bills today • Tax ${formatCurrency(k?.todayTax ?? 0, sym)}`}
          icon={<IndianRupee className="w-5 h-5" />}
          tone="teal"
          onClick={() => navigate('/invoices')}
        />
        <StatCard
          label="Monthly Revenue"
          value={<AnimatedNumber value={k?.monthlyRevenue ?? 0} prefix={sym} decimals={2} />}
          sub={`${k?.monthlyInvoices ?? 0} invoices this month`}
          icon={<TrendingUp className="w-5 h-5" />}
          tone="indigo"
          onClick={() => navigate('/reports')}
        />
        <StatCard
          label="Estimated Monthly Profit"
          value={<AnimatedNumber value={k?.monthlyProfit ?? 0} prefix={sym} decimals={2} />}
          sub={`Today's Profit: ${formatCurrency(k?.todayProfit ?? 0, sym)}`}
          icon={<BarChart3 className="w-5 h-5" />}
          tone="emerald"
          onClick={() => navigate('/reports')}
        />
        <StatCard
          label="Total Invoices"
          value={<AnimatedNumber value={k?.totalInvoices ?? 0} />}
          sub="All-time completed bills"
          icon={<Receipt className="w-5 h-5" />}
          tone="sky"
          onClick={() => navigate('/invoices')}
        />
        <StatCard
          label="Total Products"
          value={<AnimatedNumber value={k?.totalProducts ?? 0} />}
          sub="Active SKUs in database"
          icon={<Package className="w-5 h-5" />}
          tone="teal"
          onClick={() => navigate('/products')}
        />
        <StatCard
          label="Total Customers"
          value={<AnimatedNumber value={k?.totalCustomers ?? 0} />}
          sub={`Outstanding: ${formatCurrency(k?.customerOutstanding ?? 0, sym)}`}
          icon={<Users className="w-5 h-5" />}
          tone="rose"
          onClick={() => navigate('/customers')}
        />
        <StatCard
          label="Current Inventory Stock"
          value={<AnimatedNumber value={k?.totalStockUnits ?? 0} decimals={2} />}
          sub={`Value: ${formatCurrency(k?.inventoryValue ?? 0, sym)}`}
          icon={<Warehouse className="w-5 h-5" />}
          tone="indigo"
          onClick={() => navigate('/inventory')}
        />
        <StatCard
          label={t('dashboard.lowStock')}
          value={<AnimatedNumber value={k?.lowStockCount ?? 0} />}
          sub={`${k?.pendingPayments ?? 0} pending bills • ${k?.expiringSoonCount ?? 0} expiring soon`}
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="amber"
          onClick={() => navigate('/inventory')}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="p-4 sm:p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-ink">{t('dashboard.salesTrend')}</h2>
              <p className="text-[11px] text-ink-muted">Live sales revenue vs estimated gross profit</p>
            </div>
            <Badge tone="teal" dot>Last 7 Days</Badge>
          </div>
          <div className="h-64 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.salesTrend ?? []}>
                <defs>
                  <linearGradient id="saasSalesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9488" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0D9488" stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="saasProfitGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#64748b" />
                <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                <Tooltip
                  contentStyle={{ borderRadius: 12, border: '1px solid #cbd5e1', fontSize: 12 }}
                  formatter={(val: number) => formatCurrency(val, sym)}
                />
                <Area type="monotone" dataKey="sales" name="Sales" stroke="#0D9488" strokeWidth={2.5} fill="url(#saasSalesGrad)" />
                <Area type="monotone" dataKey="profit" name="Est. Profit" stroke="#F59E0B" strokeWidth={2} fill="url(#saasProfitGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-4 sm:p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="text-sm font-bold text-ink">{t('dashboard.paymentSplit')}</h2>
            <p className="text-[11px] text-ink-muted">This month's collected payments</p>
          </div>
          {data?.paymentSplit.length ? (
            <div className="flex-1 flex flex-col min-h-[240px]">
              <div className="flex-1 min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={data.paymentSplit} dataKey="amount" nameKey="method" cx="50%" cy="50%" innerRadius={48} outerRadius={78} paddingAngle={4}>
                      {data.paymentSplit.map((_entry, idx) => (
                        <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => formatCurrency(v, sym)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-1 gap-1.5 pt-2 text-xs">
                {data.paymentSplit.map((p, idx) => (
                  <div key={p.method} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface-muted/70">
                    <span className="flex items-center gap-2 truncate font-medium">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }} />
                      {p.method}
                    </span>
                    <span className="font-bold tabular-nums">{formatCurrency(p.amount, sym)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState icon={<Receipt className="w-5 h-5" />} title={t('common.noData')} />
          )}
        </Card>
      </div>

      {/* Quick Actions Strip */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-ink-muted uppercase tracking-wider">
          <Clock className="w-4 h-4 text-primary" /> Quick Actions
        </div>
        <div className="flex flex-wrap gap-2">
          {can('pos.access') && <Button size="sm" variant="accent" onClick={() => navigate('/pos')}><ShoppingCart className="w-3.5 h-3.5" /> New Bill</Button>}
          {can('products.view') && <Button size="sm" variant="secondary" onClick={() => navigate('/products')}><Package className="w-3.5 h-3.5" /> Products</Button>}
          {can('inventory.view') && <Button size="sm" variant="secondary" onClick={() => navigate('/inventory')}><Warehouse className="w-3.5 h-3.5" /> Stock</Button>}
          {can('reports.tax') && <Button size="sm" variant="secondary" onClick={() => navigate('/gst-reports')}><BarChart3 className="w-3.5 h-3.5" /> GST Reports</Button>}
          <Button size="sm" variant="secondary" onClick={() => navigate('/subscription')}><Crown className="w-3.5 h-3.5 text-amber-500" /> Plans</Button>
        </div>
      </Card>

      {/* Bottom Tables Row 1: Recent Transactions & Low-Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-ink">Recent Transactions (Payments)</h2>
            <button onClick={() => navigate('/invoices')} className="text-xs font-bold text-primary hover:underline">
              Invoices →
            </button>
          </div>
          {data?.recentTransactions?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted border-b border-borderc">
                    <th className="text-left py-2 font-semibold">Invoice</th>
                    <th className="text-left py-2 font-semibold">Method</th>
                    <th className="text-right py-2 font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-surface-muted/40 transition">
                      <td className="py-2">
                        <div className="font-semibold text-ink text-xs">{tx.invoiceNumber}</div>
                        <div className="text-[11px] text-ink-muted">{tx.customerName} • {formatDateTime(tx.createdAt)}</div>
                      </td>
                      <td className="py-2"><Badge tone="teal">{tx.method}</Badge></td>
                      <td className="py-2 text-right font-bold tabular-nums text-emerald-600">{formatCurrency(tx.amount, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={<Hourglass className="w-5 h-5" />} title="No transactions recorded yet" />
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-ink">Low-Stock Products</h2>
            <button onClick={() => navigate('/inventory')} className="text-xs font-bold text-primary hover:underline">
              Inventory →
            </button>
          </div>
          {data?.lowStockProducts?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted border-b border-borderc">
                    <th className="text-left py-2 font-semibold">Product</th>
                    <th className="text-right py-2 font-semibold">Stock</th>
                    <th className="text-right py-2 font-semibold">Reorder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {data.lowStockProducts.map((lp) => (
                    <tr key={lp.productId} className="hover:bg-surface-muted/40 transition">
                      <td className="py-2">
                        <div className="font-semibold text-ink text-xs">{lp.name}</div>
                        <div className="text-[11px] font-mono text-ink-muted">{lp.sku}</div>
                      </td>
                      <td className="py-2 text-right"><Badge tone={lp.qtyOnHand <= 0 ? 'red' : 'amber'}>{lp.qtyOnHand} {lp.unitCode}</Badge></td>
                      <td className="py-2 text-right text-xs text-ink-muted tabular-nums">{lp.reorderLevel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={<Package className="w-5 h-5" />} title="All products are sufficiently stocked" />
          )}
        </Card>
      </div>

      {/* Bottom Tables Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5">
          <h2 className="text-sm font-bold text-ink mb-3">{t('dashboard.topProducts')}</h2>
          {data?.topProducts.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted border-b border-borderc">
                    <th className="text-left py-2 font-semibold">Product</th>
                    <th className="text-right py-2 font-semibold">Qty</th>
                    <th className="text-right py-2 font-semibold">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {data.topProducts.map((p) => (
                    <tr key={p.productId} className="hover:bg-surface-muted/40 transition">
                      <td className="py-2.5 font-semibold text-ink truncate max-w-[220px]">{p.productName}</td>
                      <td className="py-2.5 text-right tabular-nums text-ink-muted">{p.qty}</td>
                      <td className="py-2.5 text-right tabular-nums font-bold text-primary">{formatCurrency(p.revenue, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={<Package className="w-5 h-5" />} title={t('common.noData')} />
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-ink">{t('dashboard.recentInvoices')}</h2>
            <button onClick={() => navigate('/invoices')} className="text-xs font-bold text-primary hover:underline">
              View all →
            </button>
          </div>
          {data?.recentInvoices.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted border-b border-borderc">
                    <th className="text-left py-2 font-semibold">Invoice</th>
                    <th className="text-left py-2 font-semibold">Customer</th>
                    <th className="text-right py-2 font-semibold">Total</th>
                    <th className="text-right py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {data.recentInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-surface-muted/40 transition">
                      <td className="py-2.5">
                        <div className="font-bold text-ink">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-ink-muted">{formatDateTime(inv.createdAt)}</div>
                      </td>
                      <td className="py-2.5 text-ink-muted text-xs">{inv.customer?.name || 'Walk-in'}</td>
                      <td className="py-2.5 text-right tabular-nums font-bold">{formatCurrency(inv.grandTotal, sym)}</td>
                      <td className="py-2.5 text-right">
                        <Badge dot tone={inv.status === 'RETURNED' ? 'red' : inv.paymentStatus === 'PAID' ? 'green' : 'amber'}>
                          {inv.status === 'COMPLETED' ? inv.paymentStatus : inv.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={<Receipt className="w-5 h-5" />} title={t('common.noData')} />
          )}
        </Card>
      </div>
    </div>
  );
}
