const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bilzetDesktop', {
  isDesktop: true,
  getMeta: () => ipcRenderer.invoke('db:meta'),
  listProducts: (q) => ipcRenderer.invoke('products:list', q),
  saveProduct: (data) => ipcRenderer.invoke('products:save', data),
  adjustStock: (offlineId, qtyDelta, type, reason) => ipcRenderer.invoke('inventory:adjust', { offlineId, qtyDelta, type, reason }),
  listCustomers: (q) => ipcRenderer.invoke('customers:list', q),
  saveCustomer: (data) => ipcRenderer.invoke('customers:save', data),
  createOfflineInvoice: (data) => ipcRenderer.invoke('invoices:create', data),
  listOfflineInvoices: () => ipcRenderer.invoke('invoices:list'),
  printReceipt: () => ipcRenderer.invoke('print:current'),
  syncPull: (serverUrl) => ipcRenderer.invoke('sync:pull', serverUrl),
  syncPush: (serverUrl) => ipcRenderer.invoke('sync:push', serverUrl),
  backupDatabase: () => ipcRenderer.invoke('db:backup'),
  restoreDatabase: () => ipcRenderer.invoke('db:restore'),
});
