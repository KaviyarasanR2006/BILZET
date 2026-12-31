import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

/**
 * Embedded SQLite store for offline-first BILZET Desktop POS.
 * SECURITY: Never stores passwords, OTPs, session cookies, or API secrets.
 */
export class BilzetSqliteStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'bilzet-local.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS products (
        offline_id TEXT PRIMARY KEY,
        server_id TEXT UNIQUE,
        sku TEXT NOT NULL,
        barcode TEXT,
        name TEXT NOT NULL,
        selling_price REAL NOT NULL DEFAULT 0,
        purchase_price REAL NOT NULL DEFAULT 0,
        mrp REAL NOT NULL DEFAULT 0,
        gst_rate REAL NOT NULL DEFAULT 0,
        hsn_code TEXT DEFAULT '',
        unit_code TEXT DEFAULT 'PCS',
        stock_qty REAL NOT NULL DEFAULT 0,
        reorder_level REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        sync_status TEXT NOT NULL DEFAULT 'SYNCED',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_movements (
        offline_id TEXT PRIMARY KEY,
        product_offline_id TEXT NOT NULL,
        type TEXT NOT NULL,
        qty_delta REAL NOT NULL,
        balance_after REAL NOT NULL,
        reason TEXT DEFAULT '',
        reference_id TEXT DEFAULT '',
        sync_status TEXT NOT NULL DEFAULT 'PENDING',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customers (
        offline_id TEXT PRIMARY KEY,
        server_id TEXT UNIQUE,
        name TEXT NOT NULL,
        phone TEXT DEFAULT '',
        email TEXT DEFAULT '',
        gstin TEXT DEFAULT '',
        address TEXT DEFAULT '',
        whatsapp_opt_in INTEGER NOT NULL DEFAULT 1,
        sync_status TEXT NOT NULL DEFAULT 'SYNCED',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invoices (
        offline_id TEXT PRIMARY KEY,
        server_id TEXT UNIQUE,
        invoice_number TEXT NOT NULL,
        customer_offline_id TEXT,
        customer_name TEXT DEFAULT 'Walk-in',
        subtotal REAL NOT NULL DEFAULT 0,
        tax_total REAL NOT NULL DEFAULT 0,
        discount_total REAL NOT NULL DEFAULT 0,
        grand_total REAL NOT NULL DEFAULT 0,
        payment_method TEXT DEFAULT 'CASH',
        notes TEXT DEFAULT '',
        sync_status TEXT NOT NULL DEFAULT 'PENDING',
        sync_error TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invoice_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_offline_id TEXT NOT NULL,
        product_offline_id TEXT NOT NULL,
        product_server_id TEXT,
        product_name TEXT NOT NULL,
        sku TEXT NOT NULL,
        quantity REAL NOT NULL,
        unit_price REAL NOT NULL,
        gst_rate REAL NOT NULL,
        line_total REAL NOT NULL,
        FOREIGN KEY (invoice_offline_id) REFERENCES invoices(offline_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT UNIQUE NOT NULL,
        entity_type TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        retries INTEGER NOT NULL DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
      CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
      CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);
    `);
  }

  getMeta() {
    const count = (tbl) => this.db.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get().c;
    return {
      dbPath: this.dbPath,
      products: count('products'),
      customers: count('customers'),
      invoices: count('invoices'),
      pendingSync: this.db.prepare("SELECT COUNT(*) AS c FROM sync_queue WHERE status IN ('PENDING','FAILED')").get().c,
      conflicts: this.db.prepare("SELECT COUNT(*) AS c FROM sync_queue WHERE status = 'CONFLICT'").get().c,
      lastPullAt: this.getSetting('last_pull_at') || null,
      lastPushAt: this.getSetting('last_push_at') || null,
    };
  }

  getSetting(key) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  }

  setSetting(key, value) {
    const now = new Date().toISOString();
    this.db.prepare(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run(key, String(value), now);
  }

  listProducts(q = '') {
    const search = q.trim();
    if (!search) {
      return this.db.prepare('SELECT * FROM products WHERE is_active = 1 ORDER BY name ASC LIMIT 500').all();
    }
    const like = `%${search}%`;
    return this.db.prepare(
      'SELECT * FROM products WHERE is_active = 1 AND (name LIKE ? OR sku LIKE ? OR barcode LIKE ?) ORDER BY name ASC LIMIT 200'
    ).all(like, like, like);
  }

  upsertProduct(input, enqueueSync = true) {
    const now = new Date().toISOString();
    const offlineId = input.offline_id || input.offlineId || `prd_${crypto.randomUUID()}`;
    const existing = this.db.prepare('SELECT offline_id, stock_qty FROM products WHERE offline_id = ?').get(offlineId);
    const stockQty = Number(input.stock_qty ?? input.stockQty ?? existing?.stock_qty ?? 0);

    this.db.prepare(`
      INSERT INTO products (offline_id, server_id, sku, barcode, name, selling_price, purchase_price, mrp, gst_rate, hsn_code, unit_code, stock_qty, reorder_level, is_active, sync_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(offline_id) DO UPDATE SET
        server_id = COALESCE(excluded.server_id, products.server_id),
        sku = excluded.sku,
        barcode = excluded.barcode,
        name = excluded.name,
        selling_price = excluded.selling_price,
        purchase_price = excluded.purchase_price,
        mrp = excluded.mrp,
        gst_rate = excluded.gst_rate,
        hsn_code = excluded.hsn_code,
        unit_code = excluded.unit_code,
        stock_qty = excluded.stock_qty,
        reorder_level = excluded.reorder_level,
        is_active = excluded.is_active,
        sync_status = excluded.sync_status,
        updated_at = excluded.updated_at
    `).run(
      offlineId,
      input.server_id ?? input.serverId ?? null,
      String(input.sku || '').trim(),
      input.barcode || null,
      String(input.name || '').trim(),
      Number(input.selling_price ?? input.sellingPrice ?? 0),
      Number(input.purchase_price ?? input.purchasePrice ?? 0),
      Number(input.mrp ?? input.selling_price ?? input.sellingPrice ?? 0),
      Number(input.gst_rate ?? input.gstRate ?? 0),
      input.hsn_code ?? input.hsnCode ?? '',
      input.unit_code ?? input.unitCode ?? 'PCS',
      stockQty,
      Number(input.reorder_level ?? input.reorderLevel ?? 0),
      input.is_active === false || input.isActive === false ? 0 : 1,
      enqueueSync ? 'PENDING' : 'SYNCED',
      now
    );

    if (enqueueSync) {
      this.enqueue('PRODUCT', existing ? 'UPDATE' : 'CREATE', {
        offlineId,
        sku: String(input.sku || '').trim(),
        barcode: input.barcode || null,
        name: String(input.name || '').trim(),
        sellingPrice: Number(input.selling_price ?? input.sellingPrice ?? 0),
        purchasePrice: Number(input.purchase_price ?? input.purchasePrice ?? 0),
        mrp: Number(input.mrp ?? input.selling_price ?? input.sellingPrice ?? 0),
        gstRate: Number(input.gst_rate ?? input.gstRate ?? 0),
        hsnCode: input.hsn_code ?? input.hsnCode ?? '',
        openingStock: stockQty,
      });
    }
    return this.db.prepare('SELECT * FROM products WHERE offline_id = ?').get(offlineId);
  }

  adjustStock(offlineId, qtyDelta, type = 'ADJUSTMENT_ADD', reason = 'Local adjustment') {
    const now = new Date().toISOString();
    const product = this.db.prepare('SELECT * FROM products WHERE offline_id = ?').get(offlineId);
    if (!product) throw new Error('Product not found in local SQLite database.');
    const nextQty = Math.round((Number(product.stock_qty) + Number(qtyDelta)) * 1000) / 1000;
    if (nextQty < 0) throw new Error(`Insufficient local stock (${product.stock_qty} available).`);

    this.db.prepare('UPDATE products SET stock_qty = ?, sync_status = ?, updated_at = ? WHERE offline_id = ?')
      .run(nextQty, 'PENDING', now, offlineId);
    const movId = `mov_${crypto.randomUUID()}`;
    this.db.prepare(
      'INSERT INTO inventory_movements (offline_id, product_offline_id, type, qty_delta, balance_after, reason, reference_id, sync_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(movId, offlineId, type, Number(qtyDelta), nextQty, reason, movId, 'PENDING', now);
    return { productOfflineId: offlineId, balanceAfter: nextQty };
  }

  listCustomers(q = '') {
    const search = q.trim();
    if (!search) return this.db.prepare('SELECT * FROM customers ORDER BY name ASC LIMIT 500').all();
    const like = `%${search}%`;
    return this.db.prepare('SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? OR email LIKE ? ORDER BY name ASC LIMIT 200').all(like, like, like);
  }

  upsertCustomer(input, enqueueSync = true) {
    const now = new Date().toISOString();
    const offlineId = input.offline_id || input.offlineId || `cus_${crypto.randomUUID()}`;
    this.db.prepare(`
      INSERT INTO customers (offline_id, server_id, name, phone, email, gstin, address, whatsapp_opt_in, sync_status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(offline_id) DO UPDATE SET
        server_id = COALESCE(excluded.server_id, customers.server_id),
        name = excluded.name,
        phone = excluded.phone,
        email = excluded.email,
        gstin = excluded.gstin,
        address = excluded.address,
        whatsapp_opt_in = excluded.whatsapp_opt_in,
        sync_status = excluded.sync_status,
        updated_at = excluded.updated_at
    `).run(
      offlineId,
      input.server_id ?? input.serverId ?? null,
      String(input.name || '').trim(),
      input.phone || '',
      input.email || '',
      input.gstin || '',
      input.address || '',
      input.whatsapp_opt_in === false || input.whatsappOptIn === false ? 0 : 1,
      enqueueSync ? 'PENDING' : 'SYNCED',
      now
    );

    if (enqueueSync) {
      this.enqueue('CUSTOMER', 'UPSERT', {
        offlineId,
        name: String(input.name || '').trim(),
        phone: input.phone || '',
        email: input.email || '',
        gstin: input.gstin || '',
        address: input.address || '',
        whatsappOptIn: input.whatsapp_opt_in !== false && input.whatsappOptIn !== false,
      });
    }
    return this.db.prepare('SELECT * FROM customers WHERE offline_id = ?').get(offlineId);
  }

  createOfflineInvoice({ customerOfflineId = null, customerName = 'Walk-in', items = [], discountTotal = 0, paymentMethod = 'CASH', notes = '' }) {
    if (!items.length) throw new Error('Invoice must include at least one item.');
    const now = new Date().toISOString();
    const offlineId = `inv_${crypto.randomUUID()}`;
    const invoiceNumber = `OFF-${Date.now().toString().slice(-8)}`;
    let subtotal = 0;
    let taxTotal = 0;

    const prepared = items.map((it) => {
      const prod = this.db.prepare('SELECT * FROM products WHERE offline_id = ?').get(it.productOfflineId);
      if (!prod) throw new Error(`Product ${it.productOfflineId} missing in local database.`);
      const qty = Number(it.quantity);
      if (qty <= 0) throw new Error('Quantity must be greater than zero.');
      if (prod.stock_qty < qty) throw new Error(`Insufficient local stock for ${prod.name}.`);
      const unitPrice = Number(it.unitPrice ?? prod.selling_price);
      const gstRate = Number(it.gstRate ?? prod.gst_rate);
      const lineSub = qty * unitPrice;
      const lineTax = (lineSub * gstRate) / 100;
      subtotal += lineSub;
      taxTotal += lineTax;
      return { prod, qty, unitPrice, gstRate, lineTotal: Math.round((lineSub + lineTax) * 100) / 100 };
    });

    const grandTotal = Math.max(0, Math.round((subtotal + taxTotal - Number(discountTotal || 0)) * 100) / 100);
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO invoices (offline_id, invoice_number, customer_offline_id, customer_name, subtotal, tax_total, discount_total, grand_total, payment_method, notes, sync_status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `).run(offlineId, invoiceNumber, customerOfflineId, customerName, subtotal, taxTotal, Number(discountTotal || 0), grandTotal, paymentMethod, notes, now);

      const insItem = this.db.prepare(`
        INSERT INTO invoice_items (invoice_offline_id, product_offline_id, product_server_id, product_name, sku, quantity, unit_price, gst_rate, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const row of prepared) {
        insItem.run(offlineId, row.prod.offline_id, row.prod.server_id, row.prod.name, row.prod.sku, row.qty, row.unitPrice, row.gstRate, row.lineTotal);
        this.adjustStock(row.prod.offline_id, -row.qty, 'SALE_DEDUCT', `Offline bill ${invoiceNumber}`);
      }

      this.enqueue('INVOICE', 'CREATE', {
        offlineId,
        invoiceNumber,
        customerOfflineId,
        customerName,
        paymentMethod,
        notes,
        items: prepared.map((r) => ({
          productOfflineId: r.prod.offline_id,
          productServerId: r.prod.server_id,
          sku: r.prod.sku,
          quantity: r.qty,
          unitPrice: r.unitPrice,
          gstRate: r.gstRate,
        })),
        grandTotal,
      });

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.db.prepare('SELECT * FROM invoices WHERE offline_id = ?').get(offlineId);
  }

  enqueue(entityType, operation, payload) {
    const now = new Date().toISOString();
    const idempotencyKey = `${entityType}:${payload.offlineId || crypto.randomUUID()}:${operation}:${Date.now()}`;
    this.db.prepare(
      'INSERT INTO sync_queue (idempotency_key, entity_type, operation, payload_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(idempotencyKey, entityType, operation, JSON.stringify(payload), 'PENDING', now, now);
    return idempotencyKey;
  }

  getPendingQueue() {
    return this.db.prepare("SELECT * FROM sync_queue WHERE status IN ('PENDING','FAILED') ORDER BY id ASC LIMIT 50").all();
  }

  markQueueItem(id, status, error = '') {
    this.db.prepare(
      'UPDATE sync_queue SET status = ?, retries = retries + 1, last_error = ?, updated_at = ? WHERE id = ?'
    ).run(status, String(error || '').slice(0, 500), new Date().toISOString(), id);
  }

  applyPullSnapshot(snapshot) {
    const now = new Date().toISOString();
    if (Array.isArray(snapshot.products)) {
      for (const p of snapshot.products) {
        const existing = this.db.prepare('SELECT offline_id FROM products WHERE server_id = ? OR offline_id = ?').get(p.id, p.offlineId || p.id);
        this.upsertProduct({
          offline_id: existing?.offline_id || p.offlineId || p.id,
          server_id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          selling_price: Number(p.sellingPrice || 0),
          purchase_price: Number(p.purchasePrice || 0),
          mrp: Number(p.mrp || 0),
          gst_rate: Number(p.gstRate || 0),
          hsn_code: p.hsnCode || '',
          unit_code: p.unitCode || p.unit?.code || 'PCS',
          stock_qty: Number(p.stockOnHand ?? 0),
          reorder_level: Number(p.reorderLevel || 0),
          is_active: p.isActive !== false,
        }, false);
      }
    }
    if (Array.isArray(snapshot.customers)) {
      for (const c of snapshot.customers) {
        const existing = this.db.prepare('SELECT offline_id FROM customers WHERE server_id = ? OR offline_id = ?').get(c.id, c.offlineId || c.id);
        this.upsertCustomer({
          offline_id: existing?.offline_id || c.offlineId || c.id,
          server_id: c.id,
          name: c.name,
          phone: c.phone || '',
          email: c.email || '',
          gstin: c.gstin || '',
          address: c.address || '',
          whatsapp_opt_in: c.whatsappOptIn !== false,
        }, false);
      }
    }
    this.setSetting('last_pull_at', now);
  }

  backupTo(destFilePath) {
    this.db.exec('PRAGMA wal_checkpoint(FULL);');
    fs.copyFileSync(this.dbPath, destFilePath);
    return { ok: true, path: destFilePath };
  }

  restoreFrom(sourceFilePath) {
    this.db.close();
    fs.copyFileSync(sourceFilePath, this.dbPath);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    return this.getMeta();
  }

  close() {
    this.db.close();
  }
}
