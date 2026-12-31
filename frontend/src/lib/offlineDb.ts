import type { CustomerItem, ProductItem } from '../types';

const DB_NAME = 'bilzet_offline_db';
const DB_VERSION = 1;

export interface PendingOfflineBill {
  idempotencyKey: string;
  branchId: string;
  payload: Record<string, any>;
  preview: {
    tempInvoiceNumber: string;
    createdAt: string;
    customerName: string;
    items: Array<{ productName: string; qty: number; unitPrice: number; gstRate: number; lineTotal: number }>;
    subtotal: number;
    taxTotal: number;
    discountTotal: number;
    grandTotal: number;
    description?: string;
    notes?: string;
    termsAndConditions?: string;
    paymentInstructions?: string;
    footerMessage?: string;
  };
  syncStatus: 'PENDING' | 'SYNCING' | 'CONFLICT' | 'FAILED';
  errorMessage?: string;
  createdAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('catalog')) {
        db.createObjectStore('catalog', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('pendingBills')) {
        db.createObjectStore('pendingBills', { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => { db.close(); resolve(req.result as T | undefined); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => { db.close(); resolve((req.result as T[]) || []); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export async function cacheProductsForBranch(branchId: string, products: ProductItem[]) {
  if (!branchId || !products.length) return;
  try {
    await idbPut('catalog', { key: `products:${branchId}`, items: products, updatedAt: Date.now() });
  } catch {
    // ignore storage quota errors gracefully
  }
}

export async function getCachedProductsForBranch(branchId: string): Promise<ProductItem[]> {
  try {
    const entry = await idbGet<{ items: ProductItem[] }>('catalog', `products:${branchId}`);
    return entry?.items ?? [];
  } catch {
    return [];
  }
}

export async function cacheCustomers(customers: CustomerItem[]) {
  try {
    await idbPut('catalog', { key: 'customers', items: customers, updatedAt: Date.now() });
  } catch {
    // ignore
  }
}

export async function getCachedCustomers(): Promise<CustomerItem[]> {
  try {
    const entry = await idbGet<{ items: CustomerItem[] }>('catalog', 'customers');
    return entry?.items ?? [];
  } catch {
    return [];
  }
}

export async function savePendingBill(bill: PendingOfflineBill) {
  await idbPut('pendingBills', bill);
}

export async function listPendingBills(): Promise<PendingOfflineBill[]> {
  const all = await idbGetAll<PendingOfflineBill>('pendingBills');
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removePendingBill(idempotencyKey: string) {
  await idbDelete('pendingBills', idempotencyKey);
}
