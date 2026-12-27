import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ClipboardList, PackageCheck, Wallet } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency, formatDate } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, LoadingSpinner } from '../components/ui';

export function PurchasesPage() {
  const { user, activeConfig, can, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';
  const branchId = user?.activeBranchId || user?.branchId || '';

  const [tab, setTab] = useState<'grn' | 'po' | 'expenses'>('grn');
  const [grnOpen, setGrnOpen] = useState(false);
  const [expOpen, setExpOpen] = useState(false);

  const [supplierId, setSupplierId] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('10');
  const [unitCost, setUnitCost] = useState('0');
  const [gstRate, setGstRate] = useState('5');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [amountPaid, setAmountPaid] = useState('0');

  const [expCat, setExpCat] = useState('Utilities');
  const [expDesc, setExpDesc] = useState('');
  const [expAmt, setExpAmt] = useState('');

  const suppliersQ = useQuery({ queryKey: ['suppliers'], queryFn: () => api.get<any[]>('/parties/suppliers') });
  const productsQ = useQuery({ queryKey: ['mini-products'], queryFn: () => api.get<{ items: any[] }>('/products?limit=100') });
  const grnQ = useQuery({ queryKey: ['grns', branchId], queryFn: () => api.get<any[]>(`/parties/goods-receipts?branchId=${branchId}`), enabled: !!branchId });
  const poQ = useQuery({ queryKey: ['pos', branchId], queryFn: () => api.get<any[]>(`/parties/purchase-orders?branchId=${branchId}`), enabled: !!branchId });
  const expQ = useQuery({ queryKey: ['expenses', branchId], queryFn: () => api.get<any[]>(`/parties/expenses?branchId=${branchId}`), enabled: !!branchId && can('expenses.manage') });

  const handleReceiveStock = async () => {
    try {
      await api.post('/parties/goods-receipts', {
        branchId,
        supplierId,
        invoiceRef,
        amountPaid: Number(amountPaid) || 0,
        items: [{
          productId,
          qtyReceived: Number(qty),
          unitCost: Number(unitCost),
          gstRate: Number(gstRate),
          batchNumber: batchNumber || null,
          expiryDate: expiryDate || null,
        }],
      });
      toast('Stock received (GRN) and inventory updated.', 'success');
      setGrnOpen(false);
      queryClient.invalidateQueries({ queryKey: ['grns'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to receive stock.', 'error');
    }
  };

  const handleAddExpense = async () => {
    try {
      await api.post('/parties/expenses', { branchId, category: expCat, description: expDesc, amount: Number(expAmt) });
      toast('Expense recorded.', 'success');
      setExpOpen(false);
      setExpDesc('');
      setExpAmt('');
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to add expense.', 'error');
    }
  };

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title="Purchases, GRN & Expenses"
        subtitle="Receive supplier stock into branch inventory with batch/expiry tracking & log store expenses."
        actions={
          <>
            {can('expenses.manage') && (
              <Button variant="secondary" size="sm" onClick={() => setExpOpen(true)}>
                <Wallet className="w-4 h-4" /> Log Expense
              </Button>
            )}
            {can('purchases.create') && (
              <Button variant="primary" size="md" onClick={() => setGrnOpen(true)}>
                <Plus className="w-4 h-4" /> Receive Stock (GRN)
              </Button>
            )}
          </>
        }
      />

      <div className="flex gap-1.5 border-b border-borderc pb-2">
        {[
          { id: 'grn', label: 'Goods Received (GRN)', icon: PackageCheck },
          { id: 'po', label: 'Purchase Orders', icon: ClipboardList },
          ...(can('expenses.manage') ? [{ id: 'expenses', label: 'Expenses', icon: Wallet }] : []),
        ].map((tb) => (
          <button key={tb.id} onClick={() => setTab(tb.id as any)} className={cn('inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold', tab === tb.id ? 'bg-primary text-primary-foreground' : 'text-ink-muted hover:bg-surface-muted')}>
            <tb.icon className="w-3.5 h-3.5" /> {tb.label}
          </button>
        ))}
      </div>

      {tab === 'grn' && (
        <Card className="overflow-hidden">
          {grnQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">GRN #</th>
                    <th className="text-left px-4 py-3">Supplier</th>
                    <th className="text-left px-4 py-3">Invoice Ref</th>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-right px-4 py-3">Total</th>
                    <th className="text-center px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(grnQ.data ?? []).map((g) => (
                    <tr key={g.id}>
                      <td className="px-4 py-2.5 font-semibold">{g.grnNumber}</td>
                      <td className="px-4 py-2.5">{g.supplier?.name}</td>
                      <td className="px-4 py-2.5 text-xs text-ink-muted">{g.invoiceRef || '-'}</td>
                      <td className="px-4 py-2.5 text-xs text-ink-muted">{formatDate(g.receivedAt)}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatCurrency(Number(g.grandTotal), sym)}</td>
                      <td className="px-4 py-2.5 text-center"><Badge tone={g.paymentStatus === 'PAID' ? 'green' : 'amber'}>{g.paymentStatus}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'po' && (
        <Card className="overflow-hidden">
          {poQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">PO #</th>
                    <th className="text-left px-4 py-3">Supplier</th>
                    <th className="text-right px-4 py-3">Total</th>
                    <th className="text-center px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(poQ.data ?? []).map((po) => (
                    <tr key={po.id}>
                      <td className="px-4 py-2.5 font-semibold">{po.poNumber}</td>
                      <td className="px-4 py-2.5">{po.supplier?.name}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatCurrency(po.grandTotal, sym)}</td>
                      <td className="px-4 py-2.5 text-center"><Badge tone="teal">{po.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'expenses' && (
        <Card className="overflow-hidden">
          {expQ.isLoading ? <LoadingSpinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-left px-4 py-3">Category</th>
                    <th className="text-left px-4 py-3">Description</th>
                    <th className="text-right px-4 py-3">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(expQ.data ?? []).map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2.5 text-xs text-ink-muted">{formatDate(e.expenseDate)}</td>
                      <td className="px-4 py-2.5"><Badge tone="slate">{e.category}</Badge></td>
                      <td className="px-4 py-2.5">{e.description}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatCurrency(e.amount, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal open={grnOpen} onClose={() => setGrnOpen(false)} title="Receive Purchase Stock (GRN)" size="md">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier" required>
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Select supplier</option>
              {(suppliersQ.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Supplier Invoice #"><Input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} /></Field>
          <Field label="Product" required>
            <Select value={productId} onChange={(e) => {
              setProductId(e.target.value);
              const prod = productsQ.data?.items.find((p) => p.id === e.target.value);
              if (prod) { setUnitCost(String(prod.purchasePrice)); setGstRate(String(prod.gstRate)); }
            }}>
              <option value="">Select product</option>
              {(productsQ.data?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </Select>
          </Field>
          <Field label="Quantity Received" required><Input type="number" min="0.001" step="0.001" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          <Field label="Unit Cost" required><Input type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} /></Field>
          <Field label="GST %"><Input type="number" min="0" max="100" value={gstRate} onChange={(e) => setGstRate(e.target.value)} /></Field>
          <Field label="Batch Number (Optional)"><Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} /></Field>
          <Field label="Expiry Date (Optional)"><Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></Field>
          <Field label={`Amount Paid Now (${sym})`}><Input type="number" min="0" step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} /></Field>
          <div className="sm:col-span-2 flex justify-end pt-2">
            <Button variant="primary" onClick={handleReceiveStock}>Post GRN &amp; Add Stock</Button>
          </div>
        </div>
      </Modal>

      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Record Business Expense" size="sm">
        <div className="space-y-3">
          <Field label="Category">
            <Select value={expCat} onChange={(e) => setExpCat(e.target.value)}>
              {['Rent', 'Utilities', 'Salaries', 'Packaging', 'Maintenance', 'Transport', 'Other'].map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Description" required><Input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} /></Field>
          <Field label={`Amount (${sym})`} required><Input type="number" min="0.01" step="0.01" value={expAmt} onChange={(e) => setExpAmt(e.target.value)} /></Field>
          <Button variant="primary" onClick={handleAddExpense} className="w-full">Save Expense</Button>
        </div>
      </Modal>
    </div>
  );
}
