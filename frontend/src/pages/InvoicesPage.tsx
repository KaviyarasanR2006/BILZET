import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Printer, Mail, MessageCircle, Eye, Receipt, Ban } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, formatDateTime, useDebouncedValue } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Modal, PageHeader, LoadingSpinner, EmptyState } from '../components/ui';

export function InvoicesPage() {
  const { user, activeConfig, t, can, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [q, setQ] = useState('');
  const dq = useDebouncedValue(q, 250);
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [cancelTarget, setCancelTarget] = useState<{ id: string; invoiceNumber: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['invoices', user?.activeBranchId, dq, status, from, to, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '20',
        ...(dq ? { q: dq } : {}),
        ...(status ? { status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      return api.get<{ items: any[]; total: number; totalPages: number }>(`/pos/invoices?${qs}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['invoice-detail', detailId],
    queryFn: () => api.get<any>(`/pos/invoices/${detailId}`),
    enabled: !!detailId,
  });

  const emailLogsQuery = useQuery({
    queryKey: ['invoice-email-logs', detailId],
    queryFn: () => api.get<any[]>(`/pos/invoices/${detailId}/email-logs`),
    enabled: !!detailId,
  });

  const openPdf = async (id: string, format: 'THERMAL_80' | 'THERMAL_58' | 'A4', countReprint = false) => {
    if (countReprint && can('invoices.reprint')) {
      try {
        await api.post(`/pos/invoices/${id}/reprint`);
        queryClient.invalidateQueries({ queryKey: ['invoice-detail', id] });
      } catch {
        // continue printing
      }
    }
    window.open(api.downloadUrl(`/pos/invoices/${id}/pdf?format=${format}`), '_blank');
  };

  const handleEmail = async (id: string) => {
    const recipient = emailInput.trim() || detailQuery.data?.customer?.email || '';
    if (!recipient) {
      toast('Please enter a recipient email address.', 'error');
      return;
    }
    try {
      const res = await api.post<{ delivered: boolean; mode: string; status?: string; error?: string }>(`/pos/invoices/${id}/share-email`, { email: recipient });
      queryClient.invalidateQueries({ queryKey: ['invoice-detail', id] });
      queryClient.invalidateQueries({ queryKey: ['invoice-email-logs', id] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      toast(
        res.delivered
          ? `Invoice emailed (${res.mode}).`
          : res.error || 'SMTP unconfigured; delivery logged.',
        res.delivered ? 'success' : 'error'
      );
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to send email.', 'error');
    }
  };

  const handleWhatsApp = async (id: string) => {
    try {
      const apiRes = await api.post<{ sent?: boolean; status?: string; error?: string; fallbackShareUrl?: string }>(`/whatsapp/send-invoice/${id}`, {});
      if (apiRes.sent) {
        toast('Invoice sent via WhatsApp Business Cloud API!', 'success');
        return;
      }
      if (apiRes.fallbackShareUrl) {
        toast(apiRes.error || 'WhatsApp API not configured — opening WhatsApp share link.', 'info');
        window.open(apiRes.fallbackShareUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      if (apiRes.error) toast(apiRes.error, 'error');
    } catch {
      try {
        const res = await api.get<{ url: string }>(`/pos/invoices/${id}/whatsapp-link`);
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } catch (err) {
        toast(err instanceof ApiError ? err.message : 'Failed to generate WhatsApp link.', 'error');
      }
    }
  };

  const handleCancelInvoice = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      toast('Please enter a cancellation reason.', 'error');
      return;
    }
    setCancelling(true);
    try {
      await api.post(`/pos/invoices/${cancelTarget.id}/cancel`, { reason: cancelReason.trim() });
      toast(`Invoice ${cancelTarget.invoiceNumber} cancelled & stock restored.`, 'success');
      setCancelTarget(null);
      setCancelReason('');
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['invoice-detail', cancelTarget.id] });
      queryClient.invalidateQueries({ queryKey: ['pos-products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to cancel invoice.', 'error');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader title={t('invoices.title')} subtitle="Search, preview, reprint, download PDF or share invoices." />

      <Card className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search invoice #, customer, phone..." className="pl-9" />
        </div>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="PARTIALLY_RETURNED">Partially Returned</option>
          <option value="RETURNED">Returned</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
      </Card>

      <Card className="overflow-hidden">
        {isLoading ? (
          <LoadingSpinner />
        ) : !data?.items.length ? (
          <EmptyState icon={<Receipt className="w-6 h-6" />} title={t('common.noData')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Invoice #</th>
                  <th className="text-left px-4 py-3 font-semibold">Date &amp; Time</th>
                  <th className="text-left px-4 py-3 font-semibold">Customer</th>
                  <th className="text-left px-4 py-3 font-semibold">Cashier</th>
                  <th className="text-right px-4 py-3 font-semibold">Grand Total</th>
                  <th className="text-center px-4 py-3 font-semibold">Payment</th>
                  <th className="text-center px-4 py-3 font-semibold">Status</th>
                  <th className="text-right px-4 py-3 font-semibold">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {data.items.map((inv) => (
                  <tr key={inv.id} className="hover:bg-surface-muted/40">
                    <td className="px-4 py-3 font-semibold text-ink">{inv.invoiceNumber}</td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{formatDateTime(inv.createdAt)}</td>
                    <td className="px-4 py-3 text-ink">{inv.customer?.name || 'Walk-in'}</td>
                    <td className="px-4 py-3 text-ink-muted text-xs">{inv.cashier?.name}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{formatCurrency(inv.grandTotal, sym)}</td>
                    <td className="px-4 py-3 text-center">
                      <Badge tone={inv.paymentStatus === 'PAID' ? 'green' : 'amber'}>{inv.paymentStatus}</Badge>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <Badge tone={inv.status === 'COMPLETED' ? 'teal' : inv.status === 'RETURNED' || inv.status === 'CANCELLED' ? 'red' : 'amber'}>{inv.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => { setDetailId(inv.id); setEmailInput(inv.customer?.email || ''); }}>
                        <Eye className="w-4 h-4" /> View
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => openPdf(inv.id, 'A4', true)}>
                        <Printer className="w-4 h-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-borderc flex items-center justify-between text-xs text-ink-muted">
            <span>Total: {data.total} invoices</span>
            <div className="flex gap-1.5">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
              <span className="px-2 py-1.5 font-semibold text-ink">Page {page} / {data.totalPages}</span>
              <Button size="sm" variant="secondary" disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>

      <Modal open={!!detailId} onClose={() => setDetailId(null)} title={`Invoice ${detailQuery.data?.invoiceNumber ?? ''}`} size="lg">
        {detailQuery.isLoading || !detailQuery.data ? (
          <LoadingSpinner />
        ) : (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3 rounded-xl bg-surface-muted/60 text-xs">
              <div><span className="text-ink-muted block">Date</span><span className="font-semibold">{formatDateTime(detailQuery.data.createdAt)}</span></div>
              <div><span className="text-ink-muted block">Customer</span><span className="font-semibold">{detailQuery.data.customer?.name || 'Walk-in'}</span></div>
              <div><span className="text-ink-muted block">Cashier</span><span className="font-semibold">{detailQuery.data.cashier?.name}</span></div>
              <div><span className="text-ink-muted block">Reprints</span><span className="font-semibold">{detailQuery.data.reprintCount}</span></div>
              <div>
                <span className="text-ink-muted block">Email Delivery</span>
                <Badge dot tone={detailQuery.data.emailStatus === 'SENT' ? 'green' : detailQuery.data.emailStatus === 'FAILED' ? 'red' : 'slate'}>
                  {detailQuery.data.emailStatus || 'NOT_SENT'}
                </Badge>
              </div>
            </div>

            <div className="overflow-x-auto border border-borderc rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 border-b border-borderc text-ink-muted">
                  <tr>
                    <th className="text-left p-2.5">Item</th>
                    <th className="text-right p-2.5">Qty</th>
                    <th className="text-right p-2.5">Rate</th>
                    <th className="text-right p-2.5">Disc</th>
                    <th className="text-right p-2.5">GST</th>
                    <th className="text-right p-2.5">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {detailQuery.data.items.map((it: any) => (
                    <tr key={it.id}>
                      <td className="p-2.5">
                        <div className="font-semibold text-ink">{it.productName}</div>
                        <div className="text-[10px] text-ink-muted">{it.sku}{it.hsnCode ? ` • HSN ${it.hsnCode}` : ''}</div>
                      </td>
                      <td className="p-2.5 text-right tabular-nums">{it.quantity} {it.unitCode}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatCurrency(it.unitPrice, sym)}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatCurrency(it.discountAmount, sym)}</td>
                      <td className="p-2.5 text-right tabular-nums">{it.gstRate}%</td>
                      <td className="p-2.5 text-right font-bold tabular-nums">{formatCurrency(it.lineTotal, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-ink">Payments</p>
                {detailQuery.data.payments.map((p: any) => (
                  <div key={p.id} className="flex justify-between px-2.5 py-1.5 rounded bg-surface-muted/60">
                    <span>{p.method} {p.referenceNo ? `(${p.referenceNo})` : ''}</span>
                    <span className="font-bold tabular-nums">{formatCurrency(p.amount, sym)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 text-xs tabular-nums">
                <div className="flex justify-between"><span className="text-ink-muted">Subtotal</span><span>{formatCurrency(detailQuery.data.subtotal, sym)}</span></div>
                <div className="flex justify-between"><span className="text-ink-muted">Taxable Value</span><span>{formatCurrency(detailQuery.data.taxableAmount, sym)}</span></div>
                {detailQuery.data.isInterState ? (
                  <div className="flex justify-between"><span className="text-ink-muted">IGST</span><span>{formatCurrency(detailQuery.data.igstAmount, sym)}</span></div>
                ) : (
                  <>
                    <div className="flex justify-between"><span className="text-ink-muted">CGST</span><span>{formatCurrency(detailQuery.data.cgstAmount, sym)}</span></div>
                    <div className="flex justify-between"><span className="text-ink-muted">SGST</span><span>{formatCurrency(detailQuery.data.sgstAmount, sym)}</span></div>
                  </>
                )}
                <div className="flex justify-between text-base font-extrabold text-primary pt-1 border-t border-borderc">
                  <span>Grand Total</span>
                  <span>{formatCurrency(detailQuery.data.grandTotal, sym)}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-borderc">
              <Button size="sm" variant="secondary" onClick={() => openPdf(detailQuery.data.id, 'THERMAL_80', true)}>
                <Printer className="w-4 h-4" /> {t('invoices.thermalReceipt')} (80mm)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => openPdf(detailQuery.data.id, 'THERMAL_58', true)}>
                <Printer className="w-4 h-4" /> 58mm
              </Button>
              <Button size="sm" variant="primary" onClick={() => openPdf(detailQuery.data.id, 'A4', true)}>
                <Printer className="w-4 h-4" /> {t('invoices.a4Invoice')}
              </Button>
              {can('invoices.share') && (
                <>
                  <Input value={emailInput} onChange={(e) => setEmailInput(e.target.value)} placeholder="recipient@email.com" className="w-48 h-8 text-xs" />
                  <Button size="sm" variant="secondary" onClick={() => handleEmail(detailQuery.data.id)}>
                    <Mail className="w-3.5 h-3.5" /> Email
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => handleWhatsApp(detailQuery.data.id)}>
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" /> WhatsApp
                  </Button>
                </>
              )}
              {can('invoices.cancel') && detailQuery.data.status !== 'CANCELLED' && detailQuery.data.status !== 'RETURNED' && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setCancelTarget({ id: detailQuery.data.id, invoiceNumber: detailQuery.data.invoiceNumber });
                    setCancelReason('');
                  }}
                >
                  <Ban className="w-3.5 h-3.5" /> Cancel Invoice
                </Button>
              )}
            </div>

            {detailQuery.data.status === 'CANCELLED' && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                <p className="font-bold">Invoice Cancelled</p>
                <p>{detailQuery.data.cancelReason || 'Stock restored automatically.'}</p>
              </div>
            )}

            {emailLogsQuery.data && emailLogsQuery.data.length > 0 && (
              <div className="p-3 rounded-xl bg-surface-muted/45 border border-borderc/70 text-xs space-y-1.5">
                <p className="font-bold text-ink">Email Delivery History</p>
                {emailLogsQuery.data.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-ink">{log.recipient}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone={String(log.status).startsWith('SENT') ? 'green' : 'red'}>{log.status}</Badge>
                      <span className="text-ink-muted">{formatDateTime(log.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`Cancel Invoice ${cancelTarget?.invoiceNumber ?? ''}`} size="sm">
        <div className="space-y-3">
          <p className="text-xs text-ink-muted">
            Cancelling will keep the financial record for audit compliance, restore all deducted stock back to inventory, and reverse loyalty/credit balances.
          </p>
          <Input
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Reason for cancellation (e.g., wrong billing, customer cancelled)"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>Close</Button>
            <Button variant="danger" loading={cancelling} onClick={handleCancelInvoice}>Confirm Cancellation</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
