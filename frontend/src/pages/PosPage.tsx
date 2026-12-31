import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  PauseCircle,
  PlayCircle,
  UserPlus,
  ShoppingCart,
  CreditCard,
  Banknote,
  Smartphone,
  Printer,
  Mail,
  MessageCircle,
  CheckCircle2,
  Zap,
  Calculator,
  ScanBarcode,
  RefreshCw,
  Camera,
  CloudOff,
  WifiOff,
  FileText,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { previewCartTotals, type CartLine } from '../lib/billingCalc';
import { cn, formatCurrency, generateIdempotencyKey, useDebouncedValue } from '../lib/utils';
import {
  cacheCustomers,
  cacheProductsForBranch,
  getCachedCustomers,
  getCachedProductsForBranch,
  removePendingBill,
  savePendingBill,
} from '../lib/offlineDb';
import { useOnlineSync } from '../lib/offlineSync';
const CameraScannerModal = lazy(() =>
  import('../components/CameraScannerModal').then((m) => ({ default: m.CameraScannerModal }))
);
import type { CustomerItem, DiscountType, ProductItem } from '../types';
import { Button, Badge, Card, Input, Select, Modal, Field } from '../components/ui';

interface CounterInfo {
  id: string;
  code: string;
  name: string;
  sessions: Array<{ id: string; status: string; openingFloat: string; user: { name: string } }>;
}

interface HeldBillRecord {
  id: string;
  holdCode: string;
  customerId?: string | null;
  customer?: { id: string; name: string; phone: string } | null;
  saleType: 'RETAIL' | 'WHOLESALE';
  itemsJson: CartLine[];
  billDiscountType: DiscountType;
  billDiscountValue: string;
  isInterState: boolean;
  notes: string;
  createdAt: string;
}

