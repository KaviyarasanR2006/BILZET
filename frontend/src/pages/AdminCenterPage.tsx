import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Palette,
  Languages,
  LayoutGrid,
  Settings2,
  Receipt,
  FormInput,
  Bell,
  ShieldCheck,
  Building2,
  Users,
  History,
  Eye,
  Save,
  RotateCcw,
  Plus,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatDateTime } from '../lib/utils';
import type { AppConfig } from '../types';
import { Button, Badge, Card, Input, Select, Field, Modal, PageHeader, LoadingSpinner, ConfirmDialog } from '../components/ui';

type AdminTab =
  | 'theme'
  | 'labels'
  | 'modules'
  | 'billing'
  | 'invoice'
  | 'fields'
  | 'templates'
  | 'roles'
  | 'branches'
  | 'users'
  | 'history';

const EDITABLE_LABEL_KEYS = [
  'app.title', 'nav.dashboard', 'nav.pos', 'nav.invoices', 'nav.products', 'nav.inventory',
  'nav.customers', 'nav.suppliers', 'nav.returns', 'nav.reports', 'nav.admin',
  'pos.newBill', 'pos.checkout', 'pos.holdBill', 'pos.completeSale', 'pos.grandTotal',
  'pos.searchPlaceholder', 'pos.walkInCustomer', 'dashboard.title', 'dashboard.todaySales',
  'products.title', 'products.addProduct', 'invoices.title', 'returns.title', 'reports.title',
];

