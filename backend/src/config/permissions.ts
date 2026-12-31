export interface PermissionDef {
  key: string;
  module: string;
  description: string;
}

export const PERMISSIONS: PermissionDef[] = [
  // Dashboard
  { key: 'dashboard.view', module: 'dashboard', description: 'View dashboard overview and KPIs' },

  // POS Billing
  { key: 'pos.access', module: 'pos', description: 'Access POS billing terminal' },
  { key: 'pos.bill', module: 'pos', description: 'Create and complete sales bills' },
  { key: 'pos.discount', module: 'pos', description: 'Apply item and bill discounts' },
  { key: 'pos.wholesale', module: 'pos', description: 'Switch bills to wholesale pricing' },
  { key: 'pos.hold', module: 'pos', description: 'Hold and resume bills' },
  { key: 'pos.edit_price', module: 'pos', description: 'Edit unit price directly during billing' },
  { key: 'pos.counter.manage', module: 'pos', description: 'Open and close cash counters' },

  // Invoices
  { key: 'invoices.view', module: 'invoices', description: 'View invoices and print receipts' },
  { key: 'invoices.cancel', module: 'invoices', description: 'Cancel invoices and restore stock' },
  { key: 'invoices.reprint', module: 'invoices', description: 'Reprint previous invoices' },
  { key: 'invoices.share', module: 'invoices', description: 'Share invoices via Email or WhatsApp' },

  // Products
  { key: 'products.view', module: 'products', description: 'Browse product catalog' },
  { key: 'products.create', module: 'products', description: 'Add new products and variants' },
  { key: 'products.edit', module: 'products', description: 'Edit product details and pricing' },
  { key: 'products.archive', module: 'products', description: 'Archive and restore products' },
  { key: 'products.import_export', module: 'products', description: 'Bulk import/export CSV & Excel' },
  { key: 'catalog.manage', module: 'products', description: 'Manage categories, brands, and units' },

  // Inventory
  { key: 'inventory.view', module: 'inventory', description: 'View branch stock levels and valuation' },
  { key: 'inventory.adjust', module: 'inventory', description: 'Perform stock adjustments and write-offs' },
  { key: 'inventory.transfer', module: 'inventory', description: 'Create and dispatch stock transfers' },
  { key: 'inventory.transfer.approve', module: 'inventory', description: 'Approve and receive stock transfers' },
  { key: 'inventory.audit', module: 'inventory', description: 'View inventory movements and audit logs' },

  // Suppliers & Purchases
  { key: 'suppliers.view', module: 'suppliers', description: 'View suppliers and balances' },
  { key: 'suppliers.manage', module: 'suppliers', description: 'Create/edit suppliers and record payments' },
  { key: 'purchases.view', module: 'purchases', description: 'View purchase orders and GRNs' },
  { key: 'purchases.create', module: 'purchases', description: 'Create purchase orders and receive stock' },
  { key: 'purchases.approve', module: 'purchases', description: 'Approve purchase orders' },
  { key: 'expenses.manage', module: 'expenses', description: 'Record and view business expenses' },

  // Customers
  { key: 'customers.view', module: 'customers', description: 'View customers and purchase history' },
  { key: 'customers.manage', module: 'customers', description: 'Add/edit customers and loyalty groups' },

  // Returns & Refunds
  { key: 'returns.view', module: 'returns', description: 'View return and exchange records' },
  { key: 'returns.create', module: 'returns', description: 'Initiate returns, refunds, and exchanges' },
  { key: 'returns.approve', module: 'returns', description: 'Approve returns and issue refunds/credit notes' },

  // Reports
  { key: 'reports.sales', module: 'reports', description: 'View sales, cashier, and product reports' },
  { key: 'reports.tax', module: 'reports', description: 'View GST and tax liability reports' },
  { key: 'reports.inventory', module: 'reports', description: 'View inventory valuation and expiry reports' },
  { key: 'reports.profit', module: 'reports', description: 'View profit, margin, and expense reports' },
  { key: 'reports.export', module: 'reports', description: 'Export reports as CSV or PDF' },

  // Organization & Users
  { key: 'branches.view', module: 'organization', description: 'View branches and counters' },
  { key: 'branches.manage', module: 'organization', description: 'Create/edit branches and counters' },
  { key: 'users.view', module: 'users', description: 'View employees and login logs' },
  { key: 'users.manage', module: 'users', description: 'Create/edit/deactivate employees' },

  // Super Admin Control Center & Shop Settings
  { key: 'shop.settings', module: 'shop', description: 'Customize shop profile, invoice template, logo, signature, seal & WhatsApp settings' },
  { key: 'admin.roles', module: 'admin', description: 'Manage roles and permissions' },
  { key: 'admin.config', module: 'admin', description: 'Customize labels, themes, rules, and templates' },
  { key: 'admin.translations', module: 'admin', description: 'Manage English & Tamil translations' },
  { key: 'admin.audit', module: 'admin', description: 'View full system audit & security logs' },
  { key: 'admin.all_branches', module: 'admin', description: 'Switch between and view all branches' },
  { key: 'subscription.view', module: 'subscription', description: 'View business plan and billing history' },
  { key: 'subscription.manage', module: 'subscription', description: 'Upgrade or renew subscription via Razorpay' },
  { key: 'saas.manage', module: 'saas', description: 'Platform Super Admin SaaS tenant, plan, and revenue control' },
  { key: 'dealer.portal', module: 'dealer', description: 'Access assigned businesses and commissions in dealer portal' },
];