export function PosPage() {
  const { user, activeConfig, t, can, toast } = useApp();
  const queryClient = useQueryClient();
  const rules = activeConfig?.billingRules;
  const sym = rules?.currencySymbol || '₹';
  const branchId = user?.activeBranchId || user?.branchId || '';

  const searchRef = useRef<HTMLInputElement>(null);
  const inFlightCheckoutRef = useRef(false);

  const { isOnline, pendingBills, pendingCount, syncing, refreshQueue, syncNow } = useOnlineSync((count) => {
    toast(`Synced ${count} offline bill${count > 1 ? 's' : ''} cleanly!`, 'success');
    queryClient.invalidateQueries({ queryKey: ['pos-products'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  });

  // Catalog filters
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 160);
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [frequentOnly, setFrequentOnly] = useState<boolean>(false);
  const [offlineProducts, setOfflineProducts] = useState<ProductItem[]>([]);
  const [offlineCustomers, setOfflineCustomers] = useState<CustomerItem[]>([]);

  // Active Bill State
  const [idempotencyKey, setIdempotencyKey] = useState<string>(generateIdempotencyKey);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>('');
  const [saleType, setSaleType] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [taxInclusive, setTaxInclusive] = useState<boolean>(rules?.taxInclusiveDefault ?? true);
  const [isInterState, setIsInterState] = useState<boolean>(false);
  const [billDiscountType, setBillDiscountType] = useState<DiscountType>('NONE');
  const [billDiscountValue, setBillDiscountValue] = useState<number>(0);
  const [loyaltyRedeem, setLoyaltyRedeem] = useState<number>(0);
  const [heldBillId, setHeldBillId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [invoiceDesc, setInvoiceDesc] = useState('');
  const [invoiceTerms, setInvoiceTerms] = useState(rules?.returnPolicy ?? '');
  const [invoicePayInstr, setInvoicePayInstr] = useState(rules?.paymentInstructions ?? '');
  const [invoiceFooter, setInvoiceFooter] = useState(rules?.invoiceFooter ?? '');
  const [sendEmailOnSale, setSendEmailOnSale] = useState<boolean>(Boolean(rules?.autoEmailInvoice));

  // UI Modals
  const [scannerOpen, setScannerOpen] = useState(false);
  const [syncQueueOpen, setSyncQueueOpen] = useState(false);
  const [offlineReceipt, setOfflineReceipt] = useState<any | null>(null);
  const [heldOpen, setHeldOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [counterOpen, setCounterOpen] = useState(false);
  const [selectedCounterId, setSelectedCounterId] = useState<string>('');
  const [openingFloat, setOpeningFloat] = useState<string>('0');
  const [closingActual, setClosingActual] = useState<string>('0');
  const [variantPickProduct, setVariantPickProduct] = useState<ProductItem | null>(null);
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  // Payment Modal State
  const [paymentRows, setPaymentRows] = useState<Array<{ method: string; amount: string; referenceNo: string }>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [completedInvoice, setCompletedInvoice] = useState<any | null>(null);
  const [shareEmail, setShareEmail] = useState('');

  // Queries
  const metaQuery = useQuery({
    queryKey: ['product-meta'],
    queryFn: () => api.get<{ categories: Array<{ id: string; name: string; parentId: string | null }> }>('/products/meta'),
  });

  const productsQuery = useQuery({
    queryKey: ['pos-products', branchId, debouncedSearch, selectedCategory, frequentOnly],
    queryFn: () => {
      const qs = new URLSearchParams({
        branchId,
        limit: '48',
        status: 'active',
        ...(debouncedSearch ? { q: debouncedSearch } : {}),
        ...(selectedCategory ? { categoryId: selectedCategory } : {}),
        ...(frequentOnly ? { frequent: 'true' } : {}),
      });
      return api.get<{ items: ProductItem[] }>(`/products?${qs}`);
    },
    enabled: !!branchId,
  });

  const customersQuery = useQuery({
    queryKey: ['pos-customers'],
    queryFn: () => api.get<{ items: CustomerItem[] }>('/parties/customers?limit=100'),
  });

  const countersQuery = useQuery({
    queryKey: ['pos-counters', branchId],
    queryFn: () => api.get<CounterInfo[]>(`/pos/counters?branchId=${branchId}`),
    enabled: !!branchId,
  });

  const heldQuery = useQuery({
    queryKey: ['held-bills', branchId],
    queryFn: () => api.get<HeldBillRecord[]>(`/pos/held-bills?branchId=${branchId}`),
    enabled: !!branchId && can('pos.hold'),
  });

  const activeCounter = countersQuery.data?.find((c) => c.id === selectedCounterId) ?? countersQuery.data?.[0];
  const openSession = activeCounter?.sessions?.[0] ?? null;

  useEffect(() => {
    if (!selectedCounterId && countersQuery.data?.[0]?.id) {
      setSelectedCounterId(countersQuery.data[0].id);
    }
  }, [countersQuery.data, selectedCounterId]);

  // Cache online products & customers into IndexedDB for offline billing
  useEffect(() => {
    if (productsQuery.data?.items?.length && branchId) {
      cacheProductsForBranch(branchId, productsQuery.data.items);
      setOfflineProducts(productsQuery.data.items);
    } else if (branchId) {
      getCachedProductsForBranch(branchId).then(setOfflineProducts);
    }
  }, [productsQuery.data, branchId]);

  useEffect(() => {
    if (customersQuery.data?.items?.length) {
      cacheCustomers(customersQuery.data.items);
      setOfflineCustomers(customersQuery.data.items);
    } else {
      getCachedCustomers().then(setOfflineCustomers);
    }
  }, [customersQuery.data]);

  const effectiveCustomers = customersQuery.data?.items?.length ? customersQuery.data.items : offlineCustomers;

  const selectedCustomer = useMemo(
    () => effectiveCustomers.find((c) => c.id === customerId) ?? null,
    [effectiveCustomers, customerId]
  );

  // Sync cart unit prices when switching Retail <-> Wholesale
  useEffect(() => {
    setCart((prev) =>
      prev.map((line) => ({
        ...line,
        unitPrice: saleType === 'WHOLESALE' && line.wholesalePrice > 0 ? line.wholesalePrice : line.retailPrice,
      }))
    );
  }, [saleType]);

  // Decimal-safe live totals preview
  const totals = useMemo(() => {
    const loyDisc = loyaltyRedeem * (rules?.loyaltyPointValue ?? 1);
    return previewCartTotals({
      lines: cart,
      taxInclusive,
      isInterState,
      billDiscountType,
      billDiscountValue,
      loyaltyDiscount: loyDisc,
      roundingMode: rules?.roundingMode ?? 'NEAREST_RUPEE',
    });
  }, [cart, taxInclusive, isInterState, billDiscountType, billDiscountValue, loyaltyRedeem, rules]);

  const resetBill = useCallback(() => {
    setCart([]);
    setCustomerId('');
    setSaleType('RETAIL');
    setBillDiscountType('NONE');
    setBillDiscountValue(0);
    setLoyaltyRedeem(0);
    setIsInterState(false);
    setHeldBillId(null);
    setNotes('');
    setInvoiceDesc('');
    setInvoiceTerms(rules?.returnPolicy ?? '');
    setInvoicePayInstr(rules?.paymentInstructions ?? '');
    setInvoiceFooter(rules?.invoiceFooter ?? '');
    setSendEmailOnSale(Boolean(rules?.autoEmailInvoice));
    setOfflineReceipt(null);
    setIdempotencyKey(generateIdempotencyKey());
    setCheckoutOpen(false);
    setCompletedInvoice(null);
    setSearch('');
    setTimeout(() => searchRef.current?.focus(), 40);
  }, []);

  const addProductToCart = useCallback(
    (product: ProductItem, variant?: ProductItem['variants'][number]) => {
      const stock = variant ? variant.stockOnHand : product.stockOnHand;
      const allowNeg = rules?.allowNegativeStock ?? false;
      const key = `${product.id}::${variant?.id ?? 'BASE'}`;

      if (!allowNeg && stock <= 0) {
        toast(`${product.name} is out of stock.`, 'error');
        return;
      }

      setCart((prev) => {
        const idx = prev.findIndex((l) => l.key === key);
        if (idx >= 0) {
          const existing = prev[idx];
          const nextQty = existing.quantity + 1;
          if (!allowNeg && nextQty > stock) {
            toast(`Only ${stock} ${product.unit.code} available in stock.`, 'error');
            return prev;
          }
          const copy = [...prev];
          copy[idx] = { ...existing, quantity: nextQty };
          return copy;
        }
        const retailPrice = variant ? variant.sellingPrice : product.sellingPrice;
        const wholesalePrice = variant ? (variant.wholesalePrice || retailPrice) : (product.wholesalePrice || retailPrice);
        return [
          ...prev,
          {
            key,
            productId: product.id,
            variantId: variant?.id ?? null,
            productName: variant ? `${product.name} - ${variant.name}` : product.name,
            sku: variant ? variant.sku : product.sku,
            unitCode: product.unit.code,
            allowDecimalQty: product.unit.allowDecimalQty,
            quantity: 1,
            unitPrice: saleType === 'WHOLESALE' && wholesalePrice > 0 ? wholesalePrice : retailPrice,
            retailPrice,
            wholesalePrice,
            mrp: variant ? variant.mrp : product.mrp,
            gstRate: product.gstRate,
            stockOnHand: stock,
            discountType: 'NONE',
            discountValue: 0,
          },
        ];
      });
    },
    [rules?.allowNegativeStock, saleType, toast]
  );

  // Barcode Scanner / Enter key exact lookup (with subtle audio beep + continuous auto-refocus)
  const playBeep = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 1046;
      gain.gain.value = 0.06;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close().catch(() => {}); }, 65);
    } catch {
      // audio optional
    }
  };

  const lookupAndAddBarcode = useCallback(
    async (rawCode: string): Promise<{ matched: boolean; label: string }> => {
      const q = rawCode.trim();
      if (!q) return { matched: false, label: 'Empty barcode' };

      // 1. Offline IndexedDB lookup if offline
      if (!navigator.onLine) {
        const cached = await getCachedProductsForBranch(branchId);
        const found = cached.find(
          (p) =>
            p.barcode === q ||
            p.sku.toLowerCase() === q.toLowerCase() ||
            p.variants?.some((v) => v.barcode === q || v.sku.toLowerCase() === q.toLowerCase())
        );
        if (!found) {
          toast(`Barcode "${q}" not found in offline cache.`, 'error');
          return { matched: false, label: 'Not found in offline cache' };
        }
        const vMatch = found.variants?.find((v) => v.barcode === q || v.sku.toLowerCase() === q.toLowerCase());
        addProductToCart(found, vMatch);
        playBeep();
        return { matched: true, label: `${vMatch ? `${found.name} (${vMatch.name})` : found.name} — ${formatCurrency(vMatch ? vMatch.sellingPrice : found.sellingPrice, sym)}` };
      }

      // 2. Online exact API lookup (USB or Camera scanner)
      try {
        const results = await api.get<Array<ProductItem & { exactMatch?: boolean }>>(
          `/products/lookup?branchId=${branchId}&q=${encodeURIComponent(q)}`
        );
        if (!results.length) {
          toast(`No product found for barcode "${q}".`, 'error');
          return { matched: false, label: 'Product not found in inventory' };
        }
        const match = results[0];
        const exactVar = match.variants?.find(
          (v: any) => v.barcode === q || v.sku.toLowerCase() === q.toLowerCase()
        );
        addProductToCart(match, exactVar);
        playBeep();
        const dispName = exactVar ? `${match.name} (${exactVar.name})` : match.name;
        const dispPrice = exactVar ? exactVar.sellingPrice : match.sellingPrice;
        toast(`Added ${dispName}`, 'success');
        return { matched: true, label: `${dispName} — ${formatCurrency(dispPrice, sym)}` };
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Barcode lookup failed';
        toast(msg, 'error');
        return { matched: false, label: msg };
      }
    },
    [branchId, addProductToCart, sym, toast]
  );

  const handleBarcodeEnter = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = search.trim();
    if (!q) return;
    await lookupAndAddBarcode(q);
    setSearch('');
    searchRef.current?.focus();
  };

  const openCheckoutModal = useCallback(() => {
    if (!cart.length) {
      toast('Add at least one product before checkout.', 'error');
      return;
    }
    const defaultMethod = rules?.paymentMethods?.find((m) => m.enabled)?.code ?? 'CASH';
    setPaymentRows([{ method: defaultMethod, amount: totals.grandTotal.toFixed(2), referenceNo: '' }]);
    setCheckoutOpen(true);
  }, [cart.length, rules?.paymentMethods, totals.grandTotal, toast]);

  // Global keyboard shortcuts (F1 New Bill, F2 Search, F4 Hold, F9 Checkout)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        resetBill();
      } else if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (!checkoutOpen && !completedInvoice) openCheckoutModal();
      } else if (e.key === 'F4') {
        e.preventDefault();
        setHeldOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resetBill, openCheckoutModal, checkoutOpen, completedInvoice]);

  const updateLineQty = (key: string, nextVal: number) => {
    if (nextVal <= 0 || Number.isNaN(nextVal)) {
      setCart((prev) => prev.filter((l) => l.key !== key));
      return;
    }
    const allowNeg = rules?.allowNegativeStock ?? false;
    setCart((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const cleanQty = l.allowDecimalQty ? Math.round(nextVal * 1000) / 1000 : Math.floor(nextVal);
        if (!allowNeg && cleanQty > l.stockOnHand) {
          toast(`Max available stock: ${l.stockOnHand} ${l.unitCode}`, 'error');
          return l;
        }
        return { ...l, quantity: Math.max(l.allowDecimalQty ? 0.001 : 1, cleanQty) };
      })
    );
  };

  const handleHoldBill = async () => {
    if (!cart.length) return;
    try {
      await api.post('/pos/held-bills', {
        branchId,
        counterId: activeCounter?.id ?? null,
        customerId: customerId || null,
        saleType,
        itemsJson: cart,
        billDiscountType,
        billDiscountValue,
        isInterState,
        notes,
      });
      await queryClient.invalidateQueries({ queryKey: ['held-bills', branchId] });
      toast('Bill placed on hold.', 'success');
      resetBill();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to hold bill.', 'error');
    }
  };

  const resumeHeldBill = (hb: HeldBillRecord) => {
    setCart(hb.itemsJson);
    setCustomerId(hb.customerId || '');
    setSaleType(hb.saleType);
    setBillDiscountType(hb.billDiscountType);
    setBillDiscountValue(Number(hb.billDiscountValue) || 0);
    setIsInterState(hb.isInterState);
    setNotes(hb.notes || '');
    setHeldBillId(hb.id);
    setIdempotencyKey(generateIdempotencyKey());
    setHeldOpen(false);
    toast(`Resumed ${hb.holdCode}`, 'info');
  };

  const deleteHeldBill = async (id: string) => {
    await api.delete(`/pos/held-bills/${id}`);
    queryClient.invalidateQueries({ queryKey: ['held-bills', branchId] });
  };

  const paymentTendered = paymentRows.reduce((acc, r) => acc + (Number(r.amount) || 0), 0);
  const changeDue = Math.max(0, paymentTendered - totals.grandTotal);
  const enabledPaymentMethods = (rules?.paymentMethods ?? []).filter((m) => m.enabled);

  const handleCompleteSale = async () => {
    if (inFlightCheckoutRef.current) return;
    const validPayments = paymentRows
      .filter((r) => Number(r.amount) > 0)
      .map((r) => ({ method: r.method, amount: Number(r.amount), referenceNo: r.referenceNo }));

    if (!validPayments.length) {
      toast('Enter a payment amount.', 'error');
      return;
    }
    if (paymentTendered < totals.grandTotal) {
      toast(`Payment short by ${formatCurrency(totals.grandTotal - paymentTendered, sym)}`, 'error');
      return;
    }

    const checkoutPayload = {
      idempotencyKey,
      branchId,
      counterId: activeCounter?.id ?? null,
      counterSessionId: openSession?.id ?? null,
      customerId: customerId || null,
      heldBillId,
      saleType,
      isInterState,
      taxInclusive,
      billDiscountType,
      billDiscountValue,
      loyaltyPointsToRedeem: loyaltyRedeem,
      description: invoiceDesc,
      notes,
      termsAndConditions: invoiceTerms,
      paymentInstructions: invoicePayInstr,
      footerMessage: invoiceFooter,
      sendEmailInvoice: sendEmailOnSale,
      items: cart.map((l) => ({
        productId: l.productId,
        variantId: l.variantId ?? null,
        quantity: l.quantity,
        discountType: l.discountType,
        discountValue: l.discountValue,
        ...(can('pos.edit_price') ? { overrideUnitPrice: l.unitPrice } : {}),
      })),
      payments: validPayments,
    };

    // Offline-first fallback: store securely in IndexedDB & auto-sync when online
    if (!navigator.onLine) {
      const tempNo = `OFF-${Date.now().toString().slice(-6)}`;
      const offlinePreview = {
        tempInvoiceNumber: tempNo,
        createdAt: new Date().toISOString(),
        customerName: selectedCustomer?.name || 'Walk-in Customer',
        items: cart.map((l) => ({
          productName: l.productName,
          qty: l.quantity,
          unitPrice: l.unitPrice,
          gstRate: l.gstRate,
          lineTotal: totals.lineTotals[l.key]?.total ?? l.quantity * l.unitPrice,
        })),
        subtotal: totals.subtotal,
        taxTotal: totals.taxTotal,
        discountTotal: totals.itemDiscountTotal + totals.billDiscountAmount,
        grandTotal: totals.grandTotal,
        description: invoiceDesc,
        notes,
        termsAndConditions: invoiceTerms,
        paymentInstructions: invoicePayInstr,
        footerMessage: invoiceFooter,
      };
      await savePendingBill({
        idempotencyKey,
        branchId,
        payload: checkoutPayload,
        preview: offlinePreview,
        syncStatus: 'PENDING',
        createdAt: new Date().toISOString(),
      });
      await refreshQueue();
      setCheckoutOpen(false);
      setOfflineReceipt(offlinePreview);
      toast(`Saved offline (${tempNo}). Will sync automatically when back online.`, 'info');
      return;
    }

    inFlightCheckoutRef.current = true;
    setSubmitting(true);
    try {
      const res = await api.post<{ invoice: any; idempotentReplay: boolean; emailDelivery?: { status: string; recipient?: string } | null }>(
        '/pos/checkout',
        checkoutPayload
      );

      setCheckoutOpen(false);
      setCompletedInvoice(res.invoice);
      setShareEmail(res.invoice.customer?.email || '');
      queryClient.invalidateQueries({ queryKey: ['pos-products'] });
      queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast(
        res.idempotentReplay
          ? `Recovered existing invoice ${res.invoice.invoiceNumber} (duplicate prevented).`
          : res.emailDelivery?.status === 'SENT'
            ? `Invoice ${res.invoice.invoiceNumber} completed & emailed to ${res.emailDelivery.recipient}!`
            : `Invoice ${res.invoice.invoiceNumber} completed!`,
        'success'
      );
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Checkout failed.', 'error');
    } finally {
      inFlightCheckoutRef.current = false;
      setSubmitting(false);
    }
  };

  const handleOpenCounter = async () => {
    if (!activeCounter) return;
    try {
      await api.post('/pos/counters/open', {
        counterId: activeCounter.id,
        openingFloat: Number(openingFloat) || 0,
      });
      await queryClient.invalidateQueries({ queryKey: ['pos-counters', branchId] });
      toast('Counter session opened.', 'success');
      setCounterOpen(false);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to open counter.', 'error');
    }
  };

  const handleCloseCounter = async () => {
    if (!openSession) return;
    try {
      const closed = await api.post<{ variance: string; closingCashExpected: string }>(
        `/pos/counters/${openSession.id}/close`,
        { closingCashActual: Number(closingActual) || 0 }
      );
      await queryClient.invalidateQueries({ queryKey: ['pos-counters', branchId] });
      toast(`Counter closed. Expected: ${sym}${closed.closingCashExpected}, Variance: ${sym}${closed.variance}`, 'success');
      setCounterOpen(false);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to close counter.', 'error');
    }
  };

  const handleQuickCustomer = async () => {
    if (!newCustName.trim()) return;
    try {
      const c = await api.post<CustomerItem>('/parties/customers', { name: newCustName.trim(), phone: newCustPhone.trim() });
      await queryClient.invalidateQueries({ queryKey: ['pos-customers'] });
      setCustomerId(c.id);
      setNewCustName('');
      setNewCustPhone('');
      setQuickCustOpen(false);
      toast(`Customer ${c.name} added.`, 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Failed to add customer.', 'error');
    }
  };

  const handleShareWhatsApp = async (invId: string) => {
    try {
      const res = await api.get<{ url: string }>(`/pos/invoices/${invId}/whatsapp-link`);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not build WhatsApp link.', 'error');
    }
  };

  const handleShareEmail = async (invId: string) => {
    if (!shareEmail.trim()) {
      toast('Enter recipient email address.', 'error');
      return;
    }
    try {
      const res = await api.post<{ delivered: boolean; mode: string }>(`/pos/invoices/${invId}/share-email`, {
        email: shareEmail.trim(),
      });
      toast(res.delivered ? `Invoice sent (${res.mode}).` : 'SMTP not configured; logged for review.', res.delivered ? 'success' : 'info');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Email failed.', 'error');
    }
  };

  const rootCategories = (metaQuery.data?.categories ?? []).filter((c) => !c.parentId);
  const products = useMemo(() => {
    if (productsQuery.data?.items?.length) return productsQuery.data.items;
    if (!isOnline || productsQuery.isError) {
      const qLower = debouncedSearch.trim().toLowerCase();
      return offlineProducts.filter((p) => {
        if (selectedCategory && p.categoryId !== selectedCategory) return false;
        if (frequentOnly && !p.isFrequentlySold) return false;
        if (!qLower) return true;
        return p.name.toLowerCase().includes(qLower) || p.sku.toLowerCase().includes(qLower) || (p.barcode || '').includes(qLower);
      });
    }
    return [];
  }, [productsQuery.data, productsQuery.isError, isOnline, offlineProducts, debouncedSearch, selectedCategory, frequentOnly]);

  return (
    <div className="h-[calc(100vh-4.75rem)] flex flex-col gap-2.5">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button
          variant="accent"
          size="lg"
          onClick={resetBill}
          className="px-5 py-2.5 text-sm sm:text-base font-extrabold tracking-wide shadow-md touch-target"
        >
          <Plus className="w-5 h-5" />
          <span>{t('pos.newBill')}</span>
          <kbd className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-black/15">F1</kbd>
        </Button>

        <div className="relative flex-1 min-w-[200px] flex items-center gap-1.5">
          <div className="relative flex-1">
            <ScanBarcode className="w-4 h-4 text-primary absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleBarcodeEnter}
              placeholder={t('pos.searchPlaceholder')}
              className="w-full h-11 pl-10 pr-9 rounded-[var(--app-radius)] border-2 border-primary/40 bg-surface-elevated text-sm text-ink placeholder:text-ink-muted focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none shadow-sm"
            />
            <Search className="w-4 h-4 text-ink-muted absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          <Button
            type="button"
            variant="primary"
            size="md"
            title="Scan Barcode with Camera"
            aria-label="Open camera barcode scanner"
            onClick={() => setScannerOpen(true)}
            className="h-11 px-3 shrink-0 touch-target"
          >
            <Camera className="w-5 h-5" />
            <span className="hidden md:inline text-xs font-bold">Scan</span>
          </Button>
        </div>

        {(pendingCount > 0 || !isOnline) && (
          <Button
            variant="secondary"
            size="md"
            onClick={() => setSyncQueueOpen(true)}
            className="h-11 touch-target border-amber-500/40"
          >
            {!isOnline ? <WifiOff className="w-4 h-4 text-rose-500" /> : <CloudOff className="w-4 h-4 text-amber-500" />}
            <Badge tone={!isOnline ? 'red' : 'amber'}>{pendingCount}</Badge>
          </Button>
        )}

        {can('pos.hold') && (
          <Button variant="secondary" size="md" onClick={() => setHeldOpen(true)} className="h-11 touch-target">
            <PlayCircle className="w-4 h-4 text-amber-600" />
            <span className="hidden sm:inline">{t('pos.heldBills')}</span>
            <Badge tone="amber">{heldQuery.data?.length ?? 0}</Badge>
          </Button>
        )}

        {can('pos.counter.manage') && (
          <Button variant="secondary" size="md" onClick={() => setCounterOpen(true)} className="h-11 touch-target">
            <Calculator className="w-4 h-4 text-primary" />
            <span className="hidden md:inline">{activeCounter?.code || 'Counter'}</span>
            <Badge tone={openSession ? 'green' : 'slate'}>{openSession ? 'OPEN' : 'CLOSED'}</Badge>
          </Button>
        )}
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* LEFT: Product Catalog Grid */}
        <div className="lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 gap-2">
          {/* Category & Frequent Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0">
            <button
              onClick={() => {
                setSelectedCategory('');
                setFrequentOnly(false);
              }}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition touch-target',
                !selectedCategory && !frequentOnly
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface-elevated border-borderc text-ink-muted hover:text-ink'
              )}
            >
              {t('pos.allCategories')}
            </button>
            <button
              onClick={() => {
                setFrequentOnly((v) => !v);
                setSelectedCategory('');
              }}
              className={cn(
                'inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition touch-target',
                frequentOnly
                  ? 'bg-accent text-accent-foreground border-accent'
                  : 'bg-surface-elevated border-borderc text-ink-muted hover:text-ink'
              )}
            >
              <Zap className="w-3.5 h-3.5" />
              {t('pos.frequentItems')}
            </button>
            {rootCategories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  setSelectedCategory(cat.id);
                  setFrequentOnly(false);
                }}
                className={cn(
                  'px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition touch-target',
                  selectedCategory === cat.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-surface-elevated border-borderc text-ink-muted hover:text-ink'
                )}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Clickable Touch Product Cards */}
          <div className="flex-1 overflow-y-auto pr-1">
            {productsQuery.isLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-32 rounded-xl bg-surface-muted animate-pulse" />
                ))}
              </div>
            ) : !products.length ? (
              <Card className="p-10 text-center space-y-1 text-sm text-ink-muted">
                <p className="font-semibold text-ink">No matching products found.</p>
                <p className="text-xs">Add products in the Products module to start billing.</p>
              </Card>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {products.map((p) => {
                  const displayPrice = saleType === 'WHOLESALE' && p.wholesalePrice > 0 ? p.wholesalePrice : p.sellingPrice;
                  const outOfStock = p.stockOnHand <= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => (p.variants?.length ? setVariantPickProduct(p) : addProductToCart(p))}
                      className={cn(
                        'text-left p-3 rounded-[var(--app-radius)] border bg-surface-elevated hover:border-primary hover:shadow-md transition-all flex flex-col justify-between min-h-[118px] active:scale-[0.98]',
                        outOfStock ? 'border-rose-300/60 opacity-65' : 'border-borderc'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[10px] font-mono text-ink-muted truncate">{p.sku}</span>
                        <Badge tone={outOfStock ? 'red' : p.stockOnHand <= p.reorderLevel ? 'amber' : 'green'} className="px-1.5 py-0 text-[10px]">
                          {outOfStock ? '0' : p.stockOnHand} {p.unit.code}
                        </Badge>
                      </div>
                      {p.imageUrl && (
                        <div className="h-14 w-full my-1 rounded-lg bg-white border border-borderc/60 flex items-center justify-center p-1 overflow-hidden">
                          <img src={p.imageUrl} alt={p.name} className="max-h-full max-w-full object-contain" />
                        </div>
                      )}
                      <p className="text-sm font-semibold text-ink line-clamp-2 my-1.5 leading-snug">{p.name}</p>
                      <div className="flex items-baseline justify-between gap-1 pt-1 border-t border-borderc/60">
                        <span className="text-base font-extrabold text-primary tabular-nums">
                          {formatCurrency(displayPrice, sym)}
                        </span>
                        <span className="text-[10px] text-ink-muted">
                          {p.gstRate > 0 ? `GST ${p.gstRate}%` : '0%'}
                          {p.variants?.length ? ` • +${p.variants.length}v` : ''}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Active Bill Cart & Summary */}
        <Card className="lg:col-span-5 xl:col-span-4 flex flex-col min-h-0 overflow-hidden border-2 border-primary/20">
          {/* Customer & Mode Selector */}
          <div className="p-2.5 border-b border-borderc bg-surface-muted/40 space-y-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <Select
                aria-label="Customer"
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  setLoyaltyRedeem(0);
                }}
                className="flex-1 h-9 py-1 text-xs"
              >
                <option value="">{t('pos.walkInCustomer')}</option>
                {(effectiveCustomers ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''} {c.loyaltyPoints > 0 ? `• ${c.loyaltyPoints} pts` : ''}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                title="Quick add customer"
                onClick={() => setQuickCustOpen(true)}
                className="p-2 rounded-lg border border-borderc bg-surface-elevated hover:bg-surface-muted text-primary"
              >
                <UserPlus className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="inline-flex rounded-lg border border-borderc overflow-hidden bg-surface-elevated">
                <button
                  type="button"
                  onClick={() => setSaleType('RETAIL')}
                  className={cn('px-2.5 py-1 font-semibold', saleType === 'RETAIL' ? 'bg-primary text-primary-foreground' : 'text-ink-muted')}
                >
                  {t('pos.retail')}
                </button>
                {can('pos.wholesale') && (
                  <button
                    type="button"
                    onClick={() => setSaleType('WHOLESALE')}
                    className={cn('px-2.5 py-1 font-semibold', saleType === 'WHOLESALE' ? 'bg-primary text-primary-foreground' : 'text-ink-muted')}
                  >
                    {t('pos.wholesale')}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-ink-muted">
                  <input type="checkbox" checked={taxInclusive} onChange={(e) => setTaxInclusive(e.target.checked)} className="rounded accent-primary" />
                  <span>Tax Incl.</span>
                </label>
                {rules?.enableInterStateGst && (
                  <label className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-ink-muted">
                    <input type="checkbox" checked={isInterState} onChange={(e) => setIsInterState(e.target.checked)} className="rounded accent-primary" />
                    <span>IGST</span>
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* Cart Items */}
          <div className="flex-1 overflow-y-auto divide-y divide-borderc/60 px-2.5">
            {!cart.length ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 text-ink-muted">
                <ShoppingCart className="w-10 h-10 mb-2 opacity-30" />
                <p className="text-xs font-medium">{t('pos.emptyCart')}</p>
              </div>
            ) : (
              cart.map((line) => {
                const lt = totals.lineTotals[line.key];
                return (
                  <div key={line.key} className="py-2.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-ink leading-tight truncate">{line.productName}</p>
                        <div className="flex items-center gap-1.5 text-[11px] text-ink-muted tabular-nums mt-0.5">
                          {can('pos.edit_price') ? (
                            <label className="inline-flex items-center gap-0.5">
                              <span>{sym}</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={`Unit price for ${line.productName}`}
                                value={line.unitPrice}
                                onChange={(e) => {
                                  const nextPrice = Math.max(0, Number(e.target.value) || 0);
                                  setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, unitPrice: nextPrice } : x)));
                                }}
                                className="w-16 px-1 py-0.5 text-[11px] font-semibold text-ink rounded border border-borderc bg-surface-elevated outline-none focus:border-primary"
                              />
                              <span>/ {line.unitCode}</span>
                            </label>
                          ) : (
                            <span>{formatCurrency(line.unitPrice, sym)} / {line.unitCode}</span>
                          )}
                          <span>• GST {line.gstRate}%</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-bold text-ink tabular-nums">{formatCurrency(lt?.total ?? 0, sym)}</p>
                        {lt?.discount > 0 && <p className="text-[10px] text-emerald-600">-{formatCurrency(lt.discount, sym)}</p>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateLineQty(line.key, line.quantity - (line.allowDecimalQty ? 0.5 : 1))}
                          className="w-8 h-8 rounded-lg border border-borderc bg-surface-muted flex items-center justify-center hover:bg-rose-500/15"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          step={line.allowDecimalQty ? '0.1' : '1'}
                          value={line.quantity}
                          onChange={(e) => updateLineQty(line.key, Number(e.target.value))}
                          className="w-14 h-8 text-center text-xs font-bold tabular-nums border border-borderc rounded-lg bg-surface-elevated outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => updateLineQty(line.key, line.quantity + (line.allowDecimalQty ? 0.5 : 1))}
                          className="w-8 h-8 rounded-lg border border-borderc bg-surface-muted flex items-center justify-center hover:bg-primary/15"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1">
                        {can('pos.discount') && (
                          <div className="flex items-center border border-borderc rounded-lg overflow-hidden bg-surface-elevated">
                            <select
                              aria-label="Item discount type"
                              value={line.discountType}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((x) => (x.key === line.key ? { ...x, discountType: e.target.value as DiscountType } : x))
                                )
                              }
                              className="text-[10px] px-1 py-1 bg-surface-muted outline-none"
                            >
                              <option value="NONE">Disc</option>
                              <option value="PERCENT">%</option>
                              <option value="FLAT">{sym}</option>
                            </select>
                            {line.discountType !== 'NONE' && (
                              <input
                                type="number"
                                min="0"
                                value={line.discountValue}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((x) => (x.key === line.key ? { ...x, discountValue: Number(e.target.value) || 0 } : x))
                                  )
                                }
                                className="w-12 px-1 py-1 text-[11px] text-right outline-none bg-surface-elevated tabular-nums"
                              />
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${line.productName}`}
                          onClick={() => setCart((prev) => prev.filter((x) => x.key !== line.key))}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Totals & Primary Checkout Trigger */}
          <div className="p-3 border-t border-borderc bg-surface-muted/40 space-y-2 shrink-0">
            {can('pos.discount') && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-ink-muted shrink-0">{t('pos.billDiscount')}:</span>
                <select
                  value={billDiscountType}
                  onChange={(e) => setBillDiscountType(e.target.value as DiscountType)}
                  className="px-2 py-1 rounded-lg border border-borderc bg-surface-elevated text-xs"
                >
                  <option value="NONE">None</option>
                  <option value="PERCENT">%</option>
                  <option value="FLAT">{sym} Flat</option>
                </select>
                {billDiscountType !== 'NONE' && (
                  <input
                    type="number"
                    min="0"
                    value={billDiscountValue}
                    onChange={(e) => setBillDiscountValue(Math.max(0, Number(e.target.value) || 0))}
                    className="w-20 px-2 py-1 rounded-lg border border-borderc bg-surface-elevated text-right text-xs tabular-nums"
                  />
                )}
              </div>
            )}

            {selectedCustomer && selectedCustomer.loyaltyPoints > 0 && (
              <div className="flex items-center justify-between gap-2 text-xs bg-amber-500/10 px-2.5 py-1.5 rounded-lg">
                <span className="text-amber-800 dark:text-amber-300 font-medium">
                  Redeem pts ({selectedCustomer.loyaltyPoints} avail.)
                </span>
                <input
                  type="number"
                  min={0}
                  max={selectedCustomer.loyaltyPoints}
                  value={loyaltyRedeem}
                  onChange={(e) => setLoyaltyRedeem(Math.min(selectedCustomer.loyaltyPoints, Math.max(0, Number(e.target.value) || 0)))}
                  className="w-16 px-2 py-0.5 rounded border border-amber-400/50 bg-surface-elevated text-right tabular-nums"
                />
              </div>
            )}

            <div className="space-y-0.5 text-xs tabular-nums">
              <div className="flex justify-between text-ink-muted">
                <span>{t('pos.subtotal')}</span>
                <span>{formatCurrency(totals.subtotal, sym)}</span>
              </div>
              {totals.itemDiscountTotal + totals.billDiscountAmount + totals.loyaltyDiscount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Discounts</span>
                  <span>-{formatCurrency(totals.itemDiscountTotal + totals.billDiscountAmount + totals.loyaltyDiscount, sym)}</span>
                </div>
              )}
              <div className="flex justify-between text-ink-muted">
                <span>{t('pos.taxableAmount')}</span>
                <span>{formatCurrency(totals.taxableAmount, sym)}</span>
              </div>
              {isInterState ? (
                <div className="flex justify-between text-ink-muted">
                  <span>{t('pos.igst')}</span>
                  <span>{formatCurrency(totals.igstAmount, sym)}</span>
                </div>
              ) : (
                <div className="flex justify-between text-ink-muted">
                  <span>CGST + SGST</span>
                  <span>{formatCurrency(totals.cgstAmount + totals.sgstAmount, sym)}</span>
                </div>
              )}
              {totals.roundingAdjustment !== 0 && (
                <div className="flex justify-between text-ink-muted">
                  <span>{t('pos.rounding')}</span>
                  <span>{totals.roundingAdjustment > 0 ? '+' : ''}{formatCurrency(totals.roundingAdjustment, sym)}</span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-1.5 mt-1 border-t border-borderc">
                <span className="text-sm font-bold text-ink">{t('pos.grandTotal')}</span>
                <span className="text-2xl font-extrabold text-primary tabular-nums">{formatCurrency(totals.grandTotal, sym)}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              {can('pos.hold') && (
                <Button variant="secondary" size="md" disabled={!cart.length} onClick={handleHoldBill} className="col-span-1 h-12">
                  <PauseCircle className="w-4 h-4" />
                  <span className="hidden sm:inline">{t('pos.holdBill')}</span>
                </Button>
              )}
              <Button
                variant="primary"
                size="lg"
                disabled={!cart.length}
                onClick={openCheckoutModal}
                className={cn('h-12 font-extrabold tracking-wide shadow-md', can('pos.hold') ? 'col-span-2' : 'col-span-3')}
              >
                <span>{t('pos.checkout')}</span>
                <kbd className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-white/20">F9</kbd>
              </Button>
            </div>
          </div>
        </Card>
      </div>

      {/* Variant Picker Modal */}
      <Modal open={!!variantPickProduct} onClose={() => setVariantPickProduct(null)} title={`Select Variant — ${variantPickProduct?.name ?? ''}`} size="sm">
        <div className="space-y-2">
          {variantPickProduct && (
            <button
              onClick={() => {
                addProductToCart(variantPickProduct);
                setVariantPickProduct(null);
              }}
              className="w-full p-3 rounded-xl border border-borderc hover:border-primary flex items-center justify-between text-sm"
            >
              <span className="font-semibold">Standard ({variantPickProduct.sku})</span>
              <span className="font-bold text-primary">{formatCurrency(variantPickProduct.sellingPrice, sym)}</span>
            </button>
          )}
          {variantPickProduct?.variants.map((v) => (
            <button
              key={v.id}
              onClick={() => {
                addProductToCart(variantPickProduct, v);
                setVariantPickProduct(null);
              }}
              className="w-full p-3 rounded-xl border border-borderc hover:border-primary flex items-center justify-between text-sm"
            >
              <div className="text-left">
                <p className="font-semibold">{v.name}</p>
                <p className="text-xs text-ink-muted">{v.sku} • Stock: {v.stockOnHand}</p>
              </div>
              <span className="font-bold text-primary">{formatCurrency(v.sellingPrice, sym)}</span>
            </button>
          ))}
        </div>
      </Modal>

      {/* Checkout & Split Payment Modal */}
      <Modal open={checkoutOpen} onClose={() => setCheckoutOpen(false)} title={`${t('pos.checkout')} — ${formatCurrency(totals.grandTotal, sym)}`} size="md">
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-primary/10 flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">{t('pos.grandTotal')}</span>
            <span className="text-2xl font-extrabold text-primary tabular-nums">{formatCurrency(totals.grandTotal, sym)}</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[totals.grandTotal, 100, 200, 500, 1000, 2000].map((amt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  const copy = [...paymentRows];
                  copy[0] = { ...(copy[0] ?? { method: 'CASH', referenceNo: '' }), amount: amt.toFixed(2) };
                  setPaymentRows(copy);
                }}
                className="px-3 py-1.5 rounded-lg border border-borderc bg-surface-muted hover:border-primary text-xs font-semibold tabular-nums"
              >
                {idx === 0 ? `Exact (${formatCurrency(amt, sym)})` : formatCurrency(amt, sym)}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {paymentRows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-4">
                  <Select
                    value={row.method}
                    onChange={(e) => setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, method: e.target.value } : r)))}
                  >
                    {enabledPaymentMethods.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-4">
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={row.amount}
                    onChange={(e) => setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))}
                    className="text-right font-bold tabular-nums"
                  />
                </div>
                <div className="col-span-3">
                  <Input
                    placeholder="Ref / UTR"
                    value={row.referenceNo}
                    onChange={(e) => setPaymentRows((prev) => prev.map((r, i) => (i === idx ? { ...r, referenceNo: e.target.value } : r)))}
                  />
                </div>
                <div className="col-span-1 text-right">
                  {paymentRows.length > 1 && (
                    <button onClick={() => setPaymentRows((prev) => prev.filter((_, i) => i !== idx))} className="text-rose-500 p-1">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                const remaining = Math.max(0, totals.grandTotal - paymentTendered);
                setPaymentRows((prev) => [
                  ...prev,
                  { method: enabledPaymentMethods[1]?.code ?? 'UPI', amount: remaining.toFixed(2), referenceNo: '' },
                ]);
              }}
              className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> {t('pos.splitPayment')}
            </button>
          </div>

          <div className="p-3 rounded-xl bg-surface-muted flex items-center justify-between text-sm tabular-nums">
            <div>
              <p className="text-xs text-ink-muted">{t('pos.amountReceived')}</p>
              <p className="font-bold text-ink">{formatCurrency(paymentTendered, sym)}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-ink-muted">{paymentTendered >= totals.grandTotal ? t('pos.changeDue') : 'Balance Due'}</p>
              <p className={cn('text-lg font-extrabold', paymentTendered >= totals.grandTotal ? 'text-emerald-600' : 'text-rose-600')}>
                {formatCurrency(paymentTendered >= totals.grandTotal ? changeDue : totals.grandTotal - paymentTendered, sym)}
              </p>
            </div>
          </div>

          <details className="rounded-xl border border-borderc bg-surface-muted/35 p-3">
            <summary className="text-xs font-bold text-ink cursor-pointer flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-primary" /> Edit Invoice Details (Description, Terms, Footer, Email)
            </summary>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
              <Field label="Invoice Description">
                <Input value={invoiceDesc} onChange={(e) => setInvoiceDesc(e.target.value)} placeholder="Order summary / project ref" />
              </Field>
              <Field label="Additional Notes">
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery note, PO ref..." />
              </Field>
              <Field label="Payment Instructions">
                <Input value={invoicePayInstr} onChange={(e) => setInvoicePayInstr(e.target.value)} placeholder="UPI / Bank details" />
              </Field>
              <Field label="Footer Message">
                <Input value={invoiceFooter} onChange={(e) => setInvoiceFooter(e.target.value)} placeholder="Thank you message" />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Terms & Conditions">
                  <Input value={invoiceTerms} onChange={(e) => setInvoiceTerms(e.target.value)} placeholder="Return policy & terms" />
                </Field>
              </div>
              {selectedCustomer?.email && (
                <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendEmailOnSale}
                    onChange={(e) => setSendEmailOnSale(e.target.checked)}
                    className="accent-primary"
                  />
                  Automatically email PDF invoice to {selectedCustomer.email}
                </label>
              )}
            </div>
          </details>

          <Button
            variant="accent"
            size="lg"
            loading={submitting}
            disabled={paymentTendered < totals.grandTotal}
            onClick={handleCompleteSale}
            className="w-full h-12 text-base font-extrabold"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>{t('pos.completeSale')}</span>
          </Button>
          <div className="flex items-center justify-center gap-4 text-[11px] text-ink-muted">
            <span className="inline-flex items-center gap-1"><Banknote className="w-3.5 h-3.5" /> Cash</span>
            <span className="inline-flex items-center gap-1"><Smartphone className="w-3.5 h-3.5" /> UPI</span>
            <span className="inline-flex items-center gap-1"><CreditCard className="w-3.5 h-3.5" /> Card</span>
          </div>
        </div>
      </Modal>

      {/* Post-Sale Invoice Ready Modal */}
      <Modal open={!!completedInvoice} onClose={resetBill} title="Sale Completed" size="md">
        {completedInvoice && (
          <div className="space-y-4">
            <div className="text-center py-2">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-2" />
              <p className="text-lg font-extrabold text-ink">{completedInvoice.invoiceNumber}</p>
              <p className="text-sm text-ink-muted">
                Grand Total: <span className="font-bold text-ink">{formatCurrency(Number(completedInvoice.grandTotal), sym)}</span>
                {Number(completedInvoice.balanceReturned) > 0 && (
                  <> • Change: <span className="font-bold text-emerald-600">{formatCurrency(Number(completedInvoice.balanceReturned), sym)}</span></>
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Button variant="secondary" onClick={() => window.open(api.downloadUrl(`/pos/invoices/${completedInvoice.id}/pdf?format=THERMAL_80`), '_blank')}>
                <Printer className="w-4 h-4" /> Thermal 80mm
              </Button>
              <Button variant="secondary" onClick={() => window.open(api.downloadUrl(`/pos/invoices/${completedInvoice.id}/pdf?format=THERMAL_58`), '_blank')}>
                <Printer className="w-4 h-4" /> Thermal 58mm
              </Button>
              <Button variant="secondary" onClick={() => window.open(api.downloadUrl(`/pos/invoices/${completedInvoice.id}/pdf?format=A4`), '_blank')}>
                <Printer className="w-4 h-4" /> A4 Invoice PDF
              </Button>
            </div>

            <div className="flex gap-2">
              <Input value={shareEmail} onChange={(e) => setShareEmail(e.target.value)} placeholder="customer@email.com" />
              <Button variant="secondary" onClick={() => handleShareEmail(completedInvoice.id)}>
                <Mail className="w-4 h-4" /> Email
              </Button>
              <Button variant="secondary" onClick={() => handleShareWhatsApp(completedInvoice.id)}>
                <MessageCircle className="w-4 h-4 text-emerald-600" /> WhatsApp
              </Button>
            </div>

            <Button variant="primary" size="lg" onClick={resetBill} className="w-full h-12 font-bold">
              <RefreshCw className="w-4 h-4" /> {t('pos.newBill')}
            </Button>
          </div>
        )}
      </Modal>

      {/* Held Bills Drawer Modal */}
      <Modal open={heldOpen} onClose={() => setHeldOpen(false)} title={`${t('pos.heldBills')} (${heldQuery.data?.length ?? 0})`} size="md">
        {!heldQuery.data?.length ? (
          <p className="text-sm text-ink-muted py-6 text-center">No bills currently on hold.</p>
        ) : (
          <div className="space-y-2">
            {heldQuery.data.map((hb) => (
              <div key={hb.id} className="p-3 rounded-xl border border-borderc flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-ink">{hb.holdCode} • {hb.itemsJson.length} items</p>
                  <p className="text-xs text-ink-muted">{hb.customer?.name || 'Walk-in'} • {hb.saleType}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="primary" onClick={() => resumeHeldBill(hb)}>
                    Resume
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => deleteHeldBill(hb.id)}>
                    <Trash2 className="w-4 h-4 text-rose-500" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Counter Open/Close Modal */}
      <Modal open={counterOpen} onClose={() => setCounterOpen(false)} title="Counter Session Management" size="sm">
        <div className="space-y-4">
          <Field label="Select Counter">
            <Select value={activeCounter?.id ?? ''} onChange={(e) => setSelectedCounterId(e.target.value)}>
              {(countersQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code}) — {c.sessions.length ? 'OPEN' : 'CLOSED'}
                </option>
              ))}
            </Select>
          </Field>
          {openSession ? (
            <>
              <div className="p-3 rounded-xl bg-emerald-500/10 text-xs">
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">Session Open</p>
                <p className="text-ink-muted mt-0.5">Opening Float: {formatCurrency(Number(openSession.openingFloat), sym)} • Opened by {openSession.user.name}</p>
              </div>
              <Field label={`Actual Closing Cash (${sym})`}>
                <Input type="number" min="0" step="0.01" value={closingActual} onChange={(e) => setClosingActual(e.target.value)} />
              </Field>
              <Button variant="danger" onClick={handleCloseCounter} className="w-full">
                {t('pos.closeCounter')}
              </Button>
            </>
          ) : (
            <>
              <Field label={`Opening Cash Float (${sym})`}>
                <Input type="number" min="0" step="0.01" value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
              </Field>
              <Button variant="primary" onClick={handleOpenCounter} className="w-full">
                {t('pos.openCounter')}
              </Button>
            </>
          )}
        </div>
      </Modal>

      {/* Camera Barcode Scanner Modal (lazy-loaded on click for fast POS startup) */}
      {scannerOpen && (
        <Suspense fallback={null}>
          <CameraScannerModal
            open={scannerOpen}
            onClose={() => {
              setScannerOpen(false);
              setTimeout(() => searchRef.current?.focus(), 80);
            }}
            onDetected={lookupAndAddBarcode}
          />
        </Suspense>
      )}

      {/* Offline Invoice Preview Modal */}
      <Modal open={!!offlineReceipt} onClose={resetBill} title="Offline Invoice Saved Locally" size="md">
        {offlineReceipt && (
          <div className="space-y-4 text-sm">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 font-semibold">
              Saved safely in IndexedDB. It will automatically synchronize and deduct live stock when connectivity returns.
            </div>
            <div className="p-4 rounded-xl border border-borderc bg-white text-slate-900 space-y-2 print:border-0">
              <div className="flex justify-between font-bold">
                <span>{activeConfig?.themeConfig.businessName || 'BILZET'}</span>
                <span>{offlineReceipt.tempInvoiceNumber}</span>
              </div>
              <p className="text-xs text-slate-500">Customer: {offlineReceipt.customerName}</p>
              <div className="divide-y text-xs border-y py-1">
                {offlineReceipt.items.map((it: any, i: number) => (
                  <div key={i} className="flex justify-between py-1">
                    <span>{it.productName} × {it.qty}</span>
                    <span className="font-bold">{formatCurrency(it.lineTotal, sym)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-base font-extrabold">
                <span>Grand Total</span>
                <span>{formatCurrency(offlineReceipt.grandTotal, sym)}</span>
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => window.print()}>
                <Printer className="w-4 h-4" /> Print Offline Copy
              </Button>
              <Button variant="primary" className="flex-1" onClick={resetBill}>
                {t('pos.newBill')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Pending Offline Sync Queue Modal */}
      <Modal open={syncQueueOpen} onClose={() => setSyncQueueOpen(false)} title={`Offline Sync Queue (${pendingBills.length})`} size="md">
        <div className="space-y-3">
          <div className="flex justify-between items-center text-xs">
            <span className="text-ink-muted">{isOnline ? 'Connected — ready to synchronize.' : 'Currently offline.'}</span>
            <Button size="sm" variant="primary" loading={syncing} disabled={!isOnline || !pendingBills.length} onClick={syncNow}>
              Sync Now
            </Button>
          </div>
          {!pendingBills.length ? (
            <p className="text-xs text-ink-muted text-center py-6">No pending offline transactions.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {pendingBills.map((b) => (
                <div key={b.idempotencyKey} className="p-3 rounded-xl border border-borderc flex items-start justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-ink">{b.preview.tempInvoiceNumber} — {formatCurrency(b.preview.grandTotal, sym)}</p>
                    <p className="text-ink-muted">{b.preview.customerName} • {b.preview.items.length} items</p>
                    {b.errorMessage && <p className="text-rose-600 font-medium mt-1">{b.errorMessage}</p>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone={b.syncStatus === 'CONFLICT' || b.syncStatus === 'FAILED' ? 'red' : 'amber'}>{b.syncStatus}</Badge>
                    <button
                      onClick={async () => { await removePendingBill(b.idempotencyKey); refreshQueue(); }}
                      className="text-rose-500 p-1 hover:bg-rose-500/10 rounded"
                      title="Discard offline bill"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Quick Add Customer Modal */}
      <Modal open={quickCustOpen} onClose={() => setQuickCustOpen(false)} title="Quick Add Customer" size="sm">
        <div className="space-y-3">
          <Field label="Customer Name" required>
            <Input value={newCustName} onChange={(e) => setNewCustName(e.target.value)} placeholder="Full name" />
          </Field>
          <Field label="Phone">
            <Input value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} placeholder="Phone number" />
          </Field>
          <Button variant="primary" onClick={handleQuickCustomer} className="w-full">
            Save &amp; Select Customer
          </Button>
        </div>
      </Modal>
    </div>
  );
}
