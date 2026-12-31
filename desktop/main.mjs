import { app, BrowserWindow, ipcMain, dialog, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BilzetSqliteStore } from './sqliteDb.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URL = process.env.BILZET_WEB_URL || 'http://localhost:5173';
const API_BASE = process.env.BILZET_API_URL || 'http://localhost:4000/api/v1';

let mainWindow = null;
let store = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'BILZET POS',
    backgroundColor: '#F4F7FA',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const bundledRenderer = path.join(__dirname, 'renderer', 'index.html');
  const forceLocal = process.argv.includes('--local');

  if (forceLocal && fs.existsSync(bundledRenderer)) {
    mainWindow.loadFile(bundledRenderer);
  } else {
    mainWindow.loadURL(APP_URL).catch(() => {
      if (fs.existsSync(bundledRenderer)) {
        mainWindow.loadFile(bundledRenderer);
      }
    });
  }
}

async function fetchWithSessionCookies(url, options = {}) {
  const cookies = await session.defaultSession.cookies.get({ url });
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(options.headers || {}),
    },
  });
}

function registerIpc() {
  ipcMain.handle('db:meta', () => store.getMeta());
  ipcMain.handle('products:list', (_e, q) => store.listProducts(q || ''));
  ipcMain.handle('products:save', (_e, data) => store.upsertProduct(data, true));
  ipcMain.handle('inventory:adjust', (_e, { offlineId, qtyDelta, type, reason }) => store.adjustStock(offlineId, qtyDelta, type, reason));
  ipcMain.handle('customers:list', (_e, q) => store.listCustomers(q || ''));
  ipcMain.handle('customers:save', (_e, data) => store.upsertCustomer(data, true));
  ipcMain.handle('invoices:create', (_e, data) => store.createOfflineInvoice(data));
  ipcMain.handle('invoices:list', () => store.db.prepare('SELECT * FROM invoices ORDER BY created_at DESC LIMIT 200').all());
  ipcMain.handle('print:current', () => {
    if (!mainWindow) return { ok: false };
    mainWindow.webContents.print({ silent: false, printBackground: true });
    return { ok: true };
  });

  ipcMain.handle('sync:pull', async (_e, customBase) => {
    const base = customBase || API_BASE;
    const res = await fetchWithSessionCookies(`${base}/sync/pull`);
    if (!res.ok) throw new Error(`Sync pull failed (${res.status}). Sign in online first and check offline access plan.`);
    const json = await res.json();
    store.applyPullSnapshot(json.data || json);
    return store.getMeta();
  });

  ipcMain.handle('sync:push', async (_e, customBase) => {
    const base = customBase || API_BASE;
    const pending = store.getPendingQueue();
    if (!pending.length) return { pushed: 0, meta: store.getMeta() };

    const productsToPush = [];
    const customersToPush = [];
    const invoiceRows = [];
    const keyToRowId = new Map();
    const deviceId = store.getSetting('device_id') || (() => {
      const id = `win-${process.env.COMPUTERNAME || 'desktop'}`;
      store.setSetting('device_id', id);
      return id;
    })();

    for (const row of pending) {
      const payload = JSON.parse(row.payload_json);
      if (row.entity_type === 'PRODUCT') {
        productsToPush.push(payload);
        keyToRowId.set(`PRODUCT:${payload.offlineId}`, row.id);
      } else if (row.entity_type === 'CUSTOMER') {
        customersToPush.push(payload);
        keyToRowId.set(`CUSTOMER:${payload.offlineId}`, row.id);
      } else if (row.entity_type === 'INVOICE') {
        invoiceRows.push({ row, payload });
      }
    }

    const results = [];
    if (productsToPush.length || customersToPush.length) {
      const res = await fetchWithSessionCookies(`${base}/sync/push`, {
        method: 'POST',
        body: JSON.stringify({ deviceId, products: productsToPush, customers: customersToPush }),
      });
      if (!res.ok) throw new Error(`Sync push failed (${res.status}).`);
      const json = await res.json();
      for (const r of json.data?.results || []) {
        results.push(r);
        const rowId = keyToRowId.get(`${r.entityType}:${r.offlineId}`);
        if (!rowId) continue;
        if (r.status === 'SYNCED' || r.status === 'ALREADY_SYNCED') {
          store.markQueueItem(rowId, 'SYNCED');
          if (r.cloudId && r.entityType === 'PRODUCT') {
            store.db.prepare('UPDATE products SET server_id = ?, sync_status = ? WHERE offline_id = ?').run(r.cloudId, 'SYNCED', r.offlineId);
          } else if (r.cloudId && r.entityType === 'CUSTOMER') {
            store.db.prepare('UPDATE customers SET server_id = ?, sync_status = ? WHERE offline_id = ?').run(r.cloudId, 'SYNCED', r.offlineId);
          }
        } else if (r.status === 'CONFLICT') {
          store.markQueueItem(rowId, 'CONFLICT', r.error || 'Conflict');
        } else {
          store.markQueueItem(rowId, 'FAILED', r.error || 'Retry needed');
        }
      }
    }

    // Push offline invoices idempotently via /pos/checkout
    for (const { row, payload } of invoiceRows) {
      const items = (payload.items || []).map((it) => {
        const localProd = store.db.prepare('SELECT server_id FROM products WHERE offline_id = ?').get(it.productOfflineId);
        return {
          productId: it.productServerId || localProd?.server_id,
          quantity: it.quantity,
          discountType: 'NONE',
          discountValue: 0,
        };
      });
      if (items.some((i) => !i.productId)) {
        store.markQueueItem(row.id, 'FAILED', 'Sync referenced products first');
        results.push({ entityType: 'INVOICE', offlineId: payload.offlineId, status: 'FAILED', error: 'Missing server productId' });
        continue;
      }
      const res = await fetchWithSessionCookies(`${base}/pos/checkout`, {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: row.idempotency_key,
          saleType: 'RETAIL',
          notes: payload.notes || '',
          items,
          payments: [{ method: payload.paymentMethod || 'CASH', amount: payload.grandTotal }],
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const serverInvId = json.data?.invoice?.id || null;
        store.markQueueItem(row.id, 'SYNCED');
        store.db.prepare('UPDATE invoices SET server_id = ?, sync_status = ?, sync_error = ? WHERE offline_id = ?').run(serverInvId, 'SYNCED', '', payload.offlineId);
        results.push({ entityType: 'INVOICE', offlineId: payload.offlineId, status: 'SYNCED', cloudId: serverInvId });
      } else {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        store.markQueueItem(row.id, res.status === 409 ? 'CONFLICT' : 'FAILED', errText);
        store.db.prepare('UPDATE invoices SET sync_status = ?, sync_error = ? WHERE offline_id = ?').run(res.status === 409 ? 'CONFLICT' : 'FAILED', errText.slice(0, 300), payload.offlineId);
        results.push({ entityType: 'INVOICE', offlineId: payload.offlineId, status: res.status === 409 ? 'CONFLICT' : 'FAILED', error: errText });
      }
    }

    store.setSetting('last_push_at', new Date().toISOString());
    return { pushed: results.length, results, meta: store.getMeta() };
  });

  ipcMain.handle('db:backup', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Backup BILZET Local SQLite Database',
      defaultPath: `bilzet-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
      filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
    });
    if (canceled || !filePath) return { canceled: true };
    return store.backupTo(filePath);
  });

  ipcMain.handle('db:restore', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Restore BILZET Local SQLite Database',
      filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths?.[0]) return { canceled: true };
    return store.restoreFrom(filePaths[0]);
  });
}

app.whenReady().then(() => {
  store = new BilzetSqliteStore(path.join(app.getPath('userData'), 'bilzet-pos-data'));
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    store?.close();
    app.quit();
  }
});
