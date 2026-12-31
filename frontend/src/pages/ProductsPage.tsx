import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Search,
  Upload,
  Download,
  Archive,
  RotateCcw,
  Edit2,
  QrCode,
  Package,
  Trash2,
  Image as ImageIcon,
  Eye,
  ArrowUpDown,
  History,
  Sparkles,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, formatDateTime, useDebouncedValue } from '../lib/utils';
import type { ProductItem } from '../types';
import { Button, Badge, Card, Input, Select, Modal, Field, PageHeader, LoadingSpinner, EmptyState } from '../components/ui';

interface MetaData {
  categories: Array<{ id: string; name: string; parentId: string | null }>;
  brands: Array<{ id: string; name: string }>;
  units: Array<{ id: string; code: string; name: string }>;
}

const BLANK_FORM = {
  name: '',
  sku: '',
  barcode: '',
  hsnCode: '',
  categoryId: '',
  subcategoryId: '',
  brandId: '',
  unitId: '',
  imageUrl: '',
  description: '',
  purchasePrice: '0',
  sellingPrice: '0',
  mrp: '0',
  wholesalePrice: '0',
  gstRate: '0',
  taxInclusive: true,
  minStockLevel: '5',
  reorderLevel: '10',
  isFrequentlySold: false,
  isActive: true,
  openingStock: '0',
  newStockQty: '',
  stockReason: 'Stock updated from product edit',
};

