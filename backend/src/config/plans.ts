export interface PlanLimits {
  maxBranches: number;        // -1 = unlimited
  maxUsers: number;
  maxProducts: number;
  maxInvoicesPerMonth: number;
  maxStorageMb?: number;
  offlineAllowed?: boolean;
}

export const ALL_FEATURE_KEYS = [
  'core_pos',
  'gst_invoicing',
  'customers_suppliers',
  'barcode_billing',
  'thermal_printing',
  'batch_expiry',
  'advanced_inventory',
  'purchase_orders',
  'returns_refunds',
  'pdf_sharing',
  'standard_reports',
  'data_export',
  'multi_branch',
  'multi_user_rbac',
  'stock_transfers',
  'loyalty_program',
  'bulk_import_export',
  'advanced_analytics',
  'whatsapp_automation',
  'email_automation',
  'custom_branding',
] as const;

export type FeatureKey = (typeof ALL_FEATURE_KEYS)[number];

export interface DefaultPlanDef {
  code: 'FREE' | 'SILVER' | 'GOLD';
  name: string;
  tagline: string;
  description: string;
  priceInr: number;
  gstRate: number;
  billingCycle: 'FREE' | 'ANNUAL';
  durationDays: number;
  trialDays: number;
  isRecommended: boolean;
  sortOrder: number;
  limits: PlanLimits;
  features: Record<FeatureKey, boolean>;
}

export const DEFAULT_SUBSCRIPTION_PLANS: DefaultPlanDef[] = [
  {
    code: 'FREE',
    name: 'Free',
    tagline: 'Optional 30-Day Gold Trial Available',
    description: 'Start free at ₹0 with up to 100 products & 100 invoices/month, basic inventory, basic invoice customization & PDF invoices. Activate a one-time 30-day Gold Premium trial anytime.',
    priceInr: 0,
    gstRate: 18,
    billingCycle: 'FREE',
    durationDays: 0,
    trialDays: 30,
    isRecommended: false,
    sortOrder: 1,
    limits: {
      maxBranches: 1,
      maxUsers: 1,
      maxProducts: 100,
      maxInvoicesPerMonth: 100,
      maxStorageMb: 200,
      offlineAllowed: false,
    },
    features: {
      core_pos: true,
      gst_invoicing: true,
      customers_suppliers: true,
      barcode_billing: false,
      thermal_printing: true,
      batch_expiry: false,
      advanced_inventory: false,
      purchase_orders: false,
      returns_refunds: false,
      pdf_sharing: true,
      standard_reports: false,
      data_export: false,
      multi_branch: false,
      multi_user_rbac: false,
      stock_transfers: false,
      loyalty_program: false,
      bulk_import_export: false,
      advanced_analytics: false,
      whatsapp_automation: false,
      email_automation: false,
      custom_branding: false,
    },
  },
  {
    code: 'SILVER',
    name: 'Silver',
    tagline: 'For Growing Retail Shops & Supermarkets',
    description: 'Up to 2,000 products & 2,000 invoices/month with GST reports, barcode scanning, full invoice customization & email automation.',
    priceInr: 1500,
    gstRate: 18,
    billingCycle: 'ANNUAL',
    durationDays: 365,
    trialDays: 0,
    isRecommended: false,
    sortOrder: 2,
    limits: {
      maxBranches: 1,
      maxUsers: 3,
      maxProducts: 2000,
      maxInvoicesPerMonth: 2000,
      maxStorageMb: 2000,
      offlineAllowed: true,
    },
    features: {
      core_pos: true,
      gst_invoicing: true,
      customers_suppliers: true,
      barcode_billing: true,
      thermal_printing: true,
      batch_expiry: true,
      advanced_inventory: true,
      purchase_orders: true,
      returns_refunds: true,
      pdf_sharing: true,
      standard_reports: true,
      data_export: true,
      multi_branch: false,
      multi_user_rbac: false,
      stock_transfers: false,
      loyalty_program: true,
      bulk_import_export: true,
      advanced_analytics: false,
      whatsapp_automation: false,
      email_automation: true,
      custom_branding: true,
    },
  },
  {
    code: 'GOLD',
    name: 'Gold',
    tagline: 'Complete Enterprise Multi-Branch Suite',
    description: 'Unlimited branches, staff, products & bills with RBAC, stock transfers, WhatsApp & email automation, deep profit analytics, and white-label customization.',
    priceInr: 2999,
    gstRate: 18,
    billingCycle: 'ANNUAL',
    durationDays: 365,
    trialDays: 0,
    isRecommended: true,
    sortOrder: 3,
    limits: {
      maxBranches: -1,
      maxUsers: -1,
      maxProducts: -1,
      maxInvoicesPerMonth: -1,
      maxStorageMb: -1,
      offlineAllowed: true,
    },
    features: {
      core_pos: true,
      gst_invoicing: true,
      customers_suppliers: true,
      barcode_billing: true,
      thermal_printing: true,
      batch_expiry: true,
      advanced_inventory: true,
      purchase_orders: true,
      returns_refunds: true,
      pdf_sharing: true,
      standard_reports: true,
      data_export: true,
      multi_branch: true,
      multi_user_rbac: true,
      stock_transfers: true,
      loyalty_program: true,
      bulk_import_export: true,
      advanced_analytics: true,
      whatsapp_automation: true,
      email_automation: true,
      custom_branding: true,
    },
  },
];

export const FEATURE_LABELS: Record<FeatureKey, { label: string; group: string }> = {
  core_pos: { label: 'Fast POS Billing & Invoices', group: 'Core Billing' },
  gst_invoicing: { label: 'GST Tax Calculation (CGST/SGST/IGST)', group: 'Core Billing' },
  customers_suppliers: { label: 'Customers & Suppliers Management', group: 'Core Billing' },
  barcode_billing: { label: 'Continuous Barcode Scanning & Labels', group: 'POS & Inventory' },
  thermal_printing: { label: 'Thermal 58mm/80mm & A4 Printing', group: 'POS & Inventory' },
  batch_expiry: { label: 'Batch & Expiry Date Alerts', group: 'POS & Inventory' },
  advanced_inventory: { label: 'Stock Adjustments, Damage & Valuation', group: 'POS & Inventory' },
  purchase_orders: { label: 'Purchase Orders & Goods Receipts (GRN)', group: 'POS & Inventory' },
  returns_refunds: { label: 'Returns, Exchanges & Credit Notes', group: 'POS & Inventory' },
  pdf_sharing: { label: 'Invoice PDF Generation & Download', group: 'Sharing & Export' },
  standard_reports: { label: 'Sales, GST & Cashier Reports', group: 'Reports & Export' },
  data_export: { label: 'CSV / Excel / PDF Data Export', group: 'Reports & Export' },
  bulk_import_export: { label: 'Bulk CSV / Excel Product Import', group: 'POS & Inventory' },
  loyalty_program: { label: 'Customer Loyalty Points & Groups', group: 'Growth' },
  multi_branch: { label: 'Multiple Branches & Locations', group: 'Enterprise' },
  multi_user_rbac: { label: 'Multiple Users & Custom RBAC Roles', group: 'Enterprise' },
  stock_transfers: { label: 'Branch-to-Branch Stock Transfers', group: 'Enterprise' },
  advanced_analytics: { label: 'Profit Margin & Deep Analytics', group: 'Enterprise' },
  whatsapp_automation: { label: 'WhatsApp Invoice Automation', group: 'Automation' },
  email_automation: { label: 'Email Invoice & Reminder Automation', group: 'Automation' },
  custom_branding: { label: 'Custom Branding, Labels & Themes', group: 'Enterprise' },
};
