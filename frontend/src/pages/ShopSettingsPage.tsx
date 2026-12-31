import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  Upload,
  Trash2,
  Save,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Building2,
  Calculator,
  Handshake,
  Link2,
  CheckCircle2,
  AlertTriangle,
  Stamp,
  PenTool,
  Image as ImageIcon,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatDateTime } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Field, PageHeader, LoadingSpinner } from '../components/ui';

type SettingsTab = 'invoice' | 'whatsapp' | 'upcoming';

interface ShopSettings {
  branchId: string;
  code: string;
  name: string;
  address: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  phone: string;
  email: string;
  gstin: string;
  logoUrl: string;
  signatureUrl: string;
  sealUrl: string;
  invoicePrefix: string;
  invoiceFooter: string;
  invoiceTerms: string;
  invoiceTemplateStyle: 'CLASSIC' | 'MODERN' | 'COMPACT';
  paymentInstructions: string;
  autoEmailInvoice: boolean;
  headerTitle: string;
  isFreeBrandingLocked?: boolean;
  showBilzetBranding?: boolean;
}

export function ShopSettingsPage() {
  const { user, refreshSession, toast, can } = useApp();
  const queryClient = useQueryClient();
  const branchId = user?.activeBranchId || user?.branchId || '';

  const [tab, setTab] = useState<SettingsTab>('invoice');
  const [form, setForm] = useState<ShopSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<string | null>(null);

  const [waDraft, setWaDraft] = useState<any>(null);
  const [savingWa, setSavingWa] = useState(false);

  const settingsQ = useQuery({
    queryKey: ['shop-settings', branchId],
    queryFn: () => api.get<ShopSettings>(`/shop/settings${branchId ? `?branchId=${branchId}` : ''}`),
    enabled: !!branchId,
  });

  const waQ = useQuery({
    queryKey: ['whatsapp-config', branchId],
    queryFn: () => api.get<any>(`/whatsapp/config${branchId ? `?branchId=${branchId}` : ''}`),
    enabled: !!branchId && tab === 'whatsapp',
  });

  const waLogsQ = useQuery({
    queryKey: ['whatsapp-logs', branchId],
    queryFn: () => api.get<any[]>(`/whatsapp/logs${branchId ? `?branchId=${branchId}` : ''}`),
    enabled: !!branchId && tab === 'whatsapp',
  });

  useEffect(() => {
    if (settingsQ.data) setForm(structuredClone(settingsQ.data));
  }, [settingsQ.data]);

  useEffect(() => {
    if (waQ.data) setWaDraft(structuredClone(waQ.data));
  }, [waQ.data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      await api.put('/shop/settings', {
        branchId: form.branchId,
        name: form.name,
        address: form.address,
        city: form.city,
        state: form.state,
        stateCode: form.stateCode,
        pincode: form.pincode,
        phone: form.phone,
        email: form.email,
        gstin: form.gstin,
        invoicePrefix: form.invoicePrefix,
        invoiceFooter: form.invoiceFooter,
        invoiceTerms: form.invoiceTerms,
        invoiceTemplateStyle: form.invoiceTemplateStyle,
        paymentInstructions: form.paymentInstructions,
        autoEmailInvoice: form.autoEmailInvoice,
        showBilzetBranding: form.isFreeBrandingLocked ? true : Boolean(form.showBilzetBranding),
        headerTitle: form.headerTitle,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['shop-settings'] }),
        refreshSession(),
      ]);
      toast('Shop & invoice settings saved!', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAsset = async (asset: 'logo' | 'signature' | 'seal', file: File) => {
    if (!form) return;
    setUploadingAsset(asset);
    try {
      const res = await api.upload<{ asset: string; url: string }>(
        `/shop/upload/${asset}?branchId=${encodeURIComponent(form.branchId)}`,
        file
      );
      const key = asset === 'logo' ? 'logoUrl' : asset === 'signature' ? 'signatureUrl' : 'sealUrl';
      setForm((prev) => (prev ? { ...prev, [key]: res.url } : prev));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['shop-settings'] }),
        refreshSession(),
      ]);
      toast(`${asset.charAt(0).toUpperCase() + asset.slice(1)} uploaded successfully!`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleRemoveAsset = async (asset: 'logo' | 'signature' | 'seal') => {
    if (!form) return;
    try {
      await api.delete(`/shop/upload/${asset}?branchId=${encodeURIComponent(form.branchId)}`);
      const key = asset === 'logo' ? 'logoUrl' : asset === 'signature' ? 'signatureUrl' : 'sealUrl';
      setForm((prev) => (prev ? { ...prev, [key]: '' } : prev));
      queryClient.invalidateQueries({ queryKey: ['shop-settings'] });
      toast(`${asset.charAt(0).toUpperCase() + asset.slice(1)} removed.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Remove failed.', 'error');
    }
  };

  const saveWhatsApp = async () => {
    if (!waDraft) return;
    setSavingWa(true);
    try {
      await api.put('/whatsapp/config', {
        branchId,
        isEnabled: Boolean(waDraft.isEnabled),
        autoSendInvoice: Boolean(waDraft.autoSendInvoice),
        businessPhoneNumberId: waDraft.businessPhoneNumberId || '',
        invoiceTemplateName: waDraft.invoiceTemplateName || 'invoice_pdf_share',
        invoiceMessageTemplate: waDraft.invoiceMessageTemplate || '',
        countryCode: waDraft.countryCode || '91',
      });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-config'] });
      toast('WhatsApp settings saved.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to save WhatsApp settings.', 'error');
    } finally {
      setSavingWa(false);
    }
  };

  const retryWa = async (id: string) => {
    try {
      const res = await api.post<{ delivered: boolean; status: string; error?: string }>(`/whatsapp/logs/${id}/retry`, { branchId });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-logs'] });
      toast(res.delivered ? 'WhatsApp message sent!' : res.error || `Status: ${res.status}`, res.delivered ? 'success' : 'error');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Retry failed.', 'error');
    }
  };

  if (!can('shop.settings')) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center">
        <p className="font-bold text-ink">Access Denied</p>
        <p className="text-sm text-ink-muted mt-1">Only Shop Admin or Super Admin can manage shop &amp; invoice settings.</p>
      </Card>
    );
  }

  if (settingsQ.isLoading || !form) return <LoadingSpinner label="Loading shop & invoice settings..." />;

  const accentBarClass =
    form.invoiceTemplateStyle === 'MODERN'
      ? 'bg-slate-800'
      : form.invoiceTemplateStyle === 'COMPACT'
        ? 'bg-sky-700'
        : 'bg-teal-700';

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto animate-page">
      <PageHeader
        title="Shop & Invoice Settings"
        subtitle={`Customize branding, invoice PDF layout, logo, signature, seal & WhatsApp automation for ${form.name} (${form.code}).`}
      />

      <Card className="p-2 flex flex-wrap gap-1.5">
        {[
          { id: 'invoice', label: 'Invoice Customization', icon: FileText },
          { id: 'whatsapp', label: 'WhatsApp Integration', icon: MessageCircle },
          { id: 'upcoming', label: 'Coming Soon', icon: Sparkles },
        ].map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id as SettingsTab)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition',
              tab === tb.id ? 'btn-primary-grad text-white shadow-sm' : 'text-ink-muted hover:bg-surface-muted'
            )}
          >
            <tb.icon className="w-3.5 h-3.5" /> {tb.label}
          </button>
        ))}
      </Card>

      {/* TAB 1: INVOICE CUSTOMIZATION + LIVE PREVIEW */}
      {tab === 'invoice' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSave} className="xl:col-span-7 space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-borderc pb-2.5">
                <Building2 className="w-4 h-4 text-primary" />
                <h2 className="text-sm font-bold text-ink">Shop Profile &amp; Contact Details</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Field label="Shop / Business Name" required>
                  <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </Field>
                <Field label="GSTIN">
                  <Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} placeholder="33AABCU9603R1ZM" />
                </Field>
                <Field label="Phone Number">
                  <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </Field>
                <Field label="Email Address">
                  <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Shop Address">
                    <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  </Field>
                </div>
                <Field label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
                <Field label="State"><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></Field>
                <Field label="State Code"><Input value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value })} maxLength={4} /></Field>
                <Field label="Pincode"><Input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></Field>
              </div>
            </Card>

            {/* Logo, Authorized Signature & Seal Uploads (aspect-ratio preserved via object-contain!) */}
            <Card className="p-5 space-y-4">
              <h2 className="text-sm font-bold text-ink border-b border-borderc pb-2.5">Brand Assets (Auto-fit, Never Cropped)</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {([
                  { key: 'logo', label: 'Shop Logo', url: form.logoUrl, icon: ImageIcon, locked: Boolean(form.isFreeBrandingLocked) },
                  { key: 'signature', label: 'Authorized Signature', url: form.signatureUrl, icon: PenTool, locked: false },
                  { key: 'seal', label: 'Authorized Seal', url: form.sealUrl, icon: Stamp, locked: false },
                ] as const).map((item) => (
                  <div key={item.key} className="p-3 rounded-xl border border-borderc bg-surface-muted/40 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-1 text-xs font-bold text-ink">
                      <span className="flex items-center gap-1.5"><item.icon className="w-3.5 h-3.5 text-primary" /> {item.label}</span>
                      {item.locked && <Badge tone="amber">Free Locked</Badge>}
                    </div>
                    <div className="h-24 w-full rounded-lg bg-white border border-borderc flex items-center justify-center p-2 overflow-hidden">
                      {item.url ? (
                        <img src={item.url} alt={item.label} className="max-h-full max-w-full object-contain" />
                      ) : (
                        <span className="text-[11px] text-slate-400">No {item.key} uploaded</span>
                      )}
                    </div>
                    {item.locked ? (
                      <p className="text-[10.5px] leading-snug text-amber-700 dark:text-amber-300 font-medium">
                        Official BILZET branding is mandatory on Free plan invoices. Upgrade to Silver/Gold or activate your 30-day trial to upload your own logo.
                      </p>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <label className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-primary text-white text-xs font-semibold cursor-pointer hover:opacity-90">
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingAsset === item.key ? 'Uploading...' : item.url ? 'Replace' : 'Upload'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleUploadAsset(item.key, f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {item.url && (
                          <Button type="button" size="sm" variant="ghost" title={`Remove ${item.label}`} onClick={() => handleRemoveAsset(item.key)}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {!form.isFreeBrandingLocked && (
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(form.showBilzetBranding)}
                    onChange={(e) => setForm({ ...form, showBilzetBranding: e.target.checked })}
                    className="accent-primary"
                  />
                  <span>Include optional BILZET watermark on invoices</span>
                </label>
              )}
            </Card>

            <Card className="p-5 space-y-4">
              <h2 className="text-sm font-bold text-ink border-b border-borderc pb-2.5">Invoice Template &amp; Text</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <Field label="Invoice Prefix" required>
                  <Input required value={form.invoicePrefix} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase() })} maxLength={10} />
                </Field>
                <Field label="Invoice Header Title">
                  <Input value={form.headerTitle} onChange={(e) => setForm({ ...form, headerTitle: e.target.value })} />
                </Field>
                <Field label="Template Style">
                  <Select value={form.invoiceTemplateStyle} onChange={(e) => setForm({ ...form, invoiceTemplateStyle: e.target.value as any })}>
                    <option value="CLASSIC">Classic Teal GST</option>
                    <option value="MODERN">Modern Slate Corporate</option>
                    <option value="COMPACT">Compact Sky Retail</option>
                  </Select>
                </Field>
              </div>
              <Field label="Payment Instructions (UPI / Bank)">
                <Input value={form.paymentInstructions} onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })} placeholder="UPI: shop@upi | Bank A/C..." />
              </Field>
              <Field label="Terms & Conditions">
                <textarea rows={3} value={form.invoiceTerms} onChange={(e) => setForm({ ...form, invoiceTerms: e.target.value })} className="w-full px-3 py-2 text-xs rounded-[var(--app-radius)] border border-borderc bg-surface-elevated" />
              </Field>
              <Field label="Invoice Footer Message">
                <Input value={form.invoiceFooter} onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })} />
              </Field>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input type="checkbox" checked={form.autoEmailInvoice} onChange={(e) => setForm({ ...form, autoEmailInvoice: e.target.checked })} className="accent-primary" />
                <span>Automatically email invoice PDF to customers with a registered email address</span>
              </label>
              <div className="pt-2 flex justify-end">
                <Button type="submit" variant="primary" loading={saving}>
                  <Save className="w-4 h-4" /> Save Invoice Settings
                </Button>
              </div>
            </Card>
          </form>

          {/* LIVE INVOICE PREVIEW */}
          <Card className="xl:col-span-5 p-4 space-y-3 xl:sticky xl:top-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">Live A4 Invoice Preview</h3>
              <Badge tone="teal">{form.invoiceTemplateStyle}</Badge>
            </div>
            <div className="bg-white text-slate-900 rounded-xl border border-slate-200 p-5 shadow-inner space-y-3 text-[11px]">
              <div className="flex items-center justify-between gap-3">
                <div className="h-12 w-28 flex items-center justify-start">
                  <span className="text-[10px] text-slate-400 border border-dashed border-slate-300 px-2 py-1 rounded">Customer Logo</span>
                </div>
                <div className="h-12 w-28 flex items-center justify-end">
                  {form.logoUrl ? (
                    <img src={form.logoUrl} alt="Shop logo preview" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="font-extrabold text-sm text-teal-700">{form.name}</span>
                  )}
                </div>
              </div>
              <div className={cn('text-white text-center font-bold py-1.5 rounded text-xs tracking-wide', accentBarClass)}>
                {form.headerTitle || 'TAX INVOICE'}
              </div>
              <div className="flex justify-between text-[10px] text-slate-600">
                <span><strong>No:</strong> {form.invoicePrefix || 'INV'}-{form.code}-2627-00001</span>
                <span><strong>Date:</strong> {new Date().toLocaleDateString('en-IN')}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-200 text-[10px]">
                <div>
                  <p className="font-bold text-slate-500 uppercase">Customer</p>
                  <p className="font-semibold text-slate-800">Customer Name</p>
                  <p className="text-slate-500">Address / GSTIN</p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-slate-500 uppercase">Business</p>
                  <p className="font-bold text-slate-900">{form.name}</p>
                  {form.address && <p className="text-slate-600">{form.address}</p>}
                  <p className="text-slate-600">{[form.city, form.state, form.pincode].filter(Boolean).join(', ')}</p>
                  {form.phone && <p className="text-slate-600">Ph: {form.phone}</p>}
                  {form.email && <p className="text-slate-600">{form.email}</p>}
                  {form.gstin && <p className="font-semibold text-slate-800">GSTIN: {form.gstin}</p>}
                </div>
              </div>
              <div className="border-y border-slate-200 py-1.5 grid grid-cols-12 font-bold text-[10px] bg-slate-50 px-1.5">
                <span className="col-span-5">Item</span>
                <span className="col-span-2 text-right">Qty</span>
                <span className="col-span-2 text-right">GST</span>
                <span className="col-span-3 text-right">Amount</span>
              </div>
              <p className="text-[10px] text-center text-slate-400 italic py-2">Live invoice items &amp; GST breakdown appear on generated PDF</p>
              {form.paymentInstructions && (
                <div className="text-[9.5px] text-slate-600 border-t border-slate-100 pt-1.5">
                  <strong>Payment Instructions:</strong> {form.paymentInstructions}
                </div>
              )}
              {form.invoiceTerms && (
                <div className="text-[9.5px] text-slate-500">
                  <strong>Terms:</strong> {form.invoiceTerms}
                </div>
              )}
              <div className="flex justify-end items-end gap-4 pt-3">
                {form.sealUrl && (
                  <div className="h-12 w-14 flex items-center justify-center">
                    <img src={form.sealUrl} alt="Seal preview" className="max-h-full max-w-full object-contain" />
                  </div>
                )}
                <div className="text-center min-w-[110px]">
                  <p className="text-[9px] font-bold text-slate-500">For {form.name}</p>
                  <div className="h-10 flex items-center justify-center">
                    {form.signatureUrl && (
                      <img src={form.signatureUrl} alt="Signature preview" className="max-h-full max-w-full object-contain" />
                    )}
                  </div>
                  <div className="border-t border-slate-400 pt-0.5 text-[9px] text-slate-600">Authorized Signatory</div>
                </div>
              </div>
              {form.invoiceFooter && (
                <p className="text-center font-bold text-[10px] text-teal-700 pt-2 border-t border-slate-100">{form.invoiceFooter}</p>
              )}
              {(form.isFreeBrandingLocked || form.showBilzetBranding) && (
                <p className="text-center text-[9px] font-bold text-slate-400 pt-1">
                  Powered by BILZET — Smart Retail POS &amp; GST Billing
                </p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: WHATSAPP BUSINESS INTEGRATION */}
      {tab === 'whatsapp' && (
        waQ.isLoading || !waDraft ? <LoadingSpinner /> : (
          <div className="space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderc pb-3">
                <div>
                  <h2 className="text-sm font-bold text-ink">WhatsApp Business Cloud API Integration</h2>
                  <p className="text-xs text-ink-muted">Shop-wise config, templates, auto-send toggle &amp; failed-message retry. API tokens remain strictly in backend <code>.env</code>.</p>
                </div>
                <Badge tone={waDraft.credentialsConfigured ? 'green' : 'amber'} dot>
                  {waDraft.credentialsConfigured ? 'API Credentials Configured' : 'Disabled — Credentials Required in backend/.env'}
                </Badge>
              </div>
              {!waDraft.credentialsConfigured && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Actual WhatsApp Business API sending is safely disabled until <code>WHATSAPP_ENABLED=true</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, and <code>WHATSAPP_ACCESS_TOKEN</code> are set in <code>backend/.env</code>. Manual <code>wa.me</code> sharing links continue to work anytime.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <Field label="Business Phone Number ID">
                  <Input value={waDraft.businessPhoneNumberId || ''} onChange={(e) => setWaDraft({ ...waDraft, businessPhoneNumberId: e.target.value })} placeholder="From Meta Developer Portal" />
                </Field>
                <Field label="Template Name">
                  <Input value={waDraft.invoiceTemplateName || ''} onChange={(e) => setWaDraft({ ...waDraft, invoiceTemplateName: e.target.value })} />
                </Field>
                <Field label="Default Country Code">
                  <Input value={waDraft.countryCode || '91'} onChange={(e) => setWaDraft({ ...waDraft, countryCode: e.target.value })} />
                </Field>
              </div>
              <Field label="Invoice Message Template (placeholders: {{businessName}}, {{customerName}}, {{invoiceNumber}}, {{date}}, {{grandTotal}}, {{paymentStatus}})">
                <textarea rows={3} value={waDraft.invoiceMessageTemplate || ''} onChange={(e) => setWaDraft({ ...waDraft, invoiceMessageTemplate: e.target.value })} className="w-full px-3 py-2 text-xs rounded-[var(--app-radius)] border border-borderc bg-surface-elevated" />
              </Field>
              <div className="flex flex-wrap gap-6 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={Boolean(waDraft.isEnabled)} onChange={(e) => setWaDraft({ ...waDraft, isEnabled: e.target.checked })} className="accent-primary" />
                  <span>Enable WhatsApp integration for this shop</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={Boolean(waDraft.autoSendInvoice)} onChange={(e) => setWaDraft({ ...waDraft, autoSendInvoice: e.target.checked })} className="accent-primary" />
                  <span>Auto-share invoice message after sale (when customer has phone)</span>
                </label>
              </div>
              <div className="flex justify-end">
                <Button variant="primary" loading={savingWa} onClick={saveWhatsApp}><Save className="w-4 h-4" /> Save WhatsApp Settings</Button>
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div className="p-4 border-b border-borderc flex items-center justify-between">
                <h3 className="text-sm font-bold">Delivery Logs &amp; Retry</h3>
                <Button size="sm" variant="secondary" onClick={() => waLogsQ.refetch()}><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>
              </div>
              {!(waLogsQ.data?.length) ? (
                <p className="p-8 text-center text-xs text-ink-muted">No WhatsApp messages logged yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                      <tr><th className="text-left p-3">Time</th><th className="text-left p-3">Recipient</th><th className="text-left p-3">Status</th><th className="text-left p-3">Details</th><th className="text-right p-3">Action</th></tr>
                    </thead>
                    <tbody className="divide-y divide-borderc/60">
                      {waLogsQ.data.map((log: any) => (
                        <tr key={log.id}>
                          <td className="p-3 text-ink-muted whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                          <td className="p-3 font-mono">{log.recipientPhone}</td>
                          <td className="p-3">
                            <Badge tone={log.status === 'SENT' ? 'green' : log.status === 'FAILED' ? 'red' : 'amber'}>{log.status}</Badge>
                          </td>
                          <td className="p-3 max-w-xs truncate text-ink-muted">{log.errorMessage || log.messageBody}</td>
                          <td className="p-3 text-right">
                            {log.status !== 'SENT' && (
                              <Button size="sm" variant="secondary" onClick={() => retryWa(log.id)}>Retry ({log.attempts})</Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )
      )}

      {/* TAB 3: UPCOMING FEATURES (COMING SOON — NOT ACTIVE, NOT IN NEW BILL) */}
      {tab === 'upcoming' && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-bold text-ink">Upcoming Features — Coming Soon</h2>
          </div>
          <p className="text-xs text-ink-muted">These modules are planned for future releases. They are currently inactive and not shown in the POS billing screen.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { icon: Calculator, title: 'Chartered Accountant (CA) Integration', desc: 'Secure read-only accountant portal for direct GSTR-1 / GSTR-3B filing review and audit exports.' },
              { icon: Handshake, title: 'Dealer Management', desc: 'Manage wholesale dealer tiers, credit limits, commission tracking, and regional distribution pricing.' },
              { icon: Link2, title: 'Dealer Connectivity', desc: 'Direct B2B purchase order sync, stock availability sharing, and automated dealer invoice exchange.' },
            ].map((item) => (
              <div key={item.title} className="p-4 rounded-xl border border-dashed border-borderc bg-surface-muted/35 space-y-2 opacity-85">
                <div className="flex items-center justify-between gap-2">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                    <item.icon className="w-4 h-4" />
                  </div>
                  <Badge tone="amber">Coming Soon</Badge>
                </div>
                <p className="text-sm font-bold text-ink">{item.title}</p>
                <p className="text-xs text-ink-muted leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink-muted pt-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
            <span>Need early access to one of these modules? Contact your BILZET administrator.</span>
          </div>
        </Card>
      )}
    </div>
  );
}
