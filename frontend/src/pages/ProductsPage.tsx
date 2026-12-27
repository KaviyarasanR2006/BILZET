import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Upload, Download, Archive, RotateCcw, Edit2, QrCode, Package } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency, useDebouncedValue } from '../lib/utils';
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
  openingStock: '0',
};

export function ProductsPage() {
  const { user, activeConfig, t, can, fieldRule, toast } = useApp();
  const queryClient = useQueryClient();
  const sym = activeConfig?.billingRules?.currencySymbol || '₹';

  const [q, setQ] = useState('');
  const dq = useDebouncedValue(q, 220);
  const [status, setStatus] = useState('active');
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);
  const [form, setForm] = useState({ ...BLANK_FORM });
  const [saving, setSaving] = useState(false);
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

  const { data, isLoading } = useQuery({
    queryKey: ['products', user?.activeBranchId, dq, status, categoryId, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '25',
        status,
        ...(dq ? { q: dq } : {}),
        ...(categoryId ? { categoryId } : {}),
      });
      return api.get<{ items: ProductItem[]; total: number; totalPages: number }>(`/products?${qs}`);
    },
  });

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
      openingStock: '0',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        barcode: form.barcode.trim() || null,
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
        await api.put(`/products/${editing.id}`, payload);
        toast('Product updated.', 'success');
      } else {
        await api.post('/products', payload);
        toast('Product created.', 'success');
      }
      setModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['pos-products'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (p: ProductItem) => {
    try {
      await api.post(`/products/${p.id}/${p.isActive ? 'archive' : 'restore'}`);
      toast(p.isActive ? 'Product archived.' : 'Product restored.', 'success');
      queryClient.invalidateQueries({ queryKey: ['products'] });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.upload<any>('/products/import', file);
      setImportResult(res);
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast(`Imported ${res.imported} of ${res.totalRows} products.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Import failed.', 'error');
    }
    e.target.value = '';
  };

  const addCategory = async () => {
    if (!newCatName.trim()) return;
    await api.post('/products/categories', { name: newCatName.trim() });
    setNewCatName('');
    queryClient.invalidateQueries({ queryKey: ['product-meta'] });
    toast('Category added.', 'success');
  };

  const addBrand = async () => {
    if (!newBrandName.trim()) return;
    await api.post('/products/brands', { name: newBrandName.trim() });
    setNewBrandName('');
    queryClient.invalidateQueries({ queryKey: ['product-meta'] });
    toast('Brand added.', 'success');
  };

  const fBarcode = fieldRule('product', 'barcode');
  const fHsn = fieldRule('product', 'hsnCode');
  const fCat = fieldRule('product', 'categoryId');
  const fBrand = fieldRule('product', 'brandId');
  const fWs = fieldRule('product', 'wholesalePrice');

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      <PageHeader
        title={t('products.title')}
        subtitle="Manage SKUs, barcodes, GST rates, retail/wholesale pricing & bulk CSV/Excel imports."
        actions={
          <>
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
                <Plus className="w-4 h-4" /> {t('products.addProduct')}
              </Button>
            )}
          </>
        }
      />

      <Card className="p-3.5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, SKU, barcode, HSN..." className="pl-9" />
        </div>
        <Select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}>
          <option value="">All Categories</option>
          {(metaQuery.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="active">Active Only</option>
          <option value="archived">Archived Only</option>
          <option value="all">All Products</option>
        </Select>
      </Card>

      <Card className="overflow-hidden">
        {isLoading ? (
          <LoadingSpinner />
        ) : !data?.items.length ? (
          <EmptyState icon={<Package className="w-6 h-6" />} title={t('common.noData')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-xs text-ink-muted border-b border-borderc">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Product</th>
                  <th className="text-left px-4 py-3 font-semibold">SKU / Barcode</th>
                  <th className="text-left px-4 py-3 font-semibold">Category</th>
                  <th className="text-right px-4 py-3 font-semibold">Selling</th>
                  <th className="text-right px-4 py-3 font-semibold">MRP</th>
                  <th className="text-right px-4 py-3 font-semibold">GST</th>
                  <th className="text-right px-4 py-3 font-semibold">Stock</th>
                  <th className="text-right px-4 py-3 font-semibold">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderc/60">
                {data.items.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-muted/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{p.name}</div>
                      <div className="text-[11px] text-ink-muted">{p.brand?.name || '-'} {p.hsnCode ? `• HSN ${p.hsnCode}` : ''}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs">{p.sku}</div>
                      {p.barcode && <div className="font-mono text-[11px] text-ink-muted">{p.barcode}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{p.category?.name || '-'}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{formatCurrency(p.sellingPrice, sym)}</td>
                    <td className="px-4 py-3 text-right text-xs text-ink-muted tabular-nums">{formatCurrency(p.mrp, sym)}</td>
                    <td className="px-4 py-3 text-right text-xs">{p.gstRate}%</td>
                    <td className="px-4 py-3 text-right">
                      <Badge tone={p.stockOnHand <= 0 ? 'red' : p.isLowStock ? 'amber' : 'green'}>
                        {p.stockOnHand} {p.unit.code}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" title="View Barcode" onClick={() => setBarcodeModal({ name: p.name, code: p.barcode || p.sku })}>
                        <QrCode className="w-4 h-4" />
                      </Button>
                      {can('products.edit') && (
                        <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
                          <Edit2 className="w-4 h-4" />
                        </Button>
                      )}
                      {can('products.archive') && (
                        <Button size="sm" variant="ghost" onClick={() => toggleArchive(p)}>
                          {p.isActive ? <Archive className="w-4 h-4 text-amber-600" /> : <RotateCcw className="w-4 h-4 text-emerald-600" />}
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

      {/* Add/Edit Product Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit: ${editing.name}` : t('products.addProduct')} size="lg">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <Field label="Product Name" required>
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t('products.sku')} required>
            <Input required value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
          </Field>
          {fBarcode.visible && (
            <Field label={t('products.barcode')} required={fBarcode.required}>
              <Input required={fBarcode.required} value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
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
            <Field label={t('products.hsn')} required={fHsn.required}>
              <Input required={fHsn.required} value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} />
            </Field>
          )}
          <Field label="Purchase Price" required>
            <Input type="number" step="0.01" min="0" required value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} />
          </Field>
          <Field label={t('products.sellingPrice')} required>
            <Input type="number" step="0.01" min="0" required value={form.sellingPrice} onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })} />
          </Field>
          <Field label={t('products.mrp')} required>
            <Input type="number" step="0.01" min="0" required value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} />
          </Field>
          {fWs.visible && (
            <Field label="Wholesale Price" required={fWs.required}>
              <Input type="number" step="0.01" min="0" required={fWs.required} value={form.wholesalePrice} onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })} />
            </Field>
          )}
          <Field label={t('products.gstRate')}>
            <Select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: e.target.value })}>
              {['0', '5', '12', '18', '28'].map((r) => <option key={r} value={r}>{r}% GST</option>)}
            </Select>
          </Field>
          <Field label="Min Stock Alert">
            <Input type="number" step="0.01" min="0" value={form.minStockLevel} onChange={(e) => setForm({ ...form, minStockLevel: e.target.value })} />
          </Field>
          <Field label="Reorder Level">
            <Input type="number" step="0.01" min="0" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
          </Field>
          {!editing && (
            <Field label="Opening Stock (Current Branch)">
              <Input type="number" step="0.01" min="0" value={form.openingStock} onChange={(e) => setForm({ ...form, openingStock: e.target.value })} />
            </Field>
          )}
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-6 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.taxInclusive} onChange={(e) => setForm({ ...form, taxInclusive: e.target.checked })} className="accent-primary" />
              <span>Selling price is GST inclusive</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.isFrequentlySold} onChange={(e) => setForm({ ...form, isFrequentlySold: e.target.checked })} className="accent-primary" />
              <span>Show in POS Frequent Items shortcut</span>
            </label>
          </div>
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-3 border-t border-borderc">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={saving}>{t('common.save')}</Button>
          </div>
        </form>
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
            Columns supported: <code>SKU, Barcode, Name, Category, Brand, Unit, HSN, PurchasePrice, SellingPrice, MRP, WholesalePrice, GSTRate, TaxInclusive, OpeningStock</code>. Duplicates are automatically rejected.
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
            <ul className="max-h-48 overflow-y-auto text-xs divide-y divide-borderc/60">
              {(metaQuery.data?.categories ?? []).map((c) => <li key={c.id} className="py-1.5">{c.name}</li>)}
            </ul>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-ink-muted">Brands</p>
            <div className="flex gap-1.5">
              <Input value={newBrandName} onChange={(e) => setNewBrandName(e.target.value)} placeholder="New brand" />
              <Button size="sm" onClick={addBrand}>Add</Button>
            </div>
            <ul className="max-h-48 overflow-y-auto text-xs divide-y divide-borderc/60">
              {(metaQuery.data?.brands ?? []).map((b) => <li key={b.id} className="py-1.5">{b.name}</li>)}
            </ul>
          </div>
        </div>
      </Modal>
    </div>
  );
}
