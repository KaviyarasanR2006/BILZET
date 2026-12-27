import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, IndianRupee, Truck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, LoadingSpinner, EmptyState } from '../components/ui';

export function SuppliersPage() {
  const { user, activeConfig, can, fieldRule, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [modalOpen, setModalOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<any>(null);
  const [payAmt, setPayAmt] = useState('');
  const [payMethod, setPayMethod] = useState('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [form, setForm] = useState({ name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '', paymentTermsDays: '30' });

  const suppliersQ = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get<any[]>('/parties/suppliers') });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/parties/suppliers', { ...form, paymentTermsDays: Number(form.paymentTermsDays) });
      toast('Supplier added.', 'success');
      setModalOpen(false);
      setForm({ name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '', paymentTermsDays: '30' });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to save supplier.', 'error');
    }
  };

  const handlePayment = async () => {
    try {
      await api.post(`/parties/suppliers/${payTarget.id}/payments`, {
        branchId: user?.activeBranchId || user?.branchId,
        amount: Number(payAmt),
        method: payMethod,
        reference: payRef,
      });
      toast('Supplier payment recorded.', 'success');
      setPayTarget(null);
      setPayAmt('');
      setPayRef('');
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Payment failed.', 'error');
    }
  };

  const fr = (f: string) => fieldRule('supplier', f);

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title="Suppliers & Payables"
        subtitle="Track vendor profiles, GST details, purchase history & outstanding payments."
        actions={can('suppliers.manage') && <Button variant="primary" onClick={() => setModalOpen(true)}><Plus className="w-4 h-4" /> Add Supplier</Button>}
      />

      <Card className="overflow-hidden">
        {suppliersQ.isLoading ? <LoadingSpinner /> : !suppliersQ.data?.length ? <EmptyState icon={<Truck className="w-6 h-6" />} title="No suppliers found" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3">Supplier</th>
                  <th className="text-left px-4 py-3">Contact</th>
                  <th className="text-left px-4 py-3">GSTIN</th>
                  <th className="text-center px-4 py-3">PO / GRN</th>
                  <th className="text-right px-4 py-3">Outstanding</th>
                  <th className="text-right px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {suppliersQ.data.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-muted/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{s.name}</div>
                      <div className="text-[11px] text-ink-muted">{s.code} • Terms: {s.paymentTermsDays}d</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{s.contactPerson || '-'}<br />{s.phone}</td>
                    <td className="px-4 py-3 font-mono text-xs">{s.gstin || '-'}</td>
                    <td className="px-4 py-3 text-center"><Badge tone="slate">{s._count?.purchaseOrders ?? 0} / {s._count?.goodsReceipts ?? 0}</Badge></td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-rose-600">{formatCurrency(s.outstandingBalance, sym)}</td>
                    <td className="px-4 py-3 text-right">
                      {can('suppliers.manage') && s.outstandingBalance > 0 && (
                        <Button size="sm" variant="secondary" onClick={() => { setPayTarget(s); setPayAmt(String(s.outstandingBalance)); }}>
                          <IndianRupee className="w-3.5 h-3.5" /> Pay
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Supplier" size="md">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier Name" required><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          {fr('contactPerson').visible && <Field label="Contact Person"><Input value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} /></Field>}
          {fr('phone').visible && <Field label="Phone" required={fr('phone').required}><Input required={fr('phone').required} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>}
          {fr('email').visible && <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>}
          {fr('gstin').visible && <Field label="GSTIN"><Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></Field>}
          <Field label="Payment Terms (Days)"><Input type="number" min="0" value={form.paymentTermsDays} onChange={(e) => setForm({ ...form, paymentTermsDays: e.target.value })} /></Field>
          {fr('address').visible && <div className="sm:col-span-2"><Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field></div>}
          <div className="sm:col-span-2 flex justify-end pt-2"><Button type="submit" variant="primary">Save Supplier</Button></div>
        </form>
      </Modal>

      <Modal open={!!payTarget} onClose={() => setPayTarget(null)} title={`Record Payment — ${payTarget?.name ?? ''}`} size="sm">
        <div className="space-y-3">
          <Field label={`Amount (${sym})`} required><Input type="number" min="0.01" step="0.01" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} /></Field>
          <Field label="Method">
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="UPI">UPI</option>
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
            </Select>
          </Field>
          <Field label="Reference #"><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} /></Field>
          <Button variant="primary" onClick={handlePayment} className="w-full">Record Payment</Button>
        </div>
      </Modal>
    </div>
  );
}
