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
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency, formatDate, formatDateTime } from '../lib/utils';
import { Button, Card, Badge, Input, Select, Field, Modal, PageHeader, StatCard, AnimatedNumber, LoadingSpinner } from '../components/ui';

type SaasTab = 'overview' | 'tenants' | 'plans' | 'payments' | 'platform' | 'audit';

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

  const overviewQ = useQuery({ queryKey: ['saas-overview'], queryFn: () => api.get<any>('/saas-admin/overview') });
  const tenantsQ = useQuery({ queryKey: ['saas-tenants'], queryFn: () => api.get<any[]>('/saas-admin/tenants'), enabled: tab === 'tenants' });
  const plansQ = useQuery({ queryKey: ['saas-plans'], queryFn: () => api.get<any[]>('/saas-admin/plans'), enabled: tab === 'plans' });
  const paymentsQ = useQuery({ queryKey: ['saas-payments'], queryFn: () => api.get<any[]>('/saas-admin/payments'), enabled: tab === 'payments' });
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
        gstRate: Number(editPlan.gstRate),
        durationDays: Number(editPlan.durationDays),
        trialDays: Number(editPlan.trialDays),
        isRecommended: editPlan.isRecommended,
        limits: {
          maxBranches: Number(editPlan.limits.maxBranches),
          maxUsers: Number(editPlan.limits.maxUsers),
          maxProducts: Number(editPlan.limits.maxProducts),
          maxInvoicesPerMonth: Number(editPlan.limits.maxInvoicesPerMonth),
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
        autoDowngradeEnabled: Boolean(platformDraft.autoDowngradeEnabled),
      });
      queryClient.invalidateQueries({ queryKey: ['saas-platform-cfg'] });
      toast('Platform SaaS settings saved.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Save failed.', 'error');
    }
  };

  const ov = overviewQ.data;

  return (
    <div className="space-y-5 max-w-[1480px] mx-auto animate-page">
      <PageHeader
        title="Super Admin SaaS Control Portal"
        subtitle="Manage business tenants, Free/Silver/Gold plans, trial rules, Razorpay revenue & audit logs."
        badge={<Badge tone="gold" dot>Platform Admin</Badge>}
      />

      <Card className="p-2 flex flex-wrap gap-1.5">
        {[
          { id: 'overview', label: 'SaaS Overview', icon: IndianRupee },
          { id: 'tenants', label: 'Businesses / Tenants', icon: Building2 },
          { id: 'plans', label: 'Plans & Features', icon: Crown },
          { id: 'payments', label: 'Payment History', icon: CreditCard },
          { id: 'platform', label: 'Trial & GST Rules', icon: Settings },
          { id: 'audit', label: 'Audit Logs', icon: History },
        ].map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id as SaasTab)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition',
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
              <StatCard label="Total Businesses" value={<AnimatedNumber value={ov.kpis.totalBusinesses} />} icon={<Building2 className="w-5 h-5" />} tone="teal" />
              <StatCard label="Active Trial Users" value={<AnimatedNumber value={ov.kpis.trialUsers} />} sub="30-day Gold trial" icon={<Clock className="w-5 h-5" />} tone="amber" />
              <StatCard label="Paid Subscribers" value={<AnimatedNumber value={ov.kpis.activeSubscribers} />} sub={`${ov.kpis.expiredOrDowngraded} expired/free`} icon={<Users className="w-5 h-5" />} tone="indigo" />
              <StatCard label="SaaS Revenue (incl. GST)" value={<AnimatedNumber value={ov.kpis.totalRevenue} prefix="₹" decimals={2} />} sub={`GST: ₹${ov.kpis.totalGstCollected.toFixed(2)}`} icon={<IndianRupee className="w-5 h-5" />} tone="emerald" />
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
                <h3 className="text-sm font-bold">Plan Distribution</h3>
                {ov.planDistribution.map((p: any) => (
                  <div key={p.code} className="p-3 rounded-xl bg-surface-muted/70 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-ink">{p.name}</p>
                      <p className="text-[11px] text-ink-muted">₹{p.priceInr.toLocaleString('en-IN')} / yr</p>
                    </div>
                    <Badge tone={p.code === 'GOLD' ? 'gold' : p.code === 'SILVER' ? 'indigo' : 'slate'}>{p.count} biz</Badge>
                  </div>
                ))}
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
                    <th className="text-center px-4 py-3">Usage</th>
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
              <p className="text-2xl font-extrabold text-primary tabular-nums">₹{p.priceInr.toLocaleString('en-IN')} <span className="text-xs font-medium text-ink-muted">+ {p.gstRate}% GST</span></p>
              <p className="text-xs text-ink-muted">Trial: {p.trialDays}d • Duration: {p.durationDays}d</p>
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
          <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pt-2 border-t border-borderc">
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={platformDraft.autoDowngradeEnabled} onChange={(e) => setPlatformDraft({ ...platformDraft, autoDowngradeEnabled: e.target.checked })} className="accent-primary w-4 h-4" />
              Automatically downgrade expired trials &amp; plans to Free (preserving all business data)
            </label>
            <Button variant="primary" onClick={savePlatformCfg}>Save SaaS Settings</Button>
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
              <Field label="GST Rate (%)"><Input type="number" value={editPlan.gstRate} onChange={(e) => setEditPlan({ ...editPlan, gstRate: e.target.value })} /></Field>
              <Field label="Trial Days"><Input type="number" value={editPlan.trialDays} onChange={(e) => setEditPlan({ ...editPlan, trialDays: e.target.value })} /></Field>
              <Field label="Duration Days"><Input type="number" value={editPlan.durationDays} onChange={(e) => setEditPlan({ ...editPlan, durationDays: e.target.value })} /></Field>
              <Field label="Max Branches (-1 = ∞)"><Input type="number" value={editPlan.limits.maxBranches} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxBranches: e.target.value } })} /></Field>
              <Field label="Max Users (-1 = ∞)"><Input type="number" value={editPlan.limits.maxUsers} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxUsers: e.target.value } })} /></Field>
              <Field label="Max Products (-1 = ∞)"><Input type="number" value={editPlan.limits.maxProducts} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxProducts: e.target.value } })} /></Field>
              <Field label="Max Bills/Mo (-1 = ∞)"><Input type="number" value={editPlan.limits.maxInvoicesPerMonth} onChange={(e) => setEditPlan({ ...editPlan, limits: { ...editPlan.limits, maxInvoicesPerMonth: e.target.value } })} /></Field>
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
    </div>
  );
}