export function AdminCenterPage() {
  const { setPreviewConfig, refreshSession, t, toast } = useApp();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<AdminTab>('theme');
  const [draft, setDraft] = useState<AppConfig | null>(null);
  const [summary, setSummary] = useState('Updated customization settings');
  const [saving, setSaving] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);

  // Branch / User creation modals
  const [branchModal, setBranchModal] = useState(false);
  const [newBranch, setNewBranch] = useState({ code: '', name: '', city: '', stateCode: '33', gstin: '' });
  const [userModal, setUserModal] = useState(false);
  const [newUser, setNewUser] = useState({ name: '', email: '', roleId: '', branchId: '' });

  const cfgQ = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => api.get<{ active: AppConfig; defaults: AppConfig; translations: { en: Record<string, string>; ta: Record<string, string> } }>('/admin/config'),
  });
  const historyQ = useQuery({ queryKey: ['admin-history'], queryFn: () => api.get<any[]>('/admin/config/history'), enabled: tab === 'history' });
  const rolesQ = useQuery({ queryKey: ['admin-roles'], queryFn: () => api.get<{ roles: any[]; permissions: any[] }>('/admin/roles'), enabled: tab === 'roles' || userModal });
  const branchesQ = useQuery({ queryKey: ['admin-branches'], queryFn: () => api.get<any[]>('/admin/branches'), enabled: tab === 'branches' || userModal });
  const usersQ = useQuery({ queryKey: ['admin-users'], queryFn: () => api.get<any[]>('/admin/users'), enabled: tab === 'users' });
  const loginLogsQ = useQuery({ queryKey: ['admin-login-logs'], queryFn: () => api.get<any[]>('/auth/login-activity?limit=25'), enabled: tab === 'users' });
  const auditLogsQ = useQuery({ queryKey: ['admin-audit'], queryFn: () => api.get<{ items: any[] }>('/admin/audit-logs?limit=30'), enabled: tab === 'history' });

  useEffect(() => {
    if (cfgQ.data?.active && !draft) {
      setDraft(structuredClone(cfgQ.data.active));
    }
  }, [cfgQ.data, draft]);

  const handlePublish = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const updated = await api.post<AppConfig>('/admin/config', { ...draft, summary });
      setDraft(structuredClone(updated));
      setPreviewConfig(null);
      await refreshSession();
      queryClient.invalidateQueries({ queryKey: ['admin-config'] });
      queryClient.invalidateQueries({ queryKey: ['admin-history'] });
      toast(`Published configuration v${updated.version}!`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to publish configuration.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    try {
      const reset = await api.post<AppConfig>('/admin/config/reset');
      setDraft(structuredClone(reset));
      setPreviewConfig(null);
      await refreshSession();
      setResetConfirm(false);
      toast('Configuration reset to factory defaults.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Reset failed.', 'error');
    }
  };

  const handleRestoreVersion = async (id: string) => {
    try {
      const restored = await api.post<AppConfig>(`/admin/config/restore/${id}`);
      setDraft(structuredClone(restored));
      setPreviewConfig(null);
      await refreshSession();
      queryClient.invalidateQueries({ queryKey: ['admin-history'] });
      toast(`Restored as version v${restored.version}.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Restore failed.', 'error');
    }
  };

  const handleLogoUpload = async (file: File) => {
    try {
      const res = await api.upload<{ logoUrl: string }>('/admin/logo', file);
      setDraft((d) => (d ? { ...d, themeConfig: { ...d.themeConfig, logoUrl: res.logoUrl } } : d));
      toast('Logo uploaded! Click Save & Publish to apply.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Logo upload failed.', 'error');
    }
  };

  const toggleRolePermission = async (role: any, permKey: string) => {
    const exists = role.permissions.includes(permKey);
    const next = exists ? role.permissions.filter((p: string) => p !== permKey) : [...role.permissions, permKey];
    try {
      await api.put(`/admin/roles/${role.id}/permissions`, { permissions: next });
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
      toast(`Updated permissions for ${role.name}.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Permission update failed.', 'error');
    }
  };

  const handleCreateBranch = async () => {
    try {
      await api.post('/admin/branches', newBranch);
      setBranchModal(false);
      setNewBranch({ code: '', name: '', city: '', stateCode: '33', gstin: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-branches'] });
      refreshSession();
      toast('Branch created.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to create branch.', 'error');
    }
  };

  const handleCreateUser = async () => {
    try {
      await api.post('/admin/users', { ...newUser, branchId: newUser.branchId || null });
      setUserModal(false);
      setNewUser({ name: '', email: '', roleId: '', branchId: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      toast('Employee created. They can now sign in via Email OTP.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to create user.', 'error');
    }
  };

  if (cfgQ.isLoading || !draft) return <LoadingSpinner />;

  const tabs: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'theme', label: 'Theme & Branding', icon: Palette },
    { id: 'labels', label: 'Labels & தமிழ்/EN', icon: Languages },
    { id: 'modules', label: 'Modules & Menus', icon: LayoutGrid },
    { id: 'billing', label: 'Tax & Billing Rules', icon: Settings2 },
    { id: 'invoice', label: 'Invoice Template', icon: Receipt },
    { id: 'fields', label: 'Form Fields', icon: FormInput },
    { id: 'templates', label: 'Notifications', icon: Bell },
    { id: 'roles', label: 'Roles & RBAC', icon: ShieldCheck },
    { id: 'branches', label: 'Branches & Counters', icon: Building2 },
    { id: 'users', label: 'Employees & Logs', icon: Users },
    { id: 'history', label: 'Versions & Audit', icon: History },
  ];

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title={t('admin.title')}
        subtitle={`Customize every label, theme, module, tax rule & role without editing source code (Active v${cfgQ.data?.active.version ?? 0}).`}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => { setPreviewConfig(structuredClone(draft)); toast('Live preview active!', 'info'); }}>
              <Eye className="w-4 h-4" /> Preview
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setResetConfirm(true)}>
              <RotateCcw className="w-4 h-4" /> {t('admin.resetDefaults')}
            </Button>
            <Button variant="primary" size="md" loading={saving} onClick={handlePublish}>
              <Save className="w-4 h-4" /> {t('admin.saveConfig')}
            </Button>
          </>
        }
      />

      <Card className="p-2 flex flex-wrap gap-1">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition',
              tab === tb.id ? 'bg-primary text-primary-foreground shadow-sm' : 'text-ink-muted hover:bg-surface-muted'
            )}
          >
            <tb.icon className="w-3.5 h-3.5" /> {tb.label}
          </button>
        ))}
      </Card>

      <Card className="p-4 flex flex-col sm:flex-row sm:items-center gap-2 bg-surface-muted/40">
        <span className="text-xs font-semibold text-ink-muted shrink-0">Version Change Note:</span>
        <Input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Describe this configuration change..." className="max-w-lg" />
      </Card>

      {/* THEME & BRANDING */}
      {tab === 'theme' && (
        <Card className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Business Name"><Input value={draft.themeConfig.businessName} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, businessName: e.target.value } })} /></Field>
          <Field label="Tagline"><Input value={draft.themeConfig.tagline} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, tagline: e.target.value } })} /></Field>
          <Field label="Primary Brand Color">
            <div className="flex gap-2">
              <input type="color" value={draft.themeConfig.primaryColor} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, primaryColor: e.target.value } })} className="w-12 h-9 rounded border border-borderc" />
              <Input value={draft.themeConfig.primaryColor} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, primaryColor: e.target.value } })} />
            </div>
          </Field>
          <Field label="Accent Highlight Color">
            <div className="flex gap-2">
              <input type="color" value={draft.themeConfig.accentColor} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, accentColor: e.target.value } })} className="w-12 h-9 rounded border border-borderc" />
              <Input value={draft.themeConfig.accentColor} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, accentColor: e.target.value } })} />
            </div>
          </Field>
          <Field label="Typography Font">
            <Select value={draft.themeConfig.fontFamily} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, fontFamily: e.target.value } })}>
              {['Inter', 'Plus Jakarta Sans', 'Noto Sans Tamil', 'system-ui'].map((f) => <option key={f} value={f}>{f}</option>)}
            </Select>
          </Field>
          <Field label="Corner Radius">
            <Select value={draft.themeConfig.borderRadius} onChange={(e) => setDraft({ ...draft, themeConfig: { ...draft.themeConfig, borderRadius: e.target.value } })}>
              <option value="0.25rem">Sharp (4px)</option>
              <option value="0.5rem">Compact (8px)</option>
              <option value="0.75rem">Balanced (12px)</option>
              <option value="1rem">Soft (16px)</option>
            </Select>
          </Field>
          <div className="sm:col-span-2 lg:col-span-3 space-y-2">
            <span className="text-xs font-medium text-ink-muted block">Brand Logo (PNG/JPG/WebP — auto-fit without cropping)</span>
            <div className="flex flex-wrap items-center gap-4">
              {draft.themeConfig.logoUrl && (
                <div className="h-20 w-44 rounded-xl bg-white border border-borderc p-2 flex items-center justify-center overflow-hidden">
                  <img src={draft.themeConfig.logoUrl} alt="Brand logo" className="max-h-full max-w-full object-contain" />
                </div>
              )}
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => e.target.files?.[0] && handleLogoUpload(e.target.files[0])} className="text-xs" />
            </div>
          </div>
        </Card>
      )}

      {/* LABELS & TAMIL/ENGLISH TRANSLATIONS */}
      {tab === 'labels' && (
        <Card className="overflow-hidden">
          <div className="p-4 border-b border-borderc text-xs text-ink-muted">
            Override any button name, menu heading, or POS prompt in both <strong>English</strong> and <strong>தமிழ் (Tamil)</strong>. Leave blank to keep default.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                <tr><th className="text-left p-3">Key</th><th className="text-left p-3">English Label</th><th className="text-left p-3">Tamil Label (தமிழ்)</th></tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {EDITABLE_LABEL_KEYS.map((key) => (
                  <tr key={key}>
                    <td className="p-2.5 font-mono text-[11px] text-ink-muted">{key}</td>
                    <td className="p-2.5">
                      <Input
                        placeholder={cfgQ.data?.translations.en[key] || key}
                        value={draft.labelOverrides.en[key] ?? ''}
                        onChange={(e) => setDraft({ ...draft, labelOverrides: { ...draft.labelOverrides, en: { ...draft.labelOverrides.en, [key]: e.target.value } } })}
                      />
                    </td>
                    <td className="p-2.5">
                      <Input
                        placeholder={cfgQ.data?.translations.ta[key] || key}
                        value={draft.labelOverrides.ta[key] ?? ''}
                        onChange={(e) => setDraft({ ...draft, labelOverrides: { ...draft.labelOverrides, ta: { ...draft.labelOverrides.ta, [key]: e.target.value } } })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* MODULES, MENUS & WIDGETS */}
      {tab === 'modules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2">
            <h3 className="text-sm font-bold mb-2">Enable / Disable Modules</h3>
            {Object.entries(draft.enabledModules).map(([mod, enabled]) => (
              <label key={mod} className="flex items-center justify-between py-1.5 text-xs border-b border-borderc/50 cursor-pointer">
                <span className="capitalize font-medium">{mod}</span>
                <input type="checkbox" checked={enabled} disabled={mod === 'admin'} onChange={(e) => setDraft({ ...draft, enabledModules: { ...draft.enabledModules, [mod]: e.target.checked } })} className="accent-primary w-4 h-4" />
              </label>
            ))}
          </Card>
          <Card className="p-4 space-y-2">
            <h3 className="text-sm font-bold mb-2">Navigation Menus</h3>
            {draft.navMenus.map((m, i) => (
              <div key={m.id} className="flex items-center justify-between gap-2 py-1.5 text-xs border-b border-borderc/50">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={m.visible} onChange={(e) => setDraft({ ...draft, navMenus: draft.navMenus.map((x, idx) => (idx === i ? { ...x, visible: e.target.checked } : x)) })} className="accent-primary" />
                  <span className="font-medium">{t(m.labelKey)}</span>
                </label>
                <Input type="number" className="w-16 h-7 text-xs text-center" value={m.order} onChange={(e) => setDraft({ ...draft, navMenus: draft.navMenus.map((x, idx) => (idx === i ? { ...x, order: Number(e.target.value) } : x)) })} />
              </div>
            ))}
          </Card>
          <Card className="p-4 space-y-2">
            <h3 className="text-sm font-bold mb-2">Dashboard Widgets</h3>
            {draft.dashboardWidgets.map((w, i) => (
              <label key={w.id} className="flex items-center justify-between py-1.5 text-xs border-b border-borderc/50 cursor-pointer">
                <span className="font-medium">{t(w.titleKey)}</span>
                <input type="checkbox" checked={w.visible} onChange={(e) => setDraft({ ...draft, dashboardWidgets: draft.dashboardWidgets.map((x, idx) => (idx === i ? { ...x, visible: e.target.checked } : x)) })} className="accent-primary w-4 h-4" />
              </label>
            ))}
          </Card>
        </div>
      )}

      {/* TAX & BILLING RULES */}
      {tab === 'billing' && (
        <Card className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Currency Code"><Input value={draft.billingRules.currency} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, currency: e.target.value } })} /></Field>
          <Field label="Currency Symbol"><Input value={draft.billingRules.currencySymbol} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, currencySymbol: e.target.value } })} /></Field>
          <Field label="Invoice Prefix"><Input value={draft.billingRules.invoicePrefix} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, invoicePrefix: e.target.value.toUpperCase() } })} /></Field>
          <Field label="Rounding Mode">
            <Select value={draft.billingRules.roundingMode} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, roundingMode: e.target.value as any } })}>
              <option value="NONE">No Rounding</option>
              <option value="NEAREST_RUPEE">Nearest Rupee</option>
              <option value="NEAREST_0_50">Nearest 0.50</option>
            </Select>
          </Field>
          <Field label="Max Cashier Discount (%)"><Input type="number" min="0" max="100" value={draft.billingRules.maxCashierDiscountPct} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, maxCashierDiscountPct: Number(e.target.value) } })} /></Field>
          <Field label="Return Window (Days)"><Input type="number" min="0" value={draft.billingRules.defaultReturnWindowDays} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, defaultReturnWindowDays: Number(e.target.value) } })} /></Field>
          <Field label="Loyalty Earned per 100"><Input type="number" min="0" value={draft.billingRules.loyaltyEarnPer100} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, loyaltyEarnPer100: Number(e.target.value) } })} /></Field>
          <Field label="Loyalty Point Value"><Input type="number" min="0" step="0.1" value={draft.billingRules.loyaltyPointValue} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, loyaltyPointValue: Number(e.target.value) } })} /></Field>
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-5 text-xs pt-2">
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={draft.billingRules.taxInclusiveDefault} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, taxInclusiveDefault: e.target.checked } })} className="accent-primary" /> Tax-Inclusive Default</label>
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={draft.billingRules.allowNegativeStock} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, allowNegativeStock: e.target.checked } })} className="accent-primary" /> Allow Negative Stock</label>
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={draft.billingRules.enableInterStateGst} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, enableInterStateGst: e.target.checked } })} className="accent-primary" /> Enable Inter-State IGST</label>
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={draft.billingRules.requireCounterSession} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, requireCounterSession: e.target.checked } })} className="accent-primary" /> Require Open Counter Session</label>
            <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={Boolean(draft.billingRules.autoEmailInvoice)} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, autoEmailInvoice: e.target.checked } })} className="accent-primary" /> Auto-Email Invoice PDF to Customer</label>
          </div>
          <div className="sm:col-span-2 lg:col-span-3"><Field label="Default Payment Instructions (Bank / UPI / QR note)"><Input value={draft.billingRules.paymentInstructions ?? ''} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, paymentInstructions: e.target.value } })} placeholder="UPI: bilzet@upi | Bank A/C ..." /></Field></div>
          <div className="sm:col-span-2 lg:col-span-3"><Field label="Return Policy"><Input value={draft.billingRules.returnPolicy} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, returnPolicy: e.target.value } })} /></Field></div>
          <div className="sm:col-span-2 lg:col-span-3"><Field label="Invoice Footer"><Input value={draft.billingRules.invoiceFooter} onChange={(e) => setDraft({ ...draft, billingRules: { ...draft.billingRules, invoiceFooter: e.target.value } })} /></Field></div>
        </Card>
      )}

      {/* INVOICE TEMPLATE */}
      {tab === 'invoice' && (
        <Card className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Header Title"><Input value={draft.invoiceTemplate.headerTitle} onChange={(e) => setDraft({ ...draft, invoiceTemplate: { ...draft.invoiceTemplate, headerTitle: e.target.value } })} /></Field>
            <Field label="Default Print Format">
              <Select value={draft.invoiceTemplate.defaultFormat} onChange={(e) => setDraft({ ...draft, invoiceTemplate: { ...draft.invoiceTemplate, defaultFormat: e.target.value as any } })}>
                <option value="THERMAL_80">Thermal 80mm</option>
                <option value="THERMAL_58">Thermal 58mm</option>
                <option value="A4">A4 Tax Invoice</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            {(['showLogo', 'showGstin', 'showHsn', 'showMrp', 'showDiscount', 'showTaxBreakdown', 'showCashier', 'showCustomerDetails', 'showBarcode', 'showLoyaltySummary', 'showReturnPolicy'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 p-2.5 rounded-lg border border-borderc cursor-pointer">
                <input type="checkbox" checked={draft.invoiceTemplate[k]} onChange={(e) => setDraft({ ...draft, invoiceTemplate: { ...draft.invoiceTemplate, [k]: e.target.checked } })} className="accent-primary" />
                <span>{k.replace(/^show/, 'Show ')}</span>
              </label>
            ))}
          </div>
        </Card>
      )}

      {/* FORM FIELD RULES */}
      {tab === 'fields' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Object.entries(draft.fieldRules).map(([entity, fields]) => (
            <Card key={entity} className="p-4 space-y-2">
              <h3 className="text-sm font-bold capitalize border-b border-borderc pb-2">{entity} Form Fields</h3>
              {Object.entries(fields).map(([field, rule]) => (
                <div key={field} className="flex items-center justify-between text-xs py-1">
                  <span className="font-mono">{field}</span>
                  <div className="flex gap-3">
                    <label className="flex items-center gap-1"><input type="checkbox" checked={rule.visible} onChange={(e) => setDraft({ ...draft, fieldRules: { ...draft.fieldRules, [entity]: { ...fields, [field]: { ...rule, visible: e.target.checked } } } })} className="accent-primary" /> Vis</label>
                    <label className="flex items-center gap-1"><input type="checkbox" checked={rule.required} onChange={(e) => setDraft({ ...draft, fieldRules: { ...draft.fieldRules, [entity]: { ...fields, [field]: { ...rule, required: e.target.checked } } } })} className="accent-primary" /> Req</label>
                  </div>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {/* NOTIFICATION TEMPLATES */}
      {tab === 'templates' && (
        <Card className="p-5 space-y-4">
          <p className="text-xs text-ink-muted">Use safe placeholders like <code>{'{{businessName}}'}</code>, <code>{'{{invoiceNumber}}'}</code>, <code>{'{{grandTotal}}'}</code>, <code>{'{{otp}}'}</code>. No code execution is allowed.</p>
          {Object.entries(draft.notificationTemplates).map(([key, val]) => (
            <Field key={key} label={key}>
              <textarea
                rows={2}
                value={val}
                onChange={(e) => setDraft({ ...draft, notificationTemplates: { ...draft.notificationTemplates, [key]: e.target.value } })}
                className="w-full px-3 py-2 text-xs rounded-[var(--app-radius)] border border-borderc bg-surface-elevated"
              />
            </Field>
          ))}
        </Card>
      )}

      {/* ROLES & PERMISSIONS */}
      {tab === 'roles' && (
        <div className="space-y-4">
          {rolesQ.isLoading ? <LoadingSpinner /> : (rolesQ.data?.roles ?? []).map((role) => (
            <Card key={role.id} className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="font-bold text-ink">{role.name} <span className="text-xs font-mono text-ink-muted">({role.key})</span></h3>
                  <p className="text-xs text-ink-muted">{role.description} • {role.userCount} users</p>
                </div>
                <Badge tone="teal">{role.permissions.length} permissions</Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-[11px]">
                {(rolesQ.data?.permissions ?? []).map((p: any) => (
                  <label key={p.key} className="flex items-center gap-1.5 px-2 py-1 rounded bg-surface-muted/60 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={role.permissions.includes(p.key)}
                      disabled={role.key === 'SUPER_ADMIN' && ['admin.roles', 'admin.config', 'admin.all_branches'].includes(p.key)}
                      onChange={() => toggleRolePermission(role, p.key)}
                      className="accent-primary"
                    />
                    <span className="truncate">{p.key}</span>
                  </label>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* BRANCHES & COUNTERS */}
      {tab === 'branches' && (
        <Card className="p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-sm">Branches &amp; Counters</h3>
            <Button size="sm" onClick={() => setBranchModal(true)}><Plus className="w-4 h-4" /> Add Branch</Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(branchesQ.data ?? []).map((b) => (
              <div key={b.id} className="p-3.5 rounded-xl border border-borderc space-y-1.5 text-xs">
                <div className="flex justify-between font-bold text-sm"><span>{b.name} ({b.code})</span><Badge tone={b.isActive ? 'green' : 'slate'}>{b.isActive ? 'Active' : 'Inactive'}</Badge></div>
                <p className="text-ink-muted">{b.address} {b.city} • GSTIN: {b.gstin || '-'}</p>
                <p className="text-ink-muted">Counters: {(b.counters ?? []).map((c: any) => c.code).join(', ') || 'None'} • Staff: {b._count?.users ?? 0}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* EMPLOYEES & LOGIN LOGS */}
      {tab === 'users' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">Employees</h3>
              <Button size="sm" onClick={() => setUserModal(true)}><Plus className="w-4 h-4" /> Add Employee</Button>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-surface-muted/60"><tr><th className="text-left p-2.5">Name</th><th className="text-left p-2.5">Email</th><th className="text-left p-2.5">Role</th><th className="text-left p-2.5">Branch</th><th className="text-center p-2.5">Status</th></tr></thead>
              <tbody className="divide-y divide-borderc/60">
                {(usersQ.data ?? []).map((u) => (
                  <tr key={u.id}><td className="p-2.5 font-semibold">{u.name}</td><td className="p-2.5">{u.email}</td><td className="p-2.5"><Badge tone="teal">{u.role?.name}</Badge></td><td className="p-2.5">{u.branch?.name || 'All Branches'}</td><td className="p-2.5 text-center"><Badge tone={u.isActive ? 'green' : 'red'}>{u.isActive ? 'Active' : 'Disabled'}</Badge></td></tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-4">
            <h3 className="font-bold text-sm mb-2">Recent Login Activity</h3>
            <table className="w-full text-xs">
              <thead className="bg-surface-muted/60"><tr><th className="text-left p-2">Time</th><th className="text-left p-2">Email</th><th className="text-left p-2">Event</th><th className="text-left p-2">IP</th></tr></thead>
              <tbody className="divide-y divide-borderc/60">
                {(loginLogsQ.data ?? []).map((l) => (
                  <tr key={l.id}><td className="p-2 text-ink-muted">{formatDateTime(l.createdAt)}</td><td className="p-2">{l.email}</td><td className="p-2"><Badge tone={l.event === 'LOGIN_SUCCESS' ? 'green' : l.event.includes('FAIL') || l.event.includes('DENIED') ? 'red' : 'slate'}>{l.event}</Badge></td><td className="p-2 text-ink-muted">{l.ipAddress || '-'}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* VERSION HISTORY & AUDIT LOGS */}
      {tab === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4">
            <h3 className="font-bold text-sm mb-3">Configuration Version History</h3>
            <div className="space-y-2">
              {(historyQ.data ?? []).map((v) => (
                <div key={v.id} className="p-3 rounded-xl border border-borderc flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold">v{v.version} {v.isActive && <Badge tone="green">ACTIVE</Badge>}</p>
                    <p className="text-ink-muted">{v.summary} • {formatDateTime(v.createdAt)}</p>
                  </div>
                  {!v.isActive && <Button size="sm" variant="secondary" onClick={() => handleRestoreVersion(v.id)}>{t('admin.restoreVersion')}</Button>}
                </div>
              ))}
            </div>
          </Card>
          <Card className="p-4">
            <h3 className="font-bold text-sm mb-3">System Audit Logs</h3>
            <div className="space-y-1.5 text-xs max-h-96 overflow-y-auto">
              {(auditLogsQ.data?.items ?? []).map((a) => (
                <div key={a.id} className="p-2 rounded bg-surface-muted/60">
                  <span className="font-bold text-primary">{a.action}</span> • {a.entityType} ({a.user?.name || 'System'})<br />
                  <span className="text-ink-muted">{formatDateTime(a.createdAt)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={resetConfirm}
        title="Reset Configuration to Defaults?"
        message="This creates a new active version with factory-default labels, theme, menus, and billing rules. Previous versions stay restorable in Version History."
        danger
        confirmLabel="Reset"
        onConfirm={handleReset}
        onCancel={() => setResetConfirm(false)}
      />

      <Modal open={branchModal} onClose={() => setBranchModal(false)} title="Create Branch" size="sm">
        <div className="space-y-3">
          <Field label="Branch Code" required><Input value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} placeholder="CBE-03" /></Field>
          <Field label="Branch Name" required><Input value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} /></Field>
          <Field label="City"><Input value={newBranch.city} onChange={(e) => setNewBranch({ ...newBranch, city: e.target.value })} /></Field>
          <Field label="GST State Code"><Input value={newBranch.stateCode} onChange={(e) => setNewBranch({ ...newBranch, stateCode: e.target.value })} /></Field>
          <Field label="GSTIN"><Input value={newBranch.gstin} onChange={(e) => setNewBranch({ ...newBranch, gstin: e.target.value })} /></Field>
          <Button variant="primary" onClick={handleCreateBranch} className="w-full">Save Branch</Button>
        </div>
      </Modal>

      <Modal open={userModal} onClose={() => setUserModal(false)} title="Add Employee" size="sm">
        <div className="space-y-3">
          <Field label="Full Name" required><Input value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} /></Field>
          <Field label="Work Email (for OTP Login)" required><Input type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} /></Field>
          <Field label="Role" required>
            <Select value={newUser.roleId} onChange={(e) => setNewUser({ ...newUser, roleId: e.target.value })}>
              <option value="">Select role</option>
              {(rolesQ.data?.roles ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <Field label="Branch">
            <Select value={newUser.branchId} onChange={(e) => setNewUser({ ...newUser, branchId: e.target.value })}>
              <option value="">All Branches (Super Admin)</option>
              {(branchesQ.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Button variant="primary" onClick={handleCreateUser} className="w-full">Create Employee</Button>
        </div>
      </Modal>
    </div>
  );
}