export const ROLE_DEFINITIONS = [
  {
    key: 'SUPER_ADMIN',
    name: 'Super Admin',
    description: 'Full unrestricted platform, configuration, branch, and security control',
    isSystem: true,
    permissions: PERMISSIONS.map((p) => p.key),
  },
  {
    key: 'ADMIN',
    name: 'Shop Owner Admin',
    description: 'Full shop operations, invoice customization, products, inventory, billing, GST reports and shop settings (isolated to own shop)',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'pos.access', 'pos.bill', 'pos.discount', 'pos.wholesale', 'pos.hold', 'pos.edit_price', 'pos.counter.manage',
      'invoices.view', 'invoices.cancel', 'invoices.reprint', 'invoices.share',
      'products.view', 'products.create', 'products.edit', 'products.archive', 'products.import_export', 'catalog.manage',
      'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.transfer.approve', 'inventory.audit',
      'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.approve', 'expenses.manage',
      'customers.view', 'customers.manage',
      'returns.view', 'returns.create', 'returns.approve',
      'reports.sales', 'reports.tax', 'reports.inventory', 'reports.profit', 'reports.export',
      'branches.view', 'users.view', 'users.manage', 'shop.settings',
      'subscription.view', 'subscription.manage',
    ],
  },
  {
    key: 'STORE_ADMIN',
    name: 'Store Admin',
    description: 'Full branch operations, staff, catalog, inventory, billing, and reports',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'pos.access', 'pos.bill', 'pos.discount', 'pos.wholesale', 'pos.hold', 'pos.edit_price', 'pos.counter.manage',
      'invoices.view', 'invoices.cancel', 'invoices.reprint', 'invoices.share',
      'products.view', 'products.create', 'products.edit', 'products.archive', 'products.import_export', 'catalog.manage',
      'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.transfer.approve', 'inventory.audit',
      'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.approve', 'expenses.manage',
      'customers.view', 'customers.manage',
      'returns.view', 'returns.create', 'returns.approve',
      'reports.sales', 'reports.tax', 'reports.inventory', 'reports.profit', 'reports.export',
      'branches.view', 'users.view', 'users.manage', 'admin.audit', 'shop.settings',
      'subscription.view', 'subscription.manage',
    ],
  },
  {
    key: 'MANAGER',
    name: 'Manager',
    description: 'Supervises billing, approves returns and transfers, monitors sales and stock',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'pos.access', 'pos.bill', 'pos.discount', 'pos.wholesale', 'pos.hold', 'pos.edit_price', 'pos.counter.manage',
      'invoices.view', 'invoices.cancel', 'invoices.reprint', 'invoices.share',
      'products.view', 'products.edit',
      'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.transfer.approve', 'inventory.audit',
      'suppliers.view', 'purchases.view', 'purchases.create', 'expenses.manage',
      'customers.view', 'customers.manage',
      'returns.view', 'returns.create', 'returns.approve',
      'reports.sales', 'reports.tax', 'reports.inventory', 'reports.export',
      'branches.view', 'users.view',
    ],
  },
  {
    key: 'CASHIER',
    name: 'Cashier / Salesman',
    description: 'Fast POS billing, holding bills, invoicing, customer lookup, and return requests',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'pos.access', 'pos.bill', 'pos.discount', 'pos.hold', 'pos.counter.manage',
      'invoices.view', 'invoices.reprint', 'invoices.share',
      'products.view',
      'customers.view', 'customers.manage',
      'returns.view', 'returns.create',
    ],
  },
  {
    key: 'INVENTORY_MANAGER',
    name: 'Inventory Manager',
    description: 'Product catalog, stock levels, suppliers, purchase orders, GRNs, and transfers',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'products.view', 'products.create', 'products.edit', 'products.archive', 'products.import_export', 'catalog.manage',
      'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.transfer.approve', 'inventory.audit',
      'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.approve',
      'reports.inventory', 'reports.export',
      'branches.view',
    ],
  },
  {
    key: 'DEALER',
    name: 'Dealer / Reseller',
    description: 'Views assigned businesses, onboarding status, referrals and commissions only',
    isSystem: true,
    permissions: ['dealer.portal'],
  },
  {
    key: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Financial reports, GST compliance, invoices, expenses, supplier dues, and audit logs',
    isSystem: true,
    permissions: [
      'dashboard.view',
      'invoices.view', 'invoices.reprint',
      'products.view',
      'inventory.view', 'inventory.audit',
      'suppliers.view', 'suppliers.manage', 'purchases.view', 'expenses.manage',
      'customers.view',
      'returns.view',
      'reports.sales', 'reports.tax', 'reports.inventory', 'reports.profit', 'reports.export',
      'branches.view', 'admin.audit',
    ],
  },
];
