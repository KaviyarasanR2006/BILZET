import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Crown,
  IndianRupee,
  Users,
  Clock,
  Shield,
  Settings,
  CreditCard,
  History,
  CheckCircle2,
  Ban,
  Calculator,
  Handshake,
  Activity,
  LifeBuoy,
  Mail,
  Download,
  Plus,
  Trash2,
  Server,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency, formatDate, formatDateTime } from '../lib/utils';
import { Button, Card, Badge, Input, Select, Field, Modal, PageHeader, StatCard, AnimatedNumber, LoadingSpinner } from '../components/ui';

type SaasTab =
  | 'overview'
  | 'tenants'
  | 'accounting'
  | 'dealers'
  | 'plans'
  | 'payments'
  | 'tickets'
  | 'logins'
  | 'platform'
  | 'audit';

export function SaasAdminPage() {
  const { toast } = useApp();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<SaasTab>('overview');
  const [overrideTarget, setOverrideTarget] = useState<any>(null);
  const [ovPlan, setOvPlan] = useState<'FREE' | 'SILVER' | 'GOLD'>('GOLD');
  const [ovMode, setOvMode] = useState<'ACTIVATE_PAID' | 'START_TRIAL' | 'EXTEND_DAYS' | 'DOWNGRADE_FREE'>('ACTIVATE_PAID');
  const [ovDays, setOvDays] = useState('365');
  const [ovNotes, setOvNotes] = useState('Activated manually by Platform Super Admin');

  const [editPlan, setEditPlan] = useState<any>(null);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [testingEmail, setTestingEmail] = useState(false);

  // CA / Accounting Expense Form
  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState({ category: 'Cloud Hosting', description: '', amount: '', gstAmount: '0', vendor: '', paymentMethod: 'BANK_TRANSFER' });

  // Dealer Modals
  const [dealerModal, setDealerModal] = useState(false);
  const [editingDealer, setEditingDealer] = useState<any>(null);
  const [dealerForm, setDealerForm] = useState({ name: '', email: '', phone: '', region: '', commissionPercent: '10', canViewContact: true, canViewBilling: false, isActive: true });
  const [assignDealer, setAssignDealer] = useState<any>(null);
  const [assignTenantId, setAssignTenantId] = useState('');
  const [commDealer, setCommDealer] = useState<any>(null);
  const [commTenantId, setCommTenantId] = useState('');
  const [commBaseAmount, setCommBaseAmount] = useState('');
  const [commStatus, setCommStatus] = useState<'PENDING' | 'PAID'>('PENDING');
  const [dealerDetailId, setDealerDetailId] = useState<string | null>(null);

  const overviewQ = useQuery({ queryKey: ['saas-overview'], queryFn: () => api.get<any>('/saas-admin/overview') });
  const tenantsQ = useQuery({
    queryKey: ['saas-tenants'],
    queryFn: () => api.get<any[]>('/saas-admin/tenants'),
    enabled: tab === 'tenants' || !!assignDealer || !!commDealer,
  });
  const accountingQ = useQuery({ queryKey: ['saas-accounting'], queryFn: () => api.get<any>('/saas-admin/accounting/summary'), enabled: tab === 'accounting' });
  const dealersQ = useQuery({ queryKey: ['saas-dealers'], queryFn: () => api.get<any[]>('/dealers'), enabled: tab === 'dealers' });
  const dealerDetailQ = useQuery({ queryKey: ['saas-dealer-detail', dealerDetailId], queryFn: () => api.get<any>(`/dealers/${dealerDetailId}/details`), enabled: !!dealerDetailId });
  const plansQ = useQuery({ queryKey: ['saas-plans'], queryFn: () => api.get<any[]>('/saas-admin/plans'), enabled: tab === 'plans' });
  const paymentsQ = useQuery({ queryKey: ['saas-payments'], queryFn: () => api.get<any[]>('/saas-admin/payments'), enabled: tab === 'payments' });
  const ticketsQ = useQuery({ queryKey: ['saas-tickets'], queryFn: () => api.get<any[]>('/saas-admin/tickets'), enabled: tab === 'tickets' });
  const loginsQ = useQuery({ queryKey: ['saas-logins'], queryFn: () => api.get<any[]>('/saas-admin/login-activity?limit=80'), enabled: tab === 'logins' });
  const platformQ = useQuery({ queryKey: ['saas-platform-cfg'], queryFn: () => api.get<any>('/saas-admin/platform-config'), enabled: tab === 'platform' });
  const auditQ = useQuery({ queryKey: ['saas-audit'], queryFn: () => api.get<any[]>('/saas-admin/audit-logs'), enabled: tab === 'audit' });

  const [platformDraft, setPlatformDraft] = useState<any>(null);
  if (platformQ.data && !platformDraft && tab === 'platform') {
    setPlatformDraft(structuredClone(platformQ.data));
  }

  const toggleTenantStatus = async (tenant: any) => {
    try {
      await api.patch(`/saas-admin/tenants/${tenant.id}/status`, {
        isActive: !tenant.isActive,
        reason: tenant.isActive ? 'Suspended from SaaS Portal' : 'Re-enabled from SaaS Portal',
      });
      queryClient.invalidateQueries({ queryKey: ['saas-tenants'] });
      queryClient.invalidateQueries({ queryKey: ['saas-overview'] });
      toast(`Tenant ${tenant.isActive ? 'suspended' : 'enabled'}.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Status update failed.', 'error');
    }
  };

  const submitOverride = async () => {
    if (!overrideTarget) return;
    try {
      await api.post(`/saas-admin/tenants/${overrideTarget.id}/override-plan`, {
        planCode: ovPlan,
        mode: ovMode,
        days: Number(ovDays) || 30,
        notes: ovNotes,
      });
      setOverrideTarget(null);
      queryClient.invalidateQueries({ queryKey: ['saas-tenants'] });
      queryClient.invalidateQueries({ queryKey: ['saas-overview'] });
      toast('Subscription updated successfully.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Override failed.', 'error');
    }
  };

  const savePlanEdit = async () => {
    if (!editPlan) return;
    try {
      await api.put(`/saas-admin/plans/${editPlan.id}`, {
        name: editPlan.name,
        tagline: editPlan.tagline,
        priceInr: Number(editPlan.priceInr),
        monthlyPriceInr: Number(editPlan.monthlyPriceInr || 0),
        gstRate: Number(editPlan.gstRate),
        durationDays: Number(editPlan.durationDays),
        trialDays: Number(editPlan.trialDays),
        isRecommended: editPlan.isRecommended,
        limits: {
          maxBranches: Number(editPlan.limits.maxBranches),
          maxUsers: Number(editPlan.limits.maxUsers),
          maxProducts: Number(editPlan.limits.maxProducts),
          maxInvoicesPerMonth: Number(editPlan.limits.maxInvoicesPerMonth),
          maxStorageMb: Number(editPlan.limits.maxStorageMb ?? -1),
          offlineAllowed: Boolean(editPlan.limits.offlineAllowed),
        },
        features: editPlan.features,
      });
      setEditPlan(null);
      queryClient.invalidateQueries({ queryKey: ['saas-plans'] });
      queryClient.invalidateQueries({ queryKey: ['subscription-plans'] });
      toast('Plan updated live!', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Plan save failed.', 'error');
    }
  };

  const savePlatformCfg = async () => {
    try {
      await api.put('/saas-admin/platform-config', {
        platformName: platformDraft.platformName,
        supportEmail: platformDraft.supportEmail,
        companyGstin: platformDraft.companyGstin,
        defaultTrialDays: Number(platformDraft.defaultTrialDays),
        defaultGstRate: Number(platformDraft.defaultGstRate),
        trialGrantPlanCode: platformDraft.trialGrantPlanCode,
        autoStartTrialOnSignup: Boolean(platformDraft.autoStartTrialOnSignup),
        autoDowngradeEnabled: Boolean(platformDraft.autoDowngradeEnabled),
      });
      queryClient.invalidateQueries({ queryKey: ['saas-platform-cfg'] });
      toast('Platform SaaS settings saved.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Save failed.', 'error');
    }
  };

  const handleTestEmail = async () => {
    if (!testEmailTo.trim()) return;
    setTestingEmail(true);
    try {
      const res = await api.post<{ delivered: boolean; mode?: string; error?: string }>('/saas-admin/test-email', { to: testEmailTo.trim() });
      toast(res.delivered ? `Test email sent via ${res.mode || 'SMTP'}!` : res.error || 'Email delivery failed.', res.delivered ? 'success' : 'error');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Test email failed.', 'error');
    } finally {
      setTestingEmail(false);
    }
  };

  const handleAddExpense = async () => {
    try {
      await api.post('/saas-admin/accounting/expenses', {
        category: expForm.category,
        description: expForm.description,
        amount: Number(expForm.amount),
        gstAmount: Number(expForm.gstAmount || 0),
        vendor: expForm.vendor,
        paymentMethod: expForm.paymentMethod,
      });
      setExpModal(false);
      setExpForm({ category: 'Cloud Hosting', description: '', amount: '', gstAmount: '0', vendor: '', paymentMethod: 'BANK_TRANSFER' });
      queryClient.invalidateQueries({ queryKey: ['saas-accounting'] });
      toast('Platform expense recorded.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to record expense.', 'error');
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await api.delete(`/saas-admin/accounting/expenses/${id}`);
      queryClient.invalidateQueries({ queryKey: ['saas-accounting'] });
      toast('Expense removed.', 'info');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Delete failed.', 'error');
    }
  };

  const openNewDealer = () => {
    setEditingDealer(null);
    setDealerForm({ name: '', email: '', phone: '', region: '', commissionPercent: '10', canViewContact: true, canViewBilling: false, isActive: true });
    setDealerModal(true);
  };

  const openEditDealer = (d: any) => {
    setEditingDealer(d);
    setDealerForm({
      name: d.name,
      email: d.email,
      phone: d.phone || '',
      region: d.region || '',
      commissionPercent: String(d.commissionPercent),
      canViewContact: Boolean(d.canViewContact),
      canViewBilling: Boolean(d.canViewBilling),
      isActive: Boolean(d.isActive),
    });
    setDealerModal(true);
  };

  const saveDealer = async () => {
    try {
      if (editingDealer) {
        await api.put(`/dealers/${editingDealer.id}`, {
          name: dealerForm.name,
          phone: dealerForm.phone,
          region: dealerForm.region,
          commissionPercent: Number(dealerForm.commissionPercent),
          canViewContact: dealerForm.canViewContact,
          canViewBilling: dealerForm.canViewBilling,
          isActive: dealerForm.isActive,
        });
        toast('Dealer updated.', 'success');
      } else {
        await api.post('/dealers', {
          name: dealerForm.name,
          email: dealerForm.email,
          phone: dealerForm.phone,
          region: dealerForm.region,
          commissionPercent: Number(dealerForm.commissionPercent),
          canViewContact: dealerForm.canViewContact,
          canViewBilling: dealerForm.canViewBilling,
        });
        toast('Dealer created! They can now log in via Email OTP.', 'success');
      }
      setDealerModal(false);
      queryClient.invalidateQueries({ queryKey: ['saas-dealers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Dealer save failed.', 'error');
    }
  };

  const submitAssignDealer = async () => {
    if (!assignDealer || !assignTenantId) return;
    try {
      await api.post(`/dealers/${assignDealer.id}/assign`, { tenantId: assignTenantId });
      setAssignDealer(null);
      setAssignTenantId('');
      queryClient.invalidateQueries({ queryKey: ['saas-dealers'] });
      toast('Business assigned to dealer.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Assignment failed.', 'error');
    }
  };

  const submitCommission = async () => {
    if (!commDealer || !commTenantId || !commBaseAmount) return;
    try {
      await api.post(`/dealers/${commDealer.id}/commissions`, {
        tenantId: commTenantId,
        baseAmount: Number(commBaseAmount),
        status: commStatus,
      });
      setCommDealer(null);
      setCommTenantId('');
      setCommBaseAmount('');
      queryClient.invalidateQueries({ queryKey: ['saas-dealers'] });
      toast('Commission recorded.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Commission save failed.', 'error');
    }
  };

  const updateTicketStatus = async (id: string, status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED') => {
    try {
      await api.patch(`/saas-admin/tickets/${id}`, { status });
      queryClient.invalidateQueries({ queryKey: ['saas-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['saas-overview'] });
      toast('Ticket updated.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to update ticket.', 'error');
    }
  };

  const ov = overviewQ.data;
  const health = ov?.systemHealth;

  return (
    <div className="space-y-5 max-w-[1480px] mx-auto animate-page">
      <PageHeader
        title="Super Admin SaaS Control Portal"
        subtitle="Privacy-aware platform operations — manage businesses, CA accounting, dealers, plans, health & support (tenant-private sales/inventory stay isolated)."
        badge={<Badge tone="gold" dot>Platform Admin • v{health?.softwareVersion || '2.0'}</Badge>}
      />

      <Card className="p-2 flex flex-wrap gap-1.5">
        {[
          { id: 'overview', label: 'Overview & Health', icon: IndianRupee },
          { id: 'tenants', label: 'Businesses', icon: Building2 },
          { id: 'accounting', label: 'CA / Accounting', icon: Calculator },
          { id: 'dealers', label: 'Dealers', icon: Handshake },
          { id: 'plans', label: 'Plans & Limits', icon: Crown },
          { id: 'payments', label: 'Payments', icon: CreditCard },
          { id: 'tickets', label: 'Support Tickets', icon: LifeBuoy },
          { id: 'logins', label: 'Sign-In Activity', icon: Activity },
          { id: 'platform', label: 'Trial & GST Rules', icon: Settings },
          { id: 'audit', label: 'Audit Logs', icon: History },
        ].map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id as SaasTab)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition',
              tab === tb.id ? 'btn-primary-grad text-white shadow-sm' : 'text-ink-muted hover:bg-surface-muted'
            )}
          >
            <tb.icon className="w-3.5 h-3.5" /> {tb.label}
          </button>
        ))}
      </Card>

      {tab === 'overview' && (
        overviewQ.isLoading || !ov ? <LoadingSpinner /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <StatCard label="Total Businesses" value={<AnimatedNumber value={ov.kpis.totalBusinesses} />} sub={`${ov.kpis.activeBusinesses} active • ${ov.kpis.newSignups30d} new (30d)`} icon={<Building2 className="w-5 h-5" />} tone="teal" />
              <StatCard label="Active Trial Users" value={<AnimatedNumber value={ov.kpis.trialUsers} />} sub="Active premium trial" icon={<Clock className="w-5 h-5" />} tone="amber" />
              <StatCard label="Paid Subscribers" value={<AnimatedNumber value={ov.kpis.activeSubscribers} />} sub={`${ov.kpis.expiredOrDowngraded} expired/free`} icon={<Users className="w-5 h-5" />} tone="indigo" />
              <StatCard label="SaaS Revenue (incl. GST)" value={<AnimatedNumber value={ov.kpis.totalRevenue} prefix="₹" decimals={2} />} sub={`GST: ₹${ov.kpis.totalGstCollected.toFixed(2)}`} icon={<IndianRupee className="w-5 h-5" />} tone="emerald" />
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <StatCard label="Today's Sign-Ins" value={<AnimatedNumber value={ov.kpis.dailySignIns ?? 0} />} icon={<Activity className="w-5 h-5" />} tone="sky" />
              <StatCard label="Sign-Ins (30 Days)" value={<AnimatedNumber value={ov.kpis.monthlySignIns ?? 0} />} icon={<Users className="w-5 h-5" />} tone="teal" />
              <StatCard label="Failed Logins (30d)" value={<AnimatedNumber value={ov.kpis.failedLogins ?? 0} />} icon={<Shield className="w-5 h-5" />} tone="rose" />
              <StatCard label="Open Support Tickets" value={<AnimatedNumber value={ov.kpis.openTickets ?? 0} />} icon={<LifeBuoy className="w-5 h-5" />} tone="amber" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="p-5 lg:col-span-2">
                <h3 className="text-sm font-bold mb-3">Monthly SaaS Revenue (Last 6 Months)</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ov.revenueTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v: number) => formatCurrency(v, '₹')} />
                      <Bar dataKey="revenue" fill="#0D9488" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card className="p-5 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-1.5"><Server className="w-4 h-4 text-primary" /> System Health &amp; Integrations</h3>
                {health && (
                  <div className="space-y-2 text-xs">
                    {[
                      { label: 'Database (PostgreSQL)', ok: health.database === 'healthy', val: health.database },
                      { label: `SMTP (${health.smtpHost})`, ok: health.smtpConfigured, val: health.smtpConfigured ? 'Configured' : 'Missing' },
                      { label: 'Google OAuth', ok: health.googleOAuthConfigured, val: health.googleOAuthConfigured ? 'Enabled' : 'Needs Env Creds' },
                      { label: 'WhatsApp Cloud API', ok: health.whatsappApiConfigured, val: health.whatsappApiConfigured ? 'Configured' : 'Disabled' },
                      { label: 'Razorpay Gateway', ok: health.razorpayConfigured, val: health.razorpayConfigured ? 'Configured' : 'Manual Mode' },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between p-2 rounded-lg bg-surface-muted/60">
                        <span className="font-medium text-ink">{row.label}</span>
                        <Badge tone={row.ok ? 'green' : 'amber'}>{row.val}</Badge>
                      </div>
                    ))}
                  </div>
                )}
                <div className="pt-2 border-t border-borderc space-y-2">
                  <p className="text-[11px] font-bold text-ink-muted">Send Live SMTP Test Email</p>
                  <div className="flex gap-1.5">
                    <Input type="email" value={testEmailTo} onChange={(e) => setTestEmailTo(e.target.value)} placeholder="you@gmail.com" className="text-xs h-8" />
                    <Button size="sm" variant="primary" loading={testingEmail} onClick={handleTestEmail}><Mail className="w-3.5 h-3.5" /> Test</Button>
                  </div>
                </div>
              </Card>
            </div>
          </div>
        )
      )}

      {tab === 'tenants' && (
        <Card className="overflow-hidden">
          {tenantsQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Business</th>
                    <th className="text-left px-4 py-3">Plan &amp; Status</th>
                    <th className="text-center px-4 py-3">Branches / Staff</th>
                    <th className="text-left px-4 py-3">Expiry</th>
                    <th className="text-right px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(tenantsQ.data ?? []).map((tn) => (
                    <tr key={tn.id}>
                      <td className="px-4 py-3">
                        <p className="font-bold text-ink">{tn.name}</p>
                        <p className="text-[11px] text-ink-muted">{tn.ownerEmail} • {tn.city || 'India'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone={tn.entitlements.effectivePlanCode === 'GOLD' ? 'gold' : tn.entitlements.effectivePlanCode === 'SILVER' ? 'indigo' : 'slate'}>
                            {tn.entitlements.isTrialing ? 'TRIAL (GOLD)' : tn.entitlements.effectivePlanCode}
                          </Badge>
                          <Badge dot tone={tn.isActive ? 'green' : 'red'}>{tn.isActive ? tn.entitlements.subscriptionStatus : 'SUSPENDED'}</Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center text-xs tabular-nums">
                        {tn.branchCount} br • {tn.userCount} users
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-muted">
                        {tn.entitlements.isTrialing && tn.entitlements.trialEndsAt
                          ? `${formatDate(tn.entitlements.trialEndsAt)} (${tn.entitlements.trialDaysRemaining}d)`
                          : tn.entitlements.currentPeriodEnd
                            ? formatDate(tn.entitlements.currentPeriodEnd)
                            : 'Perpetual Free'}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        <Button size="sm" variant="secondary" onClick={() => setOverrideTarget(tn)}>
                          <Shield className="w-3.5 h-3.5" /> Manage Plan
                        </Button>
                        <Button size="sm" variant={tn.isActive ? 'danger' : 'success'} onClick={() => toggleTenantStatus(tn)}>
                          {tn.isActive ? <><Ban className="w-3.5 h-3.5" /> Suspend</> : <><CheckCircle2 className="w-3.5 h-3.5" /> Enable</>}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* CA / ACCOUNTING TAB (PLATFORM DATA ONLY) */}
      {tab === 'accounting' && (
        accountingQ.isLoading || !accountingQ.data ? <LoadingSpinner /> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">
                Platform subscription accounting only — tenant-private sales and invoices are never exposed here.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => window.open(api.downloadUrl('/saas-admin/accounting/export?format=csv'), '_blank')}>
                  <Download className="w-3.5 h-3.5" /> CSV
                </Button>
                <Button size="sm" variant="secondary" onClick={() => window.open(api.downloadUrl('/saas-admin/accounting/export?format=xlsx'), '_blank')}>
                  <Download className="w-3.5 h-3.5" /> Excel
                </Button>
                <Button size="sm" variant="secondary" onClick={() => window.open(api.downloadUrl('/saas-admin/accounting/export?format=pdf'), '_blank')}>
                  <Download className="w-3.5 h-3.5" /> PDF
                </Button>
                <Button size="sm" variant="primary" onClick={() => setExpModal(true)}>
                  <Plus className="w-3.5 h-3.5" /> Add Expense
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <StatCard label="Subscription Revenue" value={formatCurrency(accountingQ.data.summary.subscriptionRevenueTotal, '₹')} sub={`Base: ₹${accountingQ.data.summary.subscriptionRevenueBase.toFixed(2)}`} icon={<IndianRupee className="w-5 h-5" />} tone="emerald" />
              <StatCard label="Output GST Collected" value={formatCurrency(accountingQ.data.summary.subscriptionGstCollected, '₹')} sub={`Net Payable: ₹${accountingQ.data.summary.netGstPayable.toFixed(2)}`} icon={<Calculator className="w-5 h-5" />} tone="indigo" />
              <StatCard label="Platform Expenses" value={formatCurrency(accountingQ.data.summary.platformExpenses, '₹')} sub={`Input GST: ₹${accountingQ.data.summary.expenseInputGst.toFixed(2)}`} icon={<CreditCard className="w-5 h-5" />} tone="rose" />
              <StatCard label="Net Operating Profit" value={formatCurrency(accountingQ.data.summary.netOperatingProfit, '₹')} sub={`${accountingQ.data.summary.platformInvoicesCount} platform invoices`} icon={<Crown className="w-5 h-5" />} tone="teal" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="overflow-hidden">
                <div className="px-4 py-3 border-b border-borderc font-bold text-sm">Platform Expenses</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Date</th><th className="text-left p-2.5">Category / Desc</th><th className="text-right p-2.5">Amount</th><th className="text-right p-2.5"></th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {accountingQ.data.expenses.map((e: any) => (
                      <tr key={e.id}>
                        <td className="p-2.5 text-ink-muted">{formatDate(e.expenseDate)}</td>
                        <td className="p-2.5"><p className="font-semibold text-ink">{e.category}</p><p className="text-ink-muted">{e.description} {e.vendor ? `• ${e.vendor}` : ''}</p></td>
                        <td className="p-2.5 text-right font-bold tabular-nums">{formatCurrency(e.amount, '₹')}{e.gstAmount > 0 ? <span className="block text-[10px] text-ink-muted">GST ₹{e.gstAmount}</span> : null}</td>
                        <td className="p-2.5 text-right"><button onClick={() => handleDeleteExpense(e.id)} className="text-rose-500 p-1 hover:bg-rose-500/10 rounded"><Trash2 className="w-3.5 h-3.5" /></button></td>
                      </tr>
                    ))}
                    {!accountingQ.data.expenses.length && <tr><td colSpan={4} className="p-6 text-center text-ink-muted">No platform expenses recorded yet.</td></tr>}
                  </tbody>
                </table>
              </Card>
              <Card className="overflow-hidden">
                <div className="px-4 py-3 border-b border-borderc font-bold text-sm">Platform Invoices (Subscription Billing)</div>
                <table className="w-full text-xs">
                  <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Invoice #</th><th className="text-left p-2.5">Customer / Plan</th><th className="text-right p-2.5">Total</th><th className="text-center p-2.5">Status</th></tr></thead>
                  <tbody className="divide-y divide-borderc/60">
                    {accountingQ.data.invoices.map((i: any) => (
                      <tr key={i.id}>
                        <td className="p-2.5 font-mono font-bold">{i.invoiceNumber}</td>
                        <td className="p-2.5">{i.customerName}<br /><span className="text-ink-muted">{i.planName}</span></td>
                        <td className="p-2.5 text-right font-bold tabular-nums">{formatCurrency(i.totalAmount, '₹')}</td>
                        <td className="p-2.5 text-center"><Badge tone="green">{i.status}</Badge></td>
                      </tr>
                    ))}
                    {!accountingQ.data.invoices.length && <tr><td colSpan={4} className="p-6 text-center text-ink-muted">No platform invoices generated yet.</td></tr>}
                  </tbody>
                </table>
              </Card>
            </div>
          </div>
        )
      )}

      {/* DEALERS / RESELLERS TAB */}
      {tab === 'dealers' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-xs text-ink-muted">Onboard resellers/dealers with unique referral codes, assigned businesses, and commission tracking.</p>
            <Button size="sm" variant="primary" onClick={openNewDealer}><Plus className="w-4 h-4" /> Add Dealer</Button>
          </div>
          <Card className="overflow-hidden">
            {dealersQ.isLoading ? <LoadingSpinner /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                    <tr>
                      <th className="text-left px-4 py-3">Dealer</th>
                      <th className="text-left px-4 py-3">Referral Code</th>
                      <th className="text-center px-4 py-3">Assigned</th>
                      <th className="text-right px-4 py-3">Commission</th>
                      <th className="text-center px-4 py-3">Status</th>
                      <th className="text-right px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderc/60">
                    {(dealersQ.data ?? []).map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-3">
                          <p className="font-bold text-ink">{d.name}</p>
                          <p className="text-[11px] text-ink-muted">{d.email} {d.region ? `• ${d.region}` : ''}</p>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-primary">{d.referralCode}</td>
                        <td className="px-4 py-3 text-center tabular-nums">{d.assignedCount}</td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <p className="font-bold">{formatCurrency(d.totalCommission, '₹')}</p>
                          <p className="text-[10px] text-amber-600">{d.commissionPercent}% • Pending ₹{d.pendingCommission}</p>
                        </td>
                        <td className="px-4 py-3 text-center"><Badge tone={d.isActive ? 'green' : 'red'}>{d.isActive ? 'ACTIVE' : 'INACTIVE'}</Badge></td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                          <Button size="sm" variant="ghost" onClick={() => setDealerDetailId(d.id)}>Details</Button>
                          <Button size="sm" variant="secondary" onClick={() => openEditDealer(d)}>Edit</Button>
                          <Button size="sm" variant="secondary" onClick={() => { setAssignDealer(d); setAssignTenantId(''); }}>Assign</Button>
                          <Button size="sm" variant="secondary" onClick={() => { setCommDealer(d); setCommTenantId(''); setCommBaseAmount(''); }}>+ Comm</Button>
                        </td>
                      </tr>
                    ))}
                    {!dealersQ.data?.length && <tr><td colSpan={6} className="p-8 text-center text-ink-muted">No dealers created yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'plans' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {(plansQ.data ?? []).map((p) => (
            <Card key={p.id} className="p-5 space-y-3">
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="text-lg font-extrabold">{p.name} <span className="text-xs font-mono text-ink-muted">({p.code})</span></h3>
                  <p className="text-xs text-ink-muted">{p.tagline}</p>
                </div>
                {p.isRecommended && <Badge tone="gold">Popular</Badge>}
              </div>
              <p className="text-2xl font-extrabold text-primary tabular-nums">₹{p.priceInr.toLocaleString('en-IN')} <span className="text-xs font-medium text-ink-muted">/ yr + {p.gstRate}% GST</span></p>
              <p className="text-xs text-ink-muted">Monthly: ₹{(p.monthlyPriceInr ?? 0).toLocaleString('en-IN')} • Trial: {p.trialDays}d • Offline: {p.limits?.offlineAllowed ? 'Yes' : 'No'}</p>
              <Button variant="secondary" size="sm" className="w-full" onClick={() => setEditPlan(structuredClone(p))}>
                Edit Pricing, Limits &amp; Features
              </Button>
            </Card>
          ))}
        </div>
      )}

      {tab === 'payments' && (
        <Card className="overflow-hidden">
          {paymentsQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 border-b border-borderc">
                  <tr>
                    <th className="text-left p-3">Receipt</th>
                    <th className="text-left p-3">Business</th>
                    <th className="text-left p-3">Plan</th>
                    <th className="text-right p-3">Total (incl. GST)</th>
                    <th className="text-center p-3">Status</th>
                    <th className="text-left p-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(paymentsQ.data ?? []).map((p) => (
                    <tr key={p.id}>
                      <td className="p-3 font-mono font-bold">{p.receiptNumber}</td>
                      <td className="p-3">{p.tenant?.name}<br /><span className="text-ink-muted">{p.tenant?.ownerEmail}</span></td>
                      <td className="p-3 font-semibold">{p.plan?.name}</td>
                      <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(p.totalAmount, '₹')}</td>
                      <td className="p-3 text-center"><Badge tone={p.status === 'CAPTURED' ? 'green' : p.status === 'FAILED' ? 'red' : 'amber'}>{p.status}</Badge></td>
                      <td className="p-3 text-ink-muted">{formatDateTime(p.createdAt)}</td>
                    </tr>
                  ))}
                  {!paymentsQ.data?.length && <tr><td colSpan={6} className="p-8 text-center text-ink-muted">No subscription payments yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'tickets' && (
        <Card className="p-4 space-y-2.5">
          {ticketsQ.isLoading ? <LoadingSpinner /> : !(ticketsQ.data ?? []).length ? (
            <p className="text-xs text-ink-muted text-center py-8">No support requests submitted yet.</p>
          ) : (
            (ticketsQ.data ?? []).map((tk) => (
              <div key={tk.id} className="p-3.5 rounded-xl border border-borderc flex flex-wrap items-start justify-between gap-3 text-xs">
                <div>
                  <p className="font-bold text-ink">{tk.subject}</p>
                  <p className="text-ink-muted mt-0.5">{tk.message}</p>
                  <p className="text-[11px] text-ink-muted mt-1">{tk.userEmail} • {formatDateTime(tk.createdAt)}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={tk.status === 'RESOLVED' ? 'green' : tk.status === 'IN_PROGRESS' ? 'amber' : 'red'}>{tk.status}</Badge>
                  <Select value={tk.status} onChange={(e) => updateTicketStatus(tk.id, e.target.value as any)} className="h-7 text-[11px]">
                    <option value="OPEN">OPEN</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="RESOLVED">RESOLVED</option>
                  </Select>
                </div>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'logins' && (
        <Card className="overflow-hidden">
          {loginsQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 border-b border-borderc">
                  <tr>
                    <th className="text-left p-3">Time</th>
                    <th className="text-left p-3">Email</th>
                    <th className="text-left p-3">Role</th>
                    <th className="text-left p-3">Event</th>
                    <th className="text-left p-3">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(loginsQ.data ?? []).map((l) => (
                    <tr key={l.id}>
                      <td className="p-3 text-ink-muted">{formatDateTime(l.createdAt)}</td>
                      <td className="p-3 font-medium">{l.email}</td>
                      <td className="p-3 text-ink-muted">{l.user?.role?.key || '-'}</td>
                      <td className="p-3">
                        <Badge tone={String(l.event).includes('SUCCESS') ? 'green' : String(l.event).includes('FAIL') || String(l.event).includes('DENIED') ? 'red' : 'slate'}>
                          {l.event}
                        </Badge>
                      </td>
                      <td className="p-3 text-ink-muted">{l.ipAddress || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'platform' && platformDraft && (
        <Card className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Platform Name"><Input value={platformDraft.platformName} onChange={(e) => setPlatformDraft({ ...platformDraft, platformName: e.target.value })} /></Field>
          <Field label="Support Email"><Input value={platformDraft.supportEmail} onChange={(e) => setPlatformDraft({ ...platformDraft, supportEmail: e.target.value })} /></Field>
          <Field label="Company GSTIN"><Input value={platformDraft.companyGstin} onChange={(e) => setPlatformDraft({ ...platformDraft, companyGstin: e.target.value })} /></Field>
          <Field label="Default Free Trial Days"><Input type="number" min="1" value={platformDraft.defaultTrialDays} onChange={(e) => setPlatformDraft({ ...platformDraft, defaultTrialDays: e.target.value })} /></Field>
          <Field label="Default Subscription GST (%)"><Input type="number" min="0" max="100" value={platformDraft.defaultGstRate} onChange={(e) => setPlatformDraft({ ...platformDraft, defaultGstRate: e.target.value })} /></Field>
          <Field label="Trial Feature Grant Plan">
            <Select value={platformDraft.trialGrantPlanCode} onChange={(e) => setPlatformDraft({ ...platformDraft, trialGrantPlanCode: e.target.value })}>
              <option value="GOLD">Gold (All Features)</option>
              <option value="SILVER">Silver</option>
            </Select>
          </Field>
          <div className="sm:col-span-2 lg:col-span-3 space-y-2.5 pt-2 border-t border-borderc">
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={Boolean(platformDraft.autoStartTrialOnSignup)} onChange={(e) => setPlatformDraft({ ...platformDraft, autoStartTrialOnSignup: e.target.checked })} className="accent-primary w-4 h-4" />
              Automatically activate premium trial upon new shopkeeper registration
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input type="checkbox" checked={Boolean(platformDraft.autoDowngradeEnabled)} onChange={(e) => setPlatformDraft({ ...platformDraft, autoDowngradeEnabled: e.target.checked })} className="accent-primary w-4 h-4" />
                Automatically downgrade expired trials &amp; plans to Free (preserving all business data)
              </label>
              <Button variant="primary" onClick={savePlatformCfg}>Save SaaS Settings</Button>
            </div>
          </div>
        </Card>
      )}

      {tab === 'audit' && (
        <Card className="p-4 space-y-2 max-h-[540px] overflow-y-auto">
          {(auditQ.data ?? []).map((a) => (
            <div key={a.id} className="p-3 rounded-xl bg-surface-muted/60 text-xs flex flex-wrap justify-between gap-2">
              <div>
                <span className="font-bold text-primary">{a.action}</span> • {a.entityType} {a.tenant?.name ? `(${a.tenant.name})` : ''}
                <p className="text-ink-muted">{a.user?.name || 'System'} • {a.user?.email || ''}</p>
              </div>
              <span className="text-ink-muted">{formatDateTime(a.createdAt)}</span>
            </div>
          ))}
        </Card>
      )}

      {/* Manual Plan Override Modal */}
      <Modal open={!!overrideTarget} onClose={() => setOverrideTarget(null)} title={`Manage Plan — ${overrideTarget?.name ?? ''}`} size="sm">
        <div className="space-y-3">
          <Field label="Action">
            <Select value={ovMode} onChange={(e) => setOvMode(e.target.value as any)}>
              <option value="ACTIVATE_PAID">Activate Paid Plan Now</option>
              <option value="EXTEND_DAYS">Extend Current Subscription</option>
              <option value="START_TRIAL">Start / Reset Trial</option>
              <option value="DOWNGRADE_FREE">Downgrade to Free</option>
            </Select>
          </Field>
          <Field label="Plan">
            <Select value={ovPlan} onChange={(e) => setOvPlan(e.target.value as any)}>
              <option value="GOLD">Gold</option>
              <option value="SILVER">Silver</option>
              <option value="FREE">Free</option>
            </Select>
          </Field>
          {ovMode !== 'DOWNGRADE_FREE' && (
            <Field label="Duration (Days)"><Input type="number" min="1" value={ovDays} onChange={(e) => setOvDays(e.target.value)} /></Field>
          )}
          <Field label="Audit Note"><Input value={ovNotes} onChange={(e) => setOvNotes(e.target.value)} /></Field>
          <Button variant="primary" onClick={submitOverride} className="w-full">Apply Change</Button>
        </div>
      </Modal>

      {/* Edit Plan Modal */}
      <Modal open={!!editPlan} onClose={() => setEditPlan(null)} title={`Edit Plan — ${editPlan?.name ?? ''}`} size="lg">
        {editPlan && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Name"><Input value={editPlan.name} onChange={(e) => setEditPlan({ ...editPlan, name: e.target.value })} /></Field>
              <Field label="Annual Price (₹)"><Input type="number" value={editPlan.priceInr} onChange={(e) => setEditPlan({ ...editPlan, priceInr: e.target.value })} /></Field>
              <Field label="Monthly Price (₹)"><Input type="number" value={editPlan.monthlyPriceInr ?? 0} onChange={(e) => setEditPlan({ ...editPlan, monthlyPriceInr: e.target.value })} /></Field>
              <Field label="GST Rate (%)"><Input type="number" value={editPlan.gstRate} onChange={(e) => setEditPlan({ ...editPlan, gstRate: e.target.value })} /></Field>
              <Field label="Trial Days"><Input type="number" value={editPlan.trialDays} onChange={(e) => setEditPlan({ ...editPlan, trialDays: e.target.value })} /></Field>
              <Field label="Duration Days"><Input type="number" value={editPlan.durationDays} onChange={(e) => setEditPlan({ ...editPlan, durationDays: e.target.value })} /></Field>
              <Field label="Max Branches (-1 = ∞)"><Input type="number" value={editPlan.limits.maxBranches} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxBranches: e.target.value } })} /></Field>
              <Field label="Max Users (-1 = ∞)"><Input type="number" value={editPlan.limits.maxUsers} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxUsers: e.target.value } })} /></Field>
              <Field label="Max Products (-1 = ∞)"><Input type="number" value={editPlan.limits.maxProducts} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxProducts: e.target.value } })} /></Field>
              <Field label="Max Bills/Mo (-1 = ∞)"><Input type="number" value={editPlan.limits.maxInvoicesPerMonth} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxInvoicesPerMonth: e.target.value } })} /></Field>
              <Field label="Max Storage MB (-1 = ∞)"><Input type="number" value={editPlan.limits.maxStorageMb ?? -1} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxStorageMb: e.target.value } })} /></Field>
              <label className="flex items-center gap-2 text-xs font-semibold pt-5 cursor-pointer">
                <input type="checkbox" checked={Boolean(editPlan.limits.offlineAllowed)} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, offlineAllowed: e.target.checked } })} className="accent-primary w-4 h-4" />
                Allow Offline Desktop Sync
              </label>
            </div>
            <div>
              <p className="text-xs font-bold text-ink-muted mb-2">Feature Access Flags</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {Object.entries(editPlan.features as Record<string, boolean>).map(([k, v]) => (
                  <label key={k} className="flex items-center gap-2 p-2 rounded-lg bg-surface-muted/60 cursor-pointer">
                    <input type="checkbox" checked={v} onChange={(e) => setEditPlan({ ...editPlan, features: { ...editPlan.features, [k]: e.target.checked } })} className="accent-primary" />
                    <span className="truncate font-mono text-[11px]">{k}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditPlan(null)}>Cancel</Button>
              <Button variant="primary" onClick={savePlanEdit}>Save Plan</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Platform Expense Modal */}
      <Modal open={expModal} onClose={() => setExpModal(false)} title="Record Platform Expense" size="sm">
        <div className="space-y-3">
          <Field label="Category" required><Input value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} /></Field>
          <Field label="Description" required><Input value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} placeholder="AWS / Server bill, Marketing..." /></Field>
          <Field label="Vendor"><Input value={expForm.vendor} onChange={(e) => setExpForm({ ...expForm, vendor: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Amount (₹)" required><Input type="number" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} /></Field>
            <Field label="Input GST (₹)"><Input type="number" step="0.01" value={expForm.gstAmount} onChange={(e) => setExpForm({ ...expForm, gstAmount: e.target.value })} /></Field>
          </div>
          <Button variant="primary" className="w-full" onClick={handleAddExpense}>Save Expense</Button>
        </div>
      </Modal>

      {/* Add / Edit Dealer Modal */}
      <Modal open={dealerModal} onClose={() => setDealerModal(false)} title={editingDealer ? `Edit Dealer — ${editingDealer.name}` : 'Add Dealer / Reseller'} size="sm">
        <div className="space-y-3">
          <Field label="Name" required><Input value={dealerForm.name} onChange={(e) => setDealerForm({ ...dealerForm, name: e.target.value })} /></Field>
          {!editingDealer && <Field label="Email (Dealer OTP Login)" required><Input type="email" value={dealerForm.email} onChange={(e) => setDealerForm({ ...dealerForm, email: e.target.value })} /></Field>}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Phone"><Input value={dealerForm.phone} onChange={(e) => setDealerForm({ ...dealerForm, phone: e.target.value })} /></Field>
            <Field label="Region"><Input value={dealerForm.region} onChange={(e) => setDealerForm({ ...dealerForm, region: e.target.value })} /></Field>
          </div>
          <Field label="Commission %"><Input type="number" min="0" max="80" value={dealerForm.commissionPercent} onChange={(e) => setDealerForm({ ...dealerForm, commissionPercent: e.target.value })} /></Field>
          <div className="space-y-1.5 text-xs">
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={dealerForm.canViewContact} onChange={(e) => setDealerForm({ ...dealerForm, canViewContact: e.target.checked })} className="accent-primary" /> Allow viewing assigned business email/phone</label>
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={dealerForm.canViewBilling} onChange={(e) => setDealerForm({ ...dealerForm, canViewBilling: e.target.checked })} className="accent-primary" /> Allow viewing subscription status details</label>
            {editingDealer && <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={dealerForm.isActive} onChange={(e) => setDealerForm({ ...dealerForm, isActive: e.target.checked })} className="accent-primary" /> Active dealer account</label>}
          </div>
          <Button variant="primary" className="w-full" onClick={saveDealer}>{editingDealer ? 'Update Dealer' : 'Create Dealer'}</Button>
        </div>
      </Modal>

      {/* Assign Business to Dealer */}
      <Modal open={!!assignDealer} onClose={() => setAssignDealer(null)} title={`Assign Business to ${assignDealer?.name ?? ''}`} size="sm">
        <div className="space-y-3">
          <Field label="Select Business Tenant" required>
            <Select value={assignTenantId} onChange={(e) => setAssignTenantId(e.target.value)}>
              <option value="">Choose business...</option>
              {(tenantsQ.data ?? []).map((tn) => <option key={tn.id} value={tn.id}>{tn.name} ({tn.ownerEmail})</option>)}
            </Select>
          </Field>
          <Button variant="primary" className="w-full" onClick={submitAssignDealer}>Assign Business</Button>
        </div>
      </Modal>

      {/* Record Dealer Commission */}
      <Modal open={!!commDealer} onClose={() => setCommDealer(null)} title={`Record Commission — ${commDealer?.name ?? ''}`} size="sm">
        <div className="space-y-3">
          <Field label="Business Tenant" required>
            <Select value={commTenantId} onChange={(e) => setCommTenantId(e.target.value)}>
              <option value="">Choose business...</option>
              {(tenantsQ.data ?? []).map((tn) => <option key={tn.id} value={tn.id}>{tn.name}</option>)}
            </Select>
          </Field>
          <Field label="Subscription Base Amount (₹)" required><Input type="number" step="0.01" value={commBaseAmount} onChange={(e) => setCommBaseAmount(e.target.value)} /></Field>
          <Field label="Payout Status">
            <Select value={commStatus} onChange={(e) => setCommStatus(e.target.value as any)}>
              <option value="PENDING">PENDING</option>
              <option value="PAID">PAID</option>
            </Select>
          </Field>
          <Button variant="primary" className="w-full" onClick={submitCommission}>Record Commission ({commDealer?.commissionPercent}%)</Button>
        </div>
      </Modal>

      {/* Dealer Details Modal */}
      <Modal open={!!dealerDetailId} onClose={() => setDealerDetailId(null)} title="Dealer Assignments & Commissions" size="md">
        {dealerDetailQ.isLoading || !dealerDetailQ.data ? <LoadingSpinner /> : (
          <div className="space-y-4 text-xs">
            <div>
              <p className="font-bold mb-1.5">Assigned Businesses ({dealerDetailQ.data.assignments.length})</p>
              {dealerDetailQ.data.assignments.map((a: any) => (
                <div key={a.id} className="p-2 rounded-lg bg-surface-muted/60 flex justify-between mb-1">
                  <span className="font-semibold">{a.tenant?.name || a.tenantId}</span>
                  <Badge tone="teal">{a.tenant?.currentPlan?.name || 'Free'}</Badge>
                </div>
              ))}
              {!dealerDetailQ.data.assignments.length && <p className="text-ink-muted">No businesses assigned yet.</p>}
            </div>
            <div>
              <p className="font-bold mb-1.5">Commissions ({dealerDetailQ.data.commissions.length})</p>
              {dealerDetailQ.data.commissions.map((c: any) => (
                <div key={c.id} className="p-2 rounded-lg bg-surface-muted/60 flex justify-between mb-1">
                  <span>Base ₹{c.baseAmount} × {c.commissionPct}%</span>
                  <span className="font-bold">{formatCurrency(c.amount, '₹')} <Badge tone={c.status === 'PAID' ? 'green' : 'amber'}>{c.status}</Badge></span>
                </div>
              ))}
              {!dealerDetailQ.data.commissions.length && <p className="text-ink-muted">No commissions recorded yet.</p>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
