import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Warehouse, AlertTriangle, ArrowLeftRight, History, SlidersHorizontal, Clock, LayoutGrid, List, Package } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency, formatDate, formatDateTime, useDebouncedValue } from '../lib/utils';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, StatCard, LoadingSpinner } from '../components/ui';

type Tab = 'stock' | 'expiring' | 'transfers' | 'movements';

export function InventoryPage() {
  const { user, branches, activeConfig, t, can, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';
  const branchId = user?.activeBranchId || user?.branchId || '';

  const [tab, setTab] = useState<Tab>('stock');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');
  const [q, setQ] = useState('');
  const dq = useDebouncedValue(q, 200);

  // Adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<any>(null);
  const [adjType, setAdjType] = useState<'ADJUSTMENT_ADD' | 'ADJUSTMENT_SUB' | 'OPENING' | 'RETURN_RESTORE' | 'DAMAGED' | 'EXPIRED'>('ADJUSTMENT_ADD');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  // Transfer modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [toBranchId, setToBranchId] = useState('');
  const [trfProductId, setTrfProductId] = useState('');
  const [trfQty, setTrfQty] = useState('1');

  const stockQuery = useQuery({
    queryKey: ['inventory-stock', branchId, filter, dq],
    queryFn: () => api.get<any>(`/inventory/stock?branchId=${branchId}&filter=${filter}&q=${encodeURIComponent(dq)}&limit=100`),
    enabled: !!branchId && tab === 'stock',
  });

  const expiringQuery = useQuery({
    queryKey: ['inventory-expiring', branchId],
    queryFn: () => api.get<any[]>(`/inventory/expiring-batches?branchId=${branchId}&days=60`),
    enabled: !!branchId && tab === 'expiring',
  });

  const transfersQuery = useQuery({
    queryKey: ['inventory-transfers'],
    queryFn: () => api.get<any[]>('/inventory/transfers'),
    enabled: tab === 'transfers',
  });

  const movementsQuery = useQuery({
    queryKey: ['inventory-movements', branchId],
    queryFn: () => api.get<any>(`/inventory/movements?branchId=${branchId}&limit=60`),
    enabled: !!branchId && tab === 'movements' && can('inventory.audit'),
  });

  const allProducts = useQuery({
    queryKey: ['mini-products'],
    queryFn: () => api.get<{ items: Array<{ id: string; name: string; sku: string }> }>('/products?limit=100'),
    enabled: transferOpen,
  });

  const handleAdjust = async () => {
    try {
      await api.post('/inventory/adjust', {
        branchId,
        productId: adjustTarget.productId,
        variantId: adjustTarget.variantId || null,
        type: adjType,
        quantity: Number(adjQty),
        reason: adjReason,
      });
      toast('Stock adjusted successfully.', 'success');
      setAdjustTarget(null);
      setAdjReason('');
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-movements'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Adjustment failed.', 'error');
    }
  };

  const handleCreateTransfer = async () => {
    try {
      await api.post('/inventory/transfers', {
        fromBranchId: branchId,
        toBranchId,
        items: [{ productId: trfProductId, quantity: Number(trfQty) }],
      });
      toast('Transfer created.', 'success');
      setTransferOpen(false);
      queryClient.invalidateQueries({ queryKey: ['inventory-transfers'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Transfer creation failed.', 'error');
    }
  };

  const handleTransferAction = async (id: string, action: 'dispatch' | 'receive') => {
    try {
      await api.post(`/inventory/transfers/${id}/${action}`);
      toast(`Transfer ${action}ed.`, 'success');
      queryClient.invalidateQueries({ queryKey: ['inventory-transfers'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    }
  };

  const summary = stockQuery.data?.summary;

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title={t('inventory.title')}
        subtitle="Branch stock tracking, valuation, expiry alerts, transfers & movement audit trail."
        actions={
          can('inventory.transfer') && (
            <Button variant="primary" size="sm" onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight className="w-4 h-4" /> {t('inventory.transferStock')}
            </Button>
          )
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-borderc pb-2">
        {[
          { id: 'stock', label: 'Stock & Valuation', icon: Warehouse },
          { id: 'expiring', label: 'Expiring Batches', icon: Clock },
          { id: 'transfers', label: 'Stock Transfers', icon: ArrowLeftRight },
          ...(can('inventory.audit') ? [{ id: 'movements', label: t('inventory.movements'), icon: History }] : []),
        ].map((tb) => (
          <button
            key={tb.id}
            onClick={() => setTab(tb.id as Tab)}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition',
              tab === tb.id ? 'bg-primary text-primary-foreground' : 'text-ink-muted hover:bg-surface-muted'
            )}
          >
            <tb.icon className="w-3.5 h-3.5" /> {tb.label}
          </button>
        ))}
      </div>

      {tab === 'stock' && (
        <>
          {summary && (summary.lowStockCount > 0 || summary.outOfStockCount > 0) && (
            <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Stock alerts: {summary.outOfStockCount ?? 0} out-of-stock and {summary.lowStockCount ?? 0} low-stock item(s) need attention.
                </span>
              </div>
              <div className="flex gap-1.5">
                {(summary.outOfStockCount ?? 0) > 0 && (
                  <Button size="sm" variant="danger" onClick={() => setFilter('out')}>View Out of Stock</Button>
                )}
                {summary.lowStockCount > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setFilter('low')}>View Low Stock</Button>
                )}
              </div>
            </div>
          )}
          {summary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <StatCard label="Tracked SKUs" value={summary.totalSkus} icon={<Warehouse className="w-5 h-5" />} tone="teal" />
              <StatCard label="Low Stock Alerts" value={summary.lowStockCount} icon={<AlertTriangle className="w-5 h-5" />} tone="amber" />
              <StatCard label="Value (Cost)" value={formatCurrency(summary.totalValueAtCost, sym)} icon={<SlidersHorizontal className="w-5 h-5" />} tone="sky" />
              <StatCard label="Value (Retail)" value={formatCurrency(summary.totalValueAtRetail, sym)} icon={<Warehouse className="w-5 h-5" />} tone="teal" />
            </div>
          )}
          <Card className="p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product, SKU, barcode..." className="max-w-xs" />
              {(['all', 'low', 'out'] as const).map((f) => (
                <Button key={f} size="sm" variant={filter === f ? 'primary' : 'secondary'} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'All Items' : f === 'low' ? 'Low Stock' : 'Out of Stock'}
                </Button>
              ))}
            </div>
            <div className="inline-flex rounded-xl border border-borderc bg-surface-muted p-0.5">
              <button
                aria-label="Table view"
                onClick={() => setViewMode('table')}
                className={cn('p-1.5 rounded-lg transition', viewMode === 'table' ? 'bg-surface-elevated text-primary shadow-xs' : 'text-ink-muted')}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                aria-label="Grid view"
                onClick={() => setViewMode('grid')}
                className={cn('p-1.5 rounded-lg transition', viewMode === 'grid' ? 'bg-surface-elevated text-primary shadow-xs' : 'text-ink-muted')}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </Card>
          {stockQuery.isLoading ? (
            <LoadingSpinner />
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {(stockQuery.data?.items ?? []).map((item: any) => (
                <Card key={item.id} interactive className="p-4 flex flex-col justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-primary/15 to-indigo-500/10 text-primary flex items-center justify-center shrink-0">
                      <Package className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-ink truncate">{item.productName}</p>
                      <p className="text-[11px] font-mono text-ink-muted">{item.sku}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-borderc/60 text-xs">
                    <Badge dot tone={item.isOutOfStock ? 'red' : item.isLowStock ? 'amber' : 'green'}>
                      {item.qtyOnHand} {item.unit}
                    </Badge>
                    <span className="font-bold text-ink tabular-nums">{formatCurrency(item.valuationAtCost, sym)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-ink-muted">
                    <span>Avg Cost: {formatCurrency(item.averageCost, sym)}</span>
                    {can('inventory.adjust') && (
                      <Button size="sm" variant="secondary" onClick={() => setAdjustTarget(item)}>Adjust</Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Product</th>
                    <th className="text-left px-4 py-3">SKU</th>
                    <th className="text-right px-4 py-3">Qty On Hand</th>
                    <th className="text-right px-4 py-3">Reorder</th>
                    <th className="text-right px-4 py-3">Avg Cost</th>
                    <th className="text-right px-4 py-3">Cost Value</th>
                    <th className="text-right px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(stockQuery.data?.items ?? []).map((item: any) => (
                    <tr key={item.id} className="hover:bg-surface-muted/40 transition">
                      <td className="px-4 py-2.5 font-semibold text-ink">{item.productName}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-ink-muted">{item.sku}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Badge dot tone={item.isOutOfStock ? 'red' : item.isLowStock ? 'amber' : 'green'}>
                          {item.qtyOnHand} {item.unit}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs text-ink-muted">{item.reorderLevel}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatCurrency(item.averageCost, sym)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatCurrency(item.valuationAtCost, sym)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {can('inventory.adjust') && (
                          <Button size="sm" variant="secondary" onClick={() => setAdjustTarget(item)}>Adjust</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          )}
        </>
      )}

      {tab === 'expiring' && (
        <Card className="overflow-hidden">
          {expiringQuery.isLoading ? (
            <LoadingSpinner />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Product</th>
                    <th className="text-left px-4 py-3">Batch #</th>
                    <th className="text-left px-4 py-3">Branch</th>
                    <th className="text-right px-4 py-3">Qty</th>
                    <th className="text-left px-4 py-3">Expiry Date</th>
                    <th className="text-center px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(expiringQuery.data ?? []).map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-semibold">{b.productName}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{b.batchNumber}</td>
                      <td className="px-4 py-2.5 text-xs">{b.branch?.name}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{b.qtyOnHand}</td>
                      <td className="px-4 py-2.5 text-xs">{b.expiryDate ? formatDate(b.expiryDate) : '-'}</td>
                      <td className="px-4 py-2.5 text-center">
                        <Badge tone={b.isExpired ? 'red' : 'amber'}>{b.isExpired ? 'EXPIRED' : 'EXPIRING SOON'}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'transfers' && (
        <Card className="overflow-hidden">
          {transfersQuery.isLoading ? (
            <LoadingSpinner />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Transfer #</th>
                    <th className="text-left px-4 py-3">From → To</th>
                    <th className="text-left px-4 py-3">Items</th>
                    <th className="text-center px-4 py-3">Status</th>
                    <th className="text-right px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(transfersQuery.data ?? []).map((trf) => (
                    <tr key={trf.id}>
                      <td className="px-4 py-2.5 font-semibold">{trf.transferNumber}</td>
                      <td className="px-4 py-2.5 text-xs">{trf.fromBranch.code} → {trf.toBranch.code}</td>
                      <td className="px-4 py-2.5 text-xs">{trf.items.map((i: any) => `${i.product.name} (${i.qtyRequested})`).join(', ')}</td>
                      <td className="px-4 py-2.5 text-center"><Badge tone={trf.status === 'RECEIVED' ? 'green' : trf.status === 'IN_TRANSIT' ? 'amber' : 'slate'}>{trf.status}</Badge></td>
                      <td className="px-4 py-2.5 text-right space-x-1">
                        {can('inventory.transfer.approve') && trf.status === 'PENDING' && (
                          <Button size="sm" variant="secondary" onClick={() => handleTransferAction(trf.id, 'dispatch')}>Dispatch</Button>
                        )}
                        {can('inventory.transfer.approve') && trf.status === 'IN_TRANSIT' && (
                          <Button size="sm" variant="primary" onClick={() => handleTransferAction(trf.id, 'receive')}>Receive</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'movements' && (
        <Card className="overflow-hidden">
          {movementsQuery.isLoading ? (
            <LoadingSpinner />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-3 py-2.5">Date</th>
                    <th className="text-left px-3 py-2.5">Product</th>
                    <th className="text-left px-3 py-2.5">Type</th>
                    <th className="text-right px-3 py-2.5">Delta</th>
                    <th className="text-right px-3 py-2.5">Before → After</th>
                    <th className="text-left px-3 py-2.5">Reason / Ref</th>
                    <th className="text-left px-3 py-2.5">User</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {(movementsQuery.data?.items ?? []).map((m: any) => (
                    <tr key={m.id}>
                      <td className="px-3 py-2 text-ink-muted">{formatDateTime(m.createdAt)}</td>
                      <td className="px-3 py-2 font-medium text-ink">{m.product?.name}</td>
                      <td className="px-3 py-2"><Badge tone={m.qtyDelta > 0 ? 'green' : 'amber'}>{m.type}</Badge></td>
                      <td className={cn('px-3 py-2 text-right font-bold tabular-nums', m.qtyDelta > 0 ? 'text-emerald-600' : 'text-rose-600')}>
                        {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-ink-muted">{m.balanceBefore} → {m.balanceAfter}</td>
                      <td className="px-3 py-2 text-ink-muted">{m.reason || m.referenceId}</td>
                      <td className="px-3 py-2 text-ink-muted">{m.performedBy?.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Manual Adjust Modal */}
      <Modal open={!!adjustTarget} onClose={() => setAdjustTarget(null)} title={`Adjust Stock — ${adjustTarget?.productName ?? ''}`} size="sm">
        <div className="space-y-3">
          <Field label="Adjustment Type">
            <Select value={adjType} onChange={(e) => setAdjType(e.target.value as any)}>
              <option value="ADJUSTMENT_ADD">Stock In / Add (+)</option>
              <option value="ADJUSTMENT_SUB">Stock Out / Deduct (-)</option>
              <option value="OPENING">Opening Stock (+)</option>
              <option value="RETURN_RESTORE">Returned Stock (+)</option>
              <option value="DAMAGED">Damaged Write-off (-)</option>
              <option value="EXPIRED">Expired Write-off (-)</option>
            </Select>
          </Field>
          <Field label="Quantity" required>
            <Input type="number" step="0.001" min="0.001" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} />
          </Field>
          <Field label="Audit Reason" required>
            <Input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Physical count variance, breakage..." />
          </Field>
          <Button variant="primary" onClick={handleAdjust} className="w-full">Apply Adjustment</Button>
        </div>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Create Branch Stock Transfer" size="sm">
        <div className="space-y-3">
          <Field label="Destination Branch" required>
            <Select value={toBranchId} onChange={(e) => setToBranchId(e.target.value)}>
              <option value="">Select branch</option>
              {branches.filter((b) => b.id !== branchId).map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
              ))}
            </Select>
          </Field>
          <Field label="Product" required>
            <Select value={trfProductId} onChange={(e) => setTrfProductId(e.target.value)}>
              <option value="">Select product</option>
              {(allProducts.data?.items ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
              ))}
            </Select>
          </Field>
          <Field label="Quantity" required>
            <Input type="number" min="0.001" step="0.001" value={trfQty} onChange={(e) => setTrfQty(e.target.value)} />
          </Field>
          <Button variant="primary" onClick={handleCreateTransfer} className="w-full">Create Transfer Request</Button>
        </div>
      </Modal>
    </div>
  );
}
