import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, CheckCircle2, XCircle, RotateCcw } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, formatDateTime } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, LoadingSpinner, EmptyState } from '../components/ui';

export function ReturnsPage() {
  const { user, activeConfig, t, can, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [open, setOpen] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'UPI' | 'CARD' | 'STORE_CREDIT'>('CASH');
  const [returnType, setReturnType] = useState<'RETURN' | 'EXCHANGE'>('RETURN');
  const [lineSelections, setLineSelections] = useState<Record<string, { qty: number; condition: 'GOOD' | 'DAMAGED' | 'EXPIRED' }>>({});

  const returnsQ = useQuery({
    queryKey: ['returns', user?.activeBranchId],
    queryFn: () => api.get<any[]>(`/returns${user?.activeBranchId ? `?branchId=${user.activeBranchId}` : ''}`),
  });

  const invoicesQ = useQuery({
    queryKey: ['invoices-for-return', user?.activeBranchId],
    queryFn: () => api.get<{ items: any[] }>('/pos/invoices?limit=50'),
    enabled: open,
  });

  const invDetailQ = useQuery({
    queryKey: ['invoice-return-detail', selectedInvoiceId],
    queryFn: () => api.get<any>(`/pos/invoices/${selectedInvoiceId}`),
    enabled: !!selectedInvoiceId,
  });

  const submitReturn = async () => {
    const items = Object.entries(lineSelections)
      .filter(([, v]) => v.qty > 0)
      .map(([invoiceItemId, v]) => ({
        invoiceItemId,
        quantity: v.qty,
        condition: v.condition,
        restockEligible: v.condition === 'GOOD',
      }));
    if (!selectedInvoiceId || !items.length || reason.trim().length < 3) {
      toast('Select an invoice, item quantities, and enter a reason.', 'error');
      return;
    }
    try {
      await api.post('/returns', {
        invoiceId: selectedInvoiceId,
        type: returnType,
        reason,
        refundMethod,
        autoApprove: can('returns.approve'),
        items,
      });
      toast('Return processed.', 'success');
      setOpen(false);
      setLineSelections({});
      setReason('');
      setSelectedInvoiceId('');
      queryClient.invalidateQueries({ queryKey: ['returns'] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Return failed.', 'error');
    }
  };

  const handleDecision = async (id: string, action: 'approve' | 'reject') => {
    try {
      await api.post(`/returns/${id}/${action}`);
      toast(`Return ${action}d.`, 'success');
      queryClient.invalidateQueries({ queryKey: ['returns'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    }
  };

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title={t('returns.title')}
        subtitle="Process partial or full returns, credit notes, store credits & automatic stock restoration."
        actions={can('returns.create') && <Button variant="primary" onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> {t('returns.newReturn')}</Button>}
      />

      <Card className="overflow-hidden">
        {returnsQ.isLoading ? <LoadingSpinner /> : !returnsQ.data?.length ? <EmptyState icon={<RotateCcw className="w-6 h-6" />} title="No returns recorded" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3">Return # / CN #</th>
                  <th className="text-left px-4 py-3">Original Invoice</th>
                  <th className="text-left px-4 py-3">Reason</th>
                  <th className="text-left px-4 py-3">Method</th>
                  <th className="text-right px-4 py-3">Refund</th>
                  <th className="text-center px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {returnsQ.data.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{r.returnNumber}</div>
                      {r.creditNoteNumber && <div className="text-[11px] font-mono text-primary">{r.creditNoteNumber}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-medium">{r.invoice?.invoiceNumber}</div>
                      <div className="text-ink-muted">{formatDateTime(r.createdAt)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-muted max-w-xs truncate">{r.reason}</td>
                    <td className="px-4 py-3 text-xs">{r.refundMethod}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{formatCurrency(r.totalRefundAmount, sym)}</td>
                    <td className="px-4 py-3 text-center">
                      <Badge tone={r.status === 'COMPLETED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'amber'}>{r.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {can('returns.approve') && r.status === 'PENDING_APPROVAL' && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => handleDecision(r.id, 'approve')}>
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Approve
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => handleDecision(r.id, 'reject')}>
                            <XCircle className="w-4 h-4 text-rose-500" />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Initiate Return / Exchange" size="lg">
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Original Invoice" required>
              <Select value={selectedInvoiceId} onChange={(e) => { setSelectedInvoiceId(e.target.value); setLineSelections({}); }}>
                <option value="">Select invoice</option>
                {(invoicesQ.data?.items ?? []).filter((i) => i.status !== 'RETURNED').map((inv) => (
                  <option key={inv.id} value={inv.id}>{inv.invoiceNumber} — {formatCurrency(inv.grandTotal, sym)}</option>
                ))}
              </Select>
            </Field>
            <Field label="Type">
              <Select value={returnType} onChange={(e) => setReturnType(e.target.value as any)}>
                <option value="RETURN">Return &amp; Refund</option>
                <option value="EXCHANGE">Product Exchange</option>
              </Select>
            </Field>
            <Field label="Refund Method">
              <Select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as any)}>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="STORE_CREDIT">Store Credit</option>
              </Select>
            </Field>
          </div>

          {invDetailQ.data && (
            <div className="border border-borderc rounded-xl overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 border-b border-borderc">
                  <tr>
                    <th className="text-left p-2.5">Item</th>
                    <th className="text-right p-2.5">Remaining</th>
                    <th className="text-right p-2.5">Return Qty</th>
                    <th className="text-left p-2.5">Condition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {invDetailQ.data.items.map((it: any) => {
                    const rem = Math.max(0, it.quantity - it.returnedQty);
                    const cur = lineSelections[it.id] ?? { qty: 0, condition: 'GOOD' as const };
                    return (
                      <tr key={it.id}>
                        <td className="p-2.5 font-medium">{it.productName}</td>
                        <td className="p-2.5 text-right tabular-nums">{rem} {it.unitCode}</td>
                        <td className="p-2.5 text-right">
                          <input
                            type="number"
                            min={0}
                            max={rem}
                            step="any"
                            value={cur.qty}
                            onChange={(e) => setLineSelections((prev) => ({ ...prev, [it.id]: { ...cur, qty: Math.min(rem, Math.max(0, Number(e.target.value) || 0)) } }))}
                            className="w-20 px-2 py-1 rounded border border-borderc bg-surface-elevated text-right tabular-nums"
                          />
                        </td>
                        <td className="p-2.5">
                          <select
                            value={cur.condition}
                            onChange={(e) => setLineSelections((prev) => ({ ...prev, [it.id]: { ...cur, condition: e.target.value as any } }))}
                            className="px-2 py-1 rounded border border-borderc bg-surface-elevated"
                          >
                            <option value="GOOD">Good (Restock)</option>
                            <option value="DAMAGED">Damaged (No Restock)</option>
                            <option value="EXPIRED">Expired (No Restock)</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <Field label="Return Reason" required>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Defective item, wrong size, customer changed mind..." />
          </Field>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={submitReturn}>Submit Return</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
