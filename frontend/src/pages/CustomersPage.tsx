import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, History, Users, Image as ImageIcon, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, formatDateTime, useDebouncedValue } from '../lib/utils';
import type { CustomerItem } from '../types';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, LoadingSpinner, EmptyState } from '../components/ui';

export function CustomersPage() {
  const { activeConfig, can, fieldRule, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [q, setQ] = useState('');
  const dq = useDebouncedValue(q, 200);
  const [modalOpen, setModalOpen] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', gstin: '', address: '', stateCode: '33', groupId: '', whatsappOptIn: true });

  const customersQ = useQuery({
    queryKey: ['customers', dq],
    queryFn: () => api.get<{ items: CustomerItem[] }>(`/parties/customers?q=${encodeURIComponent(dq)}&limit=100`),
  });
  const groupsQ = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<any[]>('/parties/customer-groups') });
  const historyQ = useQuery({
    queryKey: ['customer-history', historyId],
    queryFn: () => api.get<any>(`/parties/customers/${historyId}/history`),
    enabled: !!historyId,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/parties/customers', form);
      toast('Customer saved.', 'success');
      setModalOpen(false);
      setForm({ name: '', phone: '', email: '', gstin: '', address: '', stateCode: '33', groupId: '', whatsappOptIn: true });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to save customer.', 'error');
    }
  };

  const handleUploadCustomerLogo = async (customerId: string, file: File) => {
    try {
      await api.upload(`/parties/customers/${customerId}/logo`, file);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast('Customer logo updated!', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Logo upload failed.', 'error');
    }
  };

  const handleRemoveCustomerLogo = async (customerId: string) => {
    try {
      await api.delete(`/parties/customers/${customerId}/logo`);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast('Customer logo removed.', 'info');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not remove logo.', 'error');
    }
  };

  const fr = (field: string) => fieldRule('customer', field);

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title="Customers & Loyalty"
        subtitle="Manage profiles, GSTIN, groups, loyalty points, store credit & purchase history."
        actions={can('customers.manage') && <Button variant="primary" onClick={() => setModalOpen(true)}><Plus className="w-4 h-4" /> Add Customer</Button>}
      />

      <Card className="p-3">
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, email..." className="pl-9" />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {customersQ.isLoading ? <LoadingSpinner /> : !customersQ.data?.items.length ? <EmptyState icon={<Users className="w-6 h-6" />} title="No customers found" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3">Customer</th>
                  <th className="text-left px-4 py-3">Group</th>
                  <th className="text-left px-4 py-3">Contact</th>
                  <th className="text-right px-4 py-3">Loyalty</th>
                  <th className="text-right px-4 py-3">Store Credit</th>
                  <th className="text-right px-4 py-3">Due</th>
                  <th className="text-right px-4 py-3">History</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {customersQ.data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-muted/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {c.logoUrl ? (
                          <img src={c.logoUrl} alt={c.name} className="w-10 h-10 rounded-lg object-contain bg-white border border-borderc p-0.5 shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-surface-muted text-ink-muted flex items-center justify-center font-bold text-xs shrink-0">
                            {c.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-ink truncate">{c.name}</div>
                          <div className="text-[11px] text-ink-muted">{c.code} {c.gstin ? `• GSTIN ${c.gstin}` : ''}</div>
                          {can('customers.manage') && (
                            <div className="flex items-center gap-2 mt-1">
                              <label className="text-[10px] font-bold text-primary hover:underline cursor-pointer inline-flex items-center gap-1">
                                <ImageIcon className="w-3 h-3" /> {c.logoUrl ? 'Replace Logo' : 'Upload Logo'}
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  className="hidden"
                                  onChange={(e) => e.target.files?.[0] && handleUploadCustomerLogo(c.id, e.target.files[0])}
                                />
                              </label>
                              {c.logoUrl && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCustomerLogo(c.id)}
                                  className="text-[10px] text-rose-500 hover:underline inline-flex items-center gap-0.5"
                                >
                                  <Trash2 className="w-2.5 h-2.5" /> Remove
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3"><Badge tone="teal">{c.group?.name || 'Standard'}</Badge></td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{c.phone || '-'}<br />{c.email || ''}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-amber-600">{c.loyaltyPoints} pts</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-600">{formatCurrency(c.storeCredit, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-rose-600">{formatCurrency(c.outstandingBalance, sym)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setHistoryId(c.id)}><History className="w-4 h-4" /> View</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Customer" size="md">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Name" required><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          {fr('phone').visible && <Field label="Phone" required={fr('phone').required}><Input required={fr('phone').required} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>}
          {fr('email').visible && <Field label="Email" required={fr('email').required}><Input type="email" required={fr('email').required} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>}
          {fr('gstin').visible && <Field label="GSTIN" required={fr('gstin').required}><Input required={fr('gstin').required} value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></Field>}
          <Field label="Group">
            <Select value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
              <option value="">None</option>
              {(groupsQ.data ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
          </Field>
          <Field label="State Code"><Input value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value })} /></Field>
          {fr('address').visible && <div className="sm:col-span-2"><Field label="Address" required={fr('address').required}><Input required={fr('address').required} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field></div>}
          <label className="sm:col-span-2 flex items-center gap-2 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={form.whatsappOptIn}
              onChange={(e) => setForm({ ...form, whatsappOptIn: e.target.checked })}
              className="accent-primary w-4 h-4"
            />
            Customer opted in to receive invoices on WhatsApp
          </label>
          <div className="sm:col-span-2 flex justify-end pt-2"><Button type="submit" variant="primary">Save Customer</Button></div>
        </form>
      </Modal>

      <Modal open={!!historyId} onClose={() => setHistoryId(null)} title={`Purchase History — ${historyQ.data?.name ?? ''}`} size="md">
        {historyQ.isLoading ? <LoadingSpinner /> : (
          <div className="space-y-2 text-xs">
            {(historyQ.data?.invoices ?? []).map((inv: any) => (
              <div key={inv.id} className="p-2.5 rounded-lg border border-borderc flex items-center justify-between">
                <div>
                  <p className="font-bold text-ink">{inv.invoiceNumber}</p>
                  <p className="text-ink-muted">{formatDateTime(inv.createdAt)}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold tabular-nums">{formatCurrency(Number(inv.grandTotal), sym)}</p>
                  <Badge tone="green">+{inv.loyaltyEarned} pts</Badge>
                </div>
              </div>
            ))}
            {!historyQ.data?.invoices?.length && <p className="text-ink-muted text-center py-4">No purchases yet.</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