export function ProductsPage() {
  const { user, activeConfig, t, can, fieldRule, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';
  const branchId = user?.activeBranchId || user?.branchId || '';

  const [q, setQ] = useState('');
  const dq = useDebouncedValue(q, 200);
  const [status, setStatus] = useState('active');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);
  const [form, setForm] = useState({ ...BLANK_FORM });
  const [saving, setSaving] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [stockTarget, setStockTarget] = useState<ProductItem | null>(null);
  const [stockType, setStockType] = useState<'OPENING' | 'ADJUSTMENT_ADD' | 'ADJUSTMENT_SUB' | 'DAMAGED' | 'EXPIRED' | 'RETURN_RESTORE'>('ADJUSTMENT_ADD');
  const [stockQty, setStockQty] = useState('1');
  const [stockReason, setStockReason] = useState('');
  const [stockSaving, setStockSaving] = useState(false);

  const [barcodeModal, setBarcodeModal] = useState<{ name: string; code: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newBrandName, setNewBrandName] = useState('');

  const metaQuery = useQuery({
    queryKey: ['product-meta'],
    queryFn: () => api.get<MetaData>('/products/meta'),
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['products', branchId, dq, status, categoryId, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '50',
        status,
        ...(branchId ? { branchId } : {}),
        ...(dq ? { q: dq } : {}),
        ...(categoryId ? { categoryId } : {}),
      });
      return api.get<{ items: ProductItem[]; total: number; totalPages: number }>(`/products?${qs}`);
    },
  });

  const detailQ = useQuery({
    queryKey: ['product-detail', detailId, branchId],
    queryFn: () => api.get<any>(`/products/${detailId}${branchId ? `?branchId=${branchId}` : ''}`),
    enabled: !!detailId,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['pos-products'] });
    queryClient.invalidateQueries({ queryKey: ['inventory-stock'] });
    queryClient.invalidateQueries({ queryKey: ['inventory-movements'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ ...BLANK_FORM, unitId: metaQuery.data?.units[0]?.id ?? '' });
    setModalOpen(true);
  };

  const openEdit = (p: ProductItem) => {
    setEditing(p);
    setForm({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode || '',
      hsnCode: p.hsnCode || '',
      categoryId: p.categoryId || '',
      subcategoryId: p.subcategoryId || '',
      brandId: p.brandId || '',
      unitId: p.unit?.id || '',
      imageUrl: p.imageUrl || '',
      description: p.description || '',
      purchasePrice: String(p.purchasePrice),
      sellingPrice: String(p.sellingPrice),
      mrp: String(p.mrp),
      wholesalePrice: String(p.wholesalePrice),
      gstRate: String(p.gstRate),
      taxInclusive: p.taxInclusive,
      minStockLevel: String(p.minStockLevel),
      reorderLevel: String(p.reorderLevel),
      isFrequentlySold: p.isFrequentlySold,
      isActive: p.isActive,
      openingStock: '0',
      newStockQty: String(p.stockOnHand),
      stockReason: 'Stock updated from product edit',
    });
    setModalOpen(true);
  };

  const generateBarcode = () => {
    const code = `890${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 10)}`;
    setForm((prev) => ({ ...prev, barcode: code }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.sku.trim() || !form.unitId) {
      toast('Product name, SKU, and unit are required.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        ...form,
        barcode: form.barcode.trim() || null,
        imageUrl: form.imageUrl || null,
        categoryId: form.categoryId || null,
        subcategoryId: form.subcategoryId || null,
        brandId: form.brandId || null,
        purchasePrice: Number(form.purchasePrice),
        sellingPrice: Number(form.sellingPrice),
        mrp: Number(form.mrp),
        wholesalePrice: Number(form.wholesalePrice),
        gstRate: Number(form.gstRate),
        minStockLevel: Number(form.minStockLevel),
        reorderLevel: Number(form.reorderLevel),
        openingStock: Number(form.openingStock),
      };
      if (editing) {
        if (form.newStockQty !== '' && Number(form.newStockQty) !== editing.stockOnHand) {
          payload.newStockQty = Number(form.newStockQty);
          payload.stockReason = form.stockReason.trim() || 'Stock updated from product edit';
        }
        await api.put(`/products/${editing.id}`, payload);
        toast('Product updated successfully.', 'success');
      } else {
        await api.post('/products', payload);
        toast('Product created and ready for billing!', 'success');
      }
      setModalOpen(false);
      invalidateAll();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStockUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockTarget) return;
    const qty = Number(stockQty);
    if (!qty || qty <= 0) {
      toast('Enter a positive stock quantity.', 'error');
      return;
    }
    if (!stockReason.trim()) {
      toast('Please enter a reason for this stock update.', 'error');
      return;
    }
    setStockSaving(true);
    try {
      await api.post('/inventory/adjust', {
        branchId,
        productId: stockTarget.id,
        type: stockType,
        quantity: qty,
        unitCost: stockTarget.purchasePrice,
        reason: stockReason.trim(),
      });
      toast(`Stock updated for ${stockTarget.name}.`, 'success');
      setStockTarget(null);
      setStockQty('1');
      setStockReason('');
      invalidateAll();
      if (detailId === stockTarget.id) detailQ.refetch();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Stock update failed.', 'error');
    } finally {
      setStockSaving(false);
    }
  };

  const toggleArchive = async (p: ProductItem) => {
    try {
      await api.post(`/products/${p.id}/${p.isActive ? 'archive' : 'restore'}`);
      toast(p.isActive ? 'Product archived.' : 'Product restored.', 'success');
      invalidateAll();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    }
  };

  const handleDeleteProduct = async (p: ProductItem) => {
    if (!window.confirm(`Delete "${p.name}"? Products with past invoices are safely archived instead.`)) return;
    try {
      const res = await api.delete<{ message: string }>(`/products/${p.id}`);
      toast(res.message, 'success');
      invalidateAll();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Delete failed.', 'error');
    }
  };

  const handleProductImageUpload = async (file: File) => {
    setUploadingImg(true);
    try {
      const res = await api.upload<{ imageUrl: string }>('/products/upload-image', file);
      setForm((prev) => ({ ...prev, imageUrl: res.imageUrl }));
      toast('Product image uploaded.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Image upload failed.', 'error');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.upload<any>('/products/import', file);
      setImportResult(res);
      invalidateAll();
      toast(`Imported ${res.imported} of ${res.totalRows} products.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Import failed.', 'error');
    }
    e.target.value = '';
  };

  const addCategory = async () => {
    if (!newCatName.trim()) return;
    try {
      await api.post('/products/categories', { name: newCatName.trim() });
      setNewCatName('');
      queryClient.invalidateQueries({ queryKey: ['product-meta'] });
      toast('Category added.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to add category.', 'error');
    }
  };

  const addBrand = async () => {
    if (!newBrandName.trim()) return;
    try {
      await api.post('/products/brands', { name: newBrandName.trim() });
      setNewBrandName('');
      queryClient.invalidateQueries({ queryKey: ['product-meta'] });
      toast('Brand added.', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to add brand.', 'error');
    }
  };

  const fBarcode = fieldRule('product', 'barcode');
  const fHsn = fieldRule('product', 'hsnCode');
  const fCat = fieldRule('product', 'categoryId');
  const fBrand = fieldRule('product', 'brandId');
  const fWs = fieldRule('product', 'wholesalePrice');

  const visibleItems = (data?.items ?? []).filter((p) => {
    if (stockFilter === 'low') return p.stockOnHand > 0 && p.stockOnHand <= p.reorderLevel;
    if (stockFilter === 'out') return p.stockOnHand <= 0;
    return true;
  });

  return (
    <div className="space-y-4 max-w-[1480px] mx-auto">
      <PageHeader
        title={t('products.title')}
        subtitle="Add, edit, adjust stock, generate barcodes, view stock history & manage pricing."
        actions={
          <div className="flex flex-wrap gap-2">
            {can('catalog.manage') && (
              <Button variant="secondary" size="sm" onClick={() => setCatModalOpen(true)}>
                Categories &amp; Brands
              </Button>
            )}
            {can('products.import_export') && (
              <>
                <Button variant="secondary" size="sm" onClick={() => { setImportResult(null); setImportOpen(true); }}>
                  <Upload className="w-3.5 h-3.5" /> Import
                </Button>
                <Button variant="secondary" size="sm" onClick={() => window.open(api.downloadUrl('/products/export?format=csv'), '_blank')}>
                  <Download className="w-3.5 h-3.5" /> CSV
                </Button>
                <Button variant="secondary" size="sm" onClick={() => window.open(api.downloadUrl('/products/export?format=xlsx'), '_blank')}>
                  <Download className="w-3.5 h-3.5" /> Excel
                </Button>
              </>
            )}
            {can('products.create') && (
              <Button variant="primary" size="md" onClick={openCreate}>
                <Plus className="w-4 h-4" /> Add Product
              </Button>
            )}
          </div>
        }
      />

      {/* Clean Search & Filter Bar (solid, crisp, zero blur) */}
      <Card className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder="Search name, SKU, barcode, HSN..."
            className="pl-9"
          />
        </div>
        <Select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}>
          <option value="">All Categories</option>
          {(metaQuery.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="active">Active Only</option>
          <option value="archived">Inactive / Archived</option>
          <option value="all">All Statuses</option>
        </Select>
        <Select value={stockFilter} onChange={(e) => setStockFilter(e.target.value as any)}>
          <option value="all">All Stock Levels</option>
          <option value="low">Low Stock Alert</option>
          <option value="out">Out of Stock</option>
        </Select>
      </Card>

      {/* Crisp Table with Clearly Visible Non-Overlapping Buttons */}
      <Card className="overflow-hidden">
        {isLoading ? (
          <LoadingSpinner label="Loading products..." />
        ) : isError ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-rose-600">{error instanceof Error ? error.message : 'Unable to load products.'}</p>
            <Button size="sm" variant="primary" onClick={() => refetch()}>Retry</Button>
          </div>
        ) : !visibleItems.length ? (
          <EmptyState
            icon={<Package className="w-6 h-6" />}
            title="No products found"
            subtitle="Click 'Add Product' above to add your first item with opening stock and pricing."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[960px]">
              <thead className="bg-surface-muted text-xs font-bold text-ink border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3">Product</th>
                  <th className="text-left px-3 py-3">SKU / Barcode</th>
                  <th className="text-left px-3 py-3">Category</th>
                  <th className="text-right px-3 py-3">Purchase</th>
                  <th className="text-right px-3 py-3">Selling</th>
                  <th className="text-right px-3 py-3">GST</th>
                  <th className="text-right px-3 py-3">Stock</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc">
                {visibleItems.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-muted/50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-lg bg-white border border-borderc p-1 flex items-center justify-center shrink-0 overflow-hidden">
                          {p.imageUrl ? (
                            <img src={p.imageUrl} alt={p.name} className="max-h-full max-w-full object-contain" />
                          ) : (
                            <Package className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-ink truncate max-w-[200px]">{p.name}</div>
                          <div className="text-[11px] text-ink-muted">
                            {p.brand?.name || 'No Brand'}{p.hsnCode ? ` • HSN ${p.hsnCode}` : ''}
                            {!p.isActive && <span className="ml-1.5 text-rose-600 font-semibold">(Inactive)</span>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs">
                      <div className="text-ink font-semibold">{p.sku}</div>
                      {p.barcode && <div className="text-[11px] text-ink-muted">{p.barcode}</div>}
                    </td>
                    <td className="px-3 py-3 text-xs text-ink-muted">{p.category?.name || '-'}</td>
                    <td className="px-3 py-3 text-right text-xs text-ink-muted tabular-nums">{formatCurrency(p.purchasePrice, sym)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="font-bold text-ink">{formatCurrency(p.sellingPrice, sym)}</div>
                      <div className="text-[10px] text-ink-muted">MRP {formatCurrency(p.mrp, sym)}</div>
                    </td>
                    <td className="px-3 py-3 text-right text-xs font-semibold">{p.gstRate}%</td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <Badge dot tone={p.stockOnHand <= 0 ? 'red' : p.stockOnHand <= p.reorderLevel ? 'amber' : 'green'}>
                        {p.stockOnHand} {p.unit.code}
                      </Badge>
                      <div className="text-[10px] text-ink-muted mt-0.5">Min {p.minStockLevel}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5 flex-nowrap">
                        <Button size="sm" variant="secondary" title="View details & stock history" onClick={() => setDetailId(p.id)}>
                          <Eye className="w-3.5 h-3.5" /> View
                        </Button>
                        {can('inventory.adjust') && (
                          <Button
                            size="sm"
                            variant="primary"
                            title="Stock In / Out / Adjust"
                            onClick={() => { setStockTarget(p); setStockType('ADJUSTMENT_ADD'); setStockQty('1'); setStockReason(''); }}
                          >
                            <ArrowUpDown className="w-3.5 h-3.5" /> Stock
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" title="Barcode label" onClick={() => setBarcodeModal({ name: p.name, code: p.barcode || p.sku })}>
                          <QrCode className="w-3.5 h-3.5" />
                        </Button>
                        {can('products.edit') && (
                          <Button size="sm" variant="secondary" title="Edit product" onClick={() => openEdit(p)}>
                            <Edit2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {can('products.archive') && (
                          <>
                            <Button size="sm" variant="secondary" title={p.isActive ? 'Archive' : 'Restore'} onClick={() => toggleArchive(p)}>
                              {p.isActive ? <Archive className="w-3.5 h-3.5 text-amber-600" /> : <RotateCcw className="w-3.5 h-3.5 text-emerald-600" />}
                            </Button>
                            <Button size="sm" variant="danger" title="Delete product" onClick={() => handleDeleteProduct(p)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Add / Edit Product Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit Product — ${editing.name}` : 'Add New Product'} size="lg">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <Field label="Product Name" required>
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ponni Rice 5kg" />
          </Field>
          <Field label="SKU" required>
            <Input required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} placeholder="e.g. RICE-001" />
          </Field>
          {fBarcode.visible && (
            <Field label="Barcode" required={fBarcode.required}>
              <div className="flex gap-1.5">
                <Input required={fBarcode.required} value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="EAN/UPC/Code128" />
                <Button type="button" size="sm" variant="secondary" title="Auto-generate barcode" onClick={generateBarcode}>
                  <Sparkles className="w-3.5 h-3.5" />
                </Button>
              </div>
            </Field>
          )}
          <Field label="Unit" required>
            <Select required value={form.unitId} onChange={(e) => setForm({ ...form, unitId: e.target.value })}>
              <option value="">Select unit</option>
              {(metaQuery.data?.units ?? []).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.code})</option>)}
            </Select>
          </Field>
          {fCat.visible && (
            <Field label="Category" required={fCat.required}>
              <Select required={fCat.required} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                <option value="">None</option>
                {(metaQuery.data?.categories ?? []).filter((c) => !c.parentId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          {fBrand.visible && (
            <Field label="Brand" required={fBrand.required}>
              <Select required={fBrand.required} value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                <option value="">None</option>
                {(metaQuery.data?.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          {fHsn.visible && (
            <Field label="HSN / SAC Code" required={fHsn.required}>
              <Input required={fHsn.required} value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} />
            </Field>
          )}
          <Field label="Purchase Price" required>
            <Input type="number" step="0.01" min="0" required value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} />
          </Field>
          <Field label="Selling Price" required>
            <Input type="number" step="0.01" min="0" required value={form.sellingPrice} onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })} />
          </Field>
          <Field label="MRP" required>
            <Input type="number" step="0.01" min="0" required value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} />
          </Field>
          {fWs.visible && (
            <Field label="Wholesale Price" required={fWs.required}>
              <Input type="number" step="0.01" min="0" required={fWs.required} value={form.wholesalePrice} onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })} />
            </Field>
          )}
          <Field label="GST Rate (%)">
            <Select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: e.target.value })}>
              {['0', '5', '12', '18', '28'].map((r) => <option key={r} value={r}>{r}% GST</option>)}
            </Select>
          </Field>
          <Field label="Minimum Stock Alert">
            <Input type="number" step="0.01" min="0" value={form.minStockLevel} onChange={(e) => setForm({ ...form, minStockLevel: e.target.value })} />
          </Field>
          <Field label="Reorder Level">
            <Input type="number" step="0.01" min="0" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
          </Field>
          {!editing ? (
            <Field label="Opening Stock (Qty)">
              <Input type="number" step="0.001" min="0" value={form.openingStock} onChange={(e) => setForm({ ...form, openingStock: e.target.value })} />
            </Field>
          ) : (
            <>
              <Field label={`Current Stock (was ${editing.stockOnHand})`}>
                <Input type="number" step="0.001" min="0" value={form.newStockQty} onChange={(e) => setForm({ ...form, newStockQty: e.target.value })} />
              </Field>
              <Field label="Reason (if stock changed)">
                <Input value={form.stockReason} onChange={(e) => setForm({ ...form, stockReason: e.target.value })} />
              </Field>
            </>
          )}
          <div className="sm:col-span-2 lg:col-span-3 space-y-1.5 pt-1">
            <span className="text-xs font-semibold text-ink block">Product Image (PNG / JPG / WebP)</span>
            <div className="flex flex-wrap items-center gap-3">
              {form.imageUrl && (
                <div className="w-16 h-16 rounded-xl bg-white border border-borderc p-1 flex items-center justify-center overflow-hidden">
                  <img src={form.imageUrl} alt="Preview" className="max-h-full max-w-full object-contain" />
                </div>
              )}
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-borderc bg-surface-elevated text-xs font-semibold cursor-pointer hover:bg-surface-muted">
                <ImageIcon className="w-3.5 h-3.5 text-primary" />
                {uploadingImg ? 'Uploading...' : form.imageUrl ? 'Replace Image' : 'Upload Image'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleProductImageUpload(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {form.imageUrl && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setForm({ ...form, imageUrl: '' })}>Remove</Button>
              )}
            </div>
          </div>
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-6 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input type="checkbox" checked={form.taxInclusive} onChange={(e) => setForm({ ...form, taxInclusive: e.target.checked })} className="accent-primary w-4 h-4" />
              <span>Selling price is GST inclusive</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
              <input type="checkbox" checked={form.isFrequentlySold} onChange={(e) => setForm({ ...form, isFrequentlySold: e.target.checked })} className="accent-primary w-4 h-4" />
              <span>Pin to POS Frequent Items</span>
            </label>
            {editing && (
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} className="accent-primary w-4 h-4" />
                <span>Product Active</span>
              </label>
            )}
          </div>
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-3 border-t border-borderc">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? 'Save Changes' : 'Create Product'}</Button>
          </div>
        </form>
      </Modal>

      {/* Quick Stock In / Out / Adjust / Damaged / Returned Modal */}
      <Modal open={!!stockTarget} onClose={() => setStockTarget(null)} title={`Update Stock — ${stockTarget?.name ?? ''}`} size="sm">
        {stockTarget && (
          <form onSubmit={handleStockUpdate} className="space-y-3.5 text-sm">
            <div className="p-3 rounded-xl bg-surface-muted border border-borderc flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-muted">Current Stock</span>
              <Badge tone={stockTarget.stockOnHand <= 0 ? 'red' : 'green'}>
                {stockTarget.stockOnHand} {stockTarget.unit.code}
              </Badge>
            </div>
            <Field label="Movement Type" required>
              <Select value={stockType} onChange={(e) => setStockType(e.target.value as any)}>
                <option value="ADJUSTMENT_ADD">Stock In (+)</option>
                <option value="ADJUSTMENT_SUB">Stock Out (-)</option>
                <option value="OPENING">Opening Stock (+)</option>
                <option value="RETURN_RESTORE">Returned Stock (+)</option>
                <option value="DAMAGED">Damaged Stock (-)</option>
                <option value="EXPIRED">Expired Stock (-)</option>
              </Select>
            </Field>
            <Field label={`Quantity (${stockTarget.unit.code})`} required>
              <Input type="number" step={stockTarget.unit.allowDecimalQty ? '0.001' : '1'} min="0.001" required value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
            </Field>
            <Field label="Reason / Reference" required>
              <Input required value={stockReason} onChange={(e) => setStockReason(e.target.value)} placeholder="e.g. New supplier delivery, physical count" />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setStockTarget(null)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={stockSaving}>Update Stock</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Product Details + Stock Movement History Modal */}
      <Modal open={!!detailId} onClose={() => setDetailId(null)} title="Product Details & Stock History" size="lg">
        {detailQ.isLoading || !detailQ.data ? (
          <LoadingSpinner />
        ) : (
          <div className="space-y-4 text-sm">
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              <div className="w-24 h-24 rounded-xl bg-white border border-borderc p-2 flex items-center justify-center shrink-0">
                {detailQ.data.imageUrl ? (
                  <img src={detailQ.data.imageUrl} alt={detailQ.data.name} className="max-h-full max-w-full object-contain" />
                ) : (
                  <Package className="w-8 h-8 text-slate-400" />
                )}
              </div>
              <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div><span className="text-ink-muted block">Name</span><strong>{detailQ.data.name}</strong></div>
                <div><span className="text-ink-muted block">SKU</span><strong className="font-mono">{detailQ.data.sku}</strong></div>
                <div><span className="text-ink-muted block">Barcode</span><strong className="font-mono">{detailQ.data.barcode || '-'}</strong></div>
                <div><span className="text-ink-muted block">Purchase Price</span><strong>{formatCurrency(detailQ.data.purchasePrice, sym)}</strong></div>
                <div><span className="text-ink-muted block">Selling Price</span><strong className="text-primary">{formatCurrency(detailQ.data.sellingPrice, sym)}</strong></div>
                <div><span className="text-ink-muted block">MRP / GST</span><strong>{formatCurrency(detailQ.data.mrp, sym)} • {detailQ.data.gstRate}%</strong></div>
                <div><span className="text-ink-muted block">Current Stock</span><Badge tone={detailQ.data.stockOnHand <= 0 ? 'red' : 'green'}>{detailQ.data.stockOnHand} {detailQ.data.unit?.code}</Badge></div>
                <div><span className="text-ink-muted block">Min / Reorder</span><strong>{detailQ.data.minStockLevel} / {detailQ.data.reorderLevel}</strong></div>
                <div><span className="text-ink-muted block">Status</span><Badge tone={detailQ.data.isActive ? 'green' : 'slate'}>{detailQ.data.isActive ? 'Active' : 'Inactive'}</Badge></div>
              </div>
            </div>
            <div className="border-t border-borderc pt-3">
              <div className="flex items-center gap-2 mb-2 text-xs font-bold uppercase text-ink-muted">
                <History className="w-4 h-4 text-primary" /> Stock Movement History
              </div>
              {!(detailQ.data.stockMovements?.length) ? (
                <p className="text-xs text-ink-muted py-4 text-center">No stock movements recorded yet.</p>
              ) : (
                <div className="overflow-x-auto max-h-64 overflow-y-auto border border-borderc rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-surface-muted text-ink-muted">
                      <tr><th className="text-left p-2.5">Date</th><th className="text-left p-2.5">Type</th><th className="text-right p-2.5">Qty Change</th><th className="text-right p-2.5">Balance</th><th className="text-left p-2.5">Reason</th></tr>
                    </thead>
                    <tbody className="divide-y divide-borderc">
                      {detailQ.data.stockMovements.map((m: any) => (
                        <tr key={m.id}>
                          <td className="p-2.5 text-ink-muted whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                          <td className="p-2.5 font-semibold">{m.type}</td>
                          <td className={`p-2.5 text-right font-bold tabular-nums ${m.qtyDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                          </td>
                          <td className="p-2.5 text-right tabular-nums">{m.balanceAfter}</td>
                          <td className="p-2.5 text-ink-muted">{m.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Barcode Preview Modal */}
      <Modal open={!!barcodeModal} onClose={() => setBarcodeModal(null)} title={`Barcode — ${barcodeModal?.name ?? ''}`} size="sm">
        {barcodeModal && (
          <div className="flex flex-col items-center gap-4 py-4">
            <img src={api.downloadUrl(`/products/barcode/${encodeURIComponent(barcodeModal.code)}`)} alt={barcodeModal.code} className="bg-white p-3 rounded-lg border" />
            <Button variant="secondary" onClick={() => window.open(api.downloadUrl(`/products/barcode/${encodeURIComponent(barcodeModal.code)}`), '_blank')}>
              Download PNG
            </Button>
          </div>
        )}
      </Modal>

      {/* Bulk Import Modal */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="Bulk Import Products (CSV / Excel)" size="md">
        <div className="space-y-4">
          <p className="text-xs text-ink-muted">
            Columns: <code>SKU, Barcode, Name, Category, Brand, Unit, HSN, PurchasePrice, SellingPrice, MRP, WholesalePrice, GSTRate, TaxInclusive, OpeningStock</code>. Duplicates are automatically rejected.
          </p>
          <input type="file" accept=".csv,.xlsx" onChange={handleImportFile} className="block w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-primary file:text-white" />
          {importResult && (
            <div className="p-3 rounded-xl bg-surface-muted space-y-2 text-xs">
              <p className="font-bold">Imported: {importResult.imported} | Failed: {importResult.failed} | Total: {importResult.totalRows}</p>
              {importResult.errors?.length > 0 && (
                <ul className="max-h-40 overflow-y-auto space-y-1 text-rose-600">
                  {importResult.errors.map((er: any, idx: number) => (
                    <li key={idx}>Row {er.row} ({er.sku || '-'}): {er.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Categories & Brands Modal */}
      <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title="Categories & Brands" size="md">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-ink-muted">Categories</p>
            <div className="flex gap-1.5">
              <Input value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="New category" />
              <Button size="sm" onClick={addCategory}>Add</Button>
            </div>
            <ul className="max-h-48 overflow-y-auto text-xs divide-y divide-borderc">
              {(metaQuery.data?.categories ?? []).map((c) => <li key={c.id} className="py-1.5">{c.name}</li>)}
            </ul>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-ink-muted">Brands</p>
            <div className="flex gap-1.5">
              <Input value={newBrandName} onChange={(e) => setNewBrandName(e.target.value)} placeholder="New brand" />
              <Button size="sm" onClick={addBrand}>Add</Button>
            </div>
            <ul className="max-h-48 overflow-y-auto text-xs divide-y divide-borderc">
              {(metaQuery.data?.brands ?? []).map((b) => <li key={b.id} className="py-1.5">{b.name}</li>)}
            </ul>
          </div>
        </div>
      </Modal>
    </div>
  );
}
