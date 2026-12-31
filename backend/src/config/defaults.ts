export interface PaymentMethodConfig {
  code: string;
  label: string;
  enabled: boolean;
  requiresReference: boolean;
  isCredit?: boolean;
}

export interface NavMenuItemConfig {
  id: string;
  labelKey: string;
  path: string;
  icon: string;
  module: string;
  permission: string;
  visible: boolean;
  order: number;
}

export interface DashboardWidgetConfig {
  id: string;
  titleKey: string;
  visible: boolean;
  order: number;
  size: 'sm' | 'md' | 'lg' | 'full';
}

export interface FieldRuleConfig {
  required: boolean;
  visible: boolean;
}

export interface AppConfigPayload {
  labelOverrides: {
    en: Record<string, string>;
    ta: Record<string, string>;
  };
  fieldRules: Record<string, Record<string, FieldRuleConfig>>;
  enabledModules: Record<string, boolean>;
  dashboardWidgets: DashboardWidgetConfig[];
  navMenus: NavMenuItemConfig[];
  themeConfig: {
    businessName: string;
    tagline: string;
    logoUrl: string;
    signatureUrl?: string;
    sealUrl?: string;
    mode: 'light' | 'dark';
    primaryColor: string;
    accentColor: string;
    fontFamily: string;
    borderRadius: string;
    compactDensity: boolean;
  };
  billingRules: {
    currency: string;
    currencySymbol: string;
    locale: 'en' | 'ta';
    taxInclusiveDefault: boolean;
    allowNegativeStock: boolean;
    roundingMode: 'NONE' | 'NEAREST_RUPEE' | 'NEAREST_0_50';
    invoicePrefix: string;
    maxCashierDiscountPct: number;
    defaultReturnWindowDays: number;
    loyaltyEarnPer100: number;
    loyaltyPointValue: number;
    paymentMethods: PaymentMethodConfig[];
    returnPolicy: string;
    invoiceFooter: string;
    paymentInstructions?: string;
    autoEmailInvoice?: boolean;
    enableInterStateGst: boolean;
    requireCounterSession: boolean;
  };
  invoiceTemplate: {
    defaultFormat: 'THERMAL_80' | 'THERMAL_58' | 'A4';
    templateStyle?: 'CLASSIC' | 'MODERN' | 'COMPACT';
    headerTitle: string;
    showLogo: boolean;
    showGstin: boolean;
    showHsn: boolean;
    showMrp: boolean;
    showDiscount: boolean;
    showTaxBreakdown: boolean;
    showCashier: boolean;
    showCustomerDetails: boolean;
    showBarcode: boolean;
    showLoyaltySummary: boolean;
    showReturnPolicy: boolean;
    customLabels: Record<string, string>;
  };
  notificationTemplates: {
    otpEmailSubject: string;
    otpEmailBody: string;
    invoiceEmailSubject: string;
    invoiceEmailBody: string;
    whatsappInvoiceTemplate: string;
    lowStockAlertTemplate: string;
  };
}

export const DEFAULT_APP_CONFIG: AppConfigPayload = {
  labelOverrides: { en: {}, ta: {} },
  fieldRules: {
    product: {
      barcode: { required: false, visible: true },
      hsnCode: { required: false, visible: true },
      categoryId: { required: false, visible: true },
      brandId: { required: false, visible: true },
      wholesalePrice: { required: false, visible: true },
      description: { required: false, visible: true },
    },
    customer: {
      phone: { required: false, visible: true },
      email: { required: false, visible: true },
      gstin: { required: false, visible: true },
      address: { required: false, visible: true },
    },
    supplier: {
      contactPerson: { required: false, visible: true },
      phone: { required: true, visible: true },
      email: { required: false, visible: true },
      gstin: { required: false, visible: true },
      address: { required: false, visible: true },
    },
  },
  enabledModules: {
    dashboard: true,
    pos: true,
    invoices: true,
    products: true,
    inventory: true,
    suppliers: true,
    purchases: true,
    customers: true,
    returns: true,
    expenses: true,
    reports: true,
    branches: true,
    users: true,
    admin: true,
    subscription: true,
    saas: true,
  },
  dashboardWidgets: [
    { id: 'today_sales', titleKey: 'dashboard.todaySales', visible: true, order: 1, size: 'sm' },
    { id: 'today_invoices', titleKey: 'dashboard.todayBills', visible: true, order: 2, size: 'sm' },
    { id: 'low_stock', titleKey: 'dashboard.lowStock', visible: true, order: 3, size: 'sm' },
    { id: 'expiring_soon', titleKey: 'dashboard.expiringSoon', visible: true, order: 4, size: 'sm' },
    { id: 'sales_trend', titleKey: 'dashboard.salesTrend', visible: true, order: 5, size: 'lg' },
    { id: 'payment_split', titleKey: 'dashboard.paymentSplit', visible: true, order: 6, size: 'md' },
    { id: 'top_products', titleKey: 'dashboard.topProducts', visible: true, order: 7, size: 'md' },
    { id: 'recent_invoices', titleKey: 'dashboard.recentInvoices', visible: true, order: 8, size: 'md' },
  ],
  navMenus: [
    { id: 'dashboard', labelKey: 'nav.dashboard', path: '/', icon: 'LayoutDashboard', module: 'dashboard', permission: 'dashboard.view', visible: true, order: 1 },
    { id: 'pos', labelKey: 'nav.pos', path: '/pos', icon: 'ShoppingCart', module: 'pos', permission: 'pos.access', visible: true, order: 2 },
    { id: 'invoices', labelKey: 'nav.invoices', path: '/invoices', icon: 'Receipt', module: 'invoices', permission: 'invoices.view', visible: true, order: 3 },
    { id: 'products', labelKey: 'nav.products', path: '/products', icon: 'Package', module: 'products', permission: 'products.view', visible: true, order: 4 },
    { id: 'inventory', labelKey: 'nav.inventory', path: '/inventory', icon: 'Warehouse', module: 'inventory', permission: 'inventory.view', visible: true, order: 5 },
    { id: 'purchases', labelKey: 'nav.purchases', path: '/purchases', icon: 'ClipboardList', module: 'purchases', permission: 'purchases.view', visible: true, order: 6 },
    { id: 'customers', labelKey: 'nav.customers', path: '/customers', icon: 'Users', module: 'customers', permission: 'customers.view', visible: true, order: 7 },
    { id: 'suppliers', labelKey: 'nav.suppliers', path: '/suppliers', icon: 'Truck', module: 'suppliers', permission: 'suppliers.view', visible: true, order: 8 },
    { id: 'returns', labelKey: 'nav.returns', path: '/returns', icon: 'RotateCcw', module: 'returns', permission: 'returns.view', visible: true, order: 9 },
    { id: 'reports', labelKey: 'nav.reports', path: '/reports', icon: 'BarChart3', module: 'reports', permission: 'reports.sales', visible: true, order: 10 },
    { id: 'admin', labelKey: 'nav.admin', path: '/admin', icon: 'Sliders', module: 'admin', permission: 'admin.config', visible: true, order: 11 },
  ],
  themeConfig: {
    businessName: 'BILZET',
    tagline: 'Smart Retail Billing & Inventory Suite',
    logoUrl: '',
    signatureUrl: '',
    sealUrl: '',
    mode: 'light',
    primaryColor: '#0F766E',
    accentColor: '#F59E0B',
    fontFamily: 'Inter',
    borderRadius: '0.75rem',
    compactDensity: false,
  },
  billingRules: {
    currency: 'INR',
    currencySymbol: '₹',
    locale: 'en',
    taxInclusiveDefault: true,
    allowNegativeStock: false,
    roundingMode: 'NEAREST_RUPEE',
    invoicePrefix: 'INV',
    maxCashierDiscountPct: 10,
    defaultReturnWindowDays: 14,
    loyaltyEarnPer100: 1,
    loyaltyPointValue: 1,
    paymentMethods: [
      { code: 'CASH', label: 'Cash', enabled: true, requiresReference: false },
      { code: 'UPI', label: 'UPI / QR', enabled: true, requiresReference: true },
      { code: 'CARD', label: 'Card', enabled: true, requiresReference: true },
      { code: 'STORE_CREDIT', label: 'Store Credit', enabled: true, requiresReference: false },
      { code: 'CREDIT', label: 'Customer Credit (Due)', enabled: true, requiresReference: false, isCredit: true },
    ],
    returnPolicy: 'Goods once sold can be exchanged or returned within 14 days with original invoice in undamaged condition.',
    invoiceFooter: 'Thank you for shopping with us! Visit again.',
    paymentInstructions: '',
    autoEmailInvoice: false,
    enableInterStateGst: true,
    requireCounterSession: false,
  },
  invoiceTemplate: {
    defaultFormat: 'THERMAL_80',
    templateStyle: 'CLASSIC',
    headerTitle: 'TAX INVOICE',
    showLogo: true,
    showGstin: true,
    showHsn: true,
    showMrp: true,
    showDiscount: true,
    showTaxBreakdown: true,
    showCashier: true,
    showCustomerDetails: true,
    showBarcode: true,
    showLoyaltySummary: true,
    showReturnPolicy: true,
    customLabels: {
      invoiceNo: 'Invoice No',
      date: 'Date & Time',
      cashier: 'Cashier',
      customer: 'Customer',
      grandTotal: 'Grand Total',
      amountReceived: 'Amount Received',
      change: 'Balance / Change',
      taxSummary: 'GST Tax Summary',
    },
  },
  notificationTemplates: {
    otpEmailSubject: '{{businessName}} - Your One-Time Login Code',
    otpEmailBody: 'Hello {{name}},\n\nYour verification OTP is {{otp}}. It expires in {{ttlMinutes}} minutes.\n\nIf you did not request this login, please ignore this email.',
    invoiceEmailSubject: 'Invoice {{invoiceNumber}} from {{businessName}}',
    invoiceEmailBody: 'Dear {{customerName}},\n\nThank you for your purchase! Please find attached invoice {{invoiceNumber}} for {{grandTotal}} dated {{date}}.\n\nRegards,\n{{businessName}}',
    whatsappInvoiceTemplate: 'Thank you for shopping at {{businessName}}! Invoice: {{invoiceNumber}} | Date: {{date}} | Total: {{grandTotal}} | Status: {{paymentStatus}}.',
    lowStockAlertTemplate: 'Low stock alert at {{branchName}}: {{productName}} (SKU: {{sku}}) is at {{qty}} (Reorder: {{reorderLevel}}).',
  },
};

export const DEFAULT_TRANSLATIONS: Record<'en' | 'ta', Array<{ key: string; namespace: string; value: string }>> = {
  en: [
    // App & Auth
    { key: 'app.title', namespace: 'common', value: 'BILZET' },
    { key: 'app.subtitle', namespace: 'common', value: 'Point of Sale, Billing & Inventory Management' },
    { key: 'auth.loginTitle', namespace: 'auth', value: 'Sign in with Email OTP' },
    { key: 'auth.loginSubtitle', namespace: 'auth', value: 'Enter your registered work email to receive a one-time verification code.' },
    { key: 'auth.emailLabel', namespace: 'auth', value: 'Work Email Address' },
    { key: 'auth.emailPlaceholder', namespace: 'auth', value: 'you@company.com' },
    { key: 'auth.sendOtp', namespace: 'auth', value: 'Send OTP' },
    { key: 'auth.otpLabel', namespace: 'auth', value: 'Enter 6-digit OTP' },
    { key: 'auth.verifySignIn', namespace: 'auth', value: 'Verify & Sign In' },
    { key: 'auth.resendOtp', namespace: 'auth', value: 'Resend OTP' },
    { key: 'auth.changeEmail', namespace: 'auth', value: 'Change Email' },
    { key: 'auth.logout', namespace: 'auth', value: 'Sign Out' },

    // Navigation
    { key: 'nav.dashboard', namespace: 'nav', value: 'Dashboard' },
    { key: 'nav.pos', namespace: 'nav', value: 'POS Billing' },
    { key: 'nav.invoices', namespace: 'nav', value: 'Invoices' },
    { key: 'nav.products', namespace: 'nav', value: 'Products' },
    { key: 'nav.inventory', namespace: 'nav', value: 'Inventory' },
    { key: 'nav.purchases', namespace: 'nav', value: 'Purchases' },
    { key: 'nav.customers', namespace: 'nav', value: 'Customers' },
    { key: 'nav.suppliers', namespace: 'nav', value: 'Suppliers' },
    { key: 'nav.returns', namespace: 'nav', value: 'Returns' },
    { key: 'nav.reports', namespace: 'nav', value: 'Reports' },
    { key: 'nav.admin', namespace: 'nav', value: 'Control Center' },

    // Common Actions
    { key: 'common.save', namespace: 'common', value: 'Save' },
    { key: 'common.cancel', namespace: 'common', value: 'Cancel' },
    { key: 'common.edit', namespace: 'common', value: 'Edit' },
    { key: 'common.delete', namespace: 'common', value: 'Archive' },
    { key: 'common.restore', namespace: 'common', value: 'Restore' },
    { key: 'common.search', namespace: 'common', value: 'Search...' },
    { key: 'common.add', namespace: 'common', value: 'Add New' },
    { key: 'common.exportCsv', namespace: 'common', value: 'Export CSV' },
    { key: 'common.exportPdf', namespace: 'common', value: 'Export PDF' },
    { key: 'common.print', namespace: 'common', value: 'Print' },
    { key: 'common.loading', namespace: 'common', value: 'Loading...' },
    { key: 'common.noData', namespace: 'common', value: 'No records found.' },
    { key: 'common.confirm', namespace: 'common', value: 'Confirm' },
    { key: 'common.close', namespace: 'common', value: 'Close' },
    { key: 'common.actions', namespace: 'common', value: 'Actions' },
    { key: 'common.status', namespace: 'common', value: 'Status' },
    { key: 'common.allBranches', namespace: 'common', value: 'All Branches' },
    { key: 'common.refresh', namespace: 'common', value: 'Refresh' },

    // Dashboard
    { key: 'dashboard.title', namespace: 'dashboard', value: 'Business Dashboard' },
    { key: 'dashboard.todaySales', namespace: 'dashboard', value: "Today's Sales" },
    { key: 'dashboard.todayBills', namespace: 'dashboard', value: "Today's Invoices" },
    { key: 'dashboard.lowStock', namespace: 'dashboard', value: 'Low Stock Items' },
    { key: 'dashboard.expiringSoon', namespace: 'dashboard', value: 'Expiring Soon (30d)' },
    { key: 'dashboard.salesTrend', namespace: 'dashboard', value: 'Sales Trend (7 Days)' },
    { key: 'dashboard.paymentSplit', namespace: 'dashboard', value: 'Payment Methods' },
    { key: 'dashboard.topProducts', namespace: 'dashboard', value: 'Top Selling Products' },
    { key: 'dashboard.recentInvoices', namespace: 'dashboard', value: 'Recent Invoices' },

    // POS Billing (Highest Priority)
    { key: 'pos.newBill', namespace: 'pos', value: 'NEW BILL' },
    { key: 'pos.searchPlaceholder', namespace: 'pos', value: 'Search product name, SKU or scan barcode (F2)...' },
    { key: 'pos.allCategories', namespace: 'pos', value: 'All Categories' },
    { key: 'pos.frequentItems', namespace: 'pos', value: 'Frequent Items' },
    { key: 'pos.walkInCustomer', namespace: 'pos', value: 'Walk-in Customer' },
    { key: 'pos.retail', namespace: 'pos', value: 'Retail' },
    { key: 'pos.wholesale', namespace: 'pos', value: 'Wholesale' },
    { key: 'pos.holdBill', namespace: 'pos', value: 'Hold Bill' },
    { key: 'pos.heldBills', namespace: 'pos', value: 'Held Bills' },
    { key: 'pos.subtotal', namespace: 'pos', value: 'Subtotal' },
    { key: 'pos.itemDiscount', namespace: 'pos', value: 'Item Discount' },
    { key: 'pos.billDiscount', namespace: 'pos', value: 'Bill Discount' },
    { key: 'pos.taxableAmount', namespace: 'pos', value: 'Taxable Value' },
    { key: 'pos.cgst', namespace: 'pos', value: 'CGST' },
    { key: 'pos.sgst', namespace: 'pos', value: 'SGST' },
    { key: 'pos.igst', namespace: 'pos', value: 'IGST' },
    { key: 'pos.rounding', namespace: 'pos', value: 'Round Off' },
    { key: 'pos.grandTotal', namespace: 'pos', value: 'Grand Total' },
    { key: 'pos.checkout', namespace: 'pos', value: 'CHECKOUT & PAY' },
    { key: 'pos.amountReceived', namespace: 'pos', value: 'Amount Received' },
    { key: 'pos.changeDue', namespace: 'pos', value: 'Balance / Change' },
    { key: 'pos.emptyCart', namespace: 'pos', value: 'Scan a barcode or tap a product card to start billing.' },
    { key: 'pos.outOfStock', namespace: 'pos', value: 'Out of stock' },
    { key: 'pos.inStock', namespace: 'pos', value: 'In stock' },
    { key: 'pos.openCounter', namespace: 'pos', value: 'Open Counter' },
    { key: 'pos.closeCounter', namespace: 'pos', value: 'Close Counter' },
    { key: 'pos.interStateGst', namespace: 'pos', value: 'Inter-State (IGST)' },
    { key: 'pos.splitPayment', namespace: 'pos', value: 'Split Payment' },
    { key: 'pos.completeSale', namespace: 'pos', value: 'Complete Sale' },

    // Products & Inventory
    { key: 'products.title', namespace: 'products', value: 'Product Management' },
    { key: 'products.addProduct', namespace: 'products', value: 'Add Product' },
    { key: 'products.sku', namespace: 'products', value: 'SKU' },
    { key: 'products.barcode', namespace: 'products', value: 'Barcode' },
    { key: 'products.hsn', namespace: 'products', value: 'HSN Code' },
    { key: 'products.sellingPrice', namespace: 'products', value: 'Selling Price' },
    { key: 'products.mrp', namespace: 'products', value: 'MRP' },
    { key: 'products.gstRate', namespace: 'products', value: 'GST %' },
    { key: 'inventory.title', namespace: 'inventory', value: 'Inventory Management' },
    { key: 'inventory.adjustStock', namespace: 'inventory', value: 'Adjust Stock' },
    { key: 'inventory.transferStock', namespace: 'inventory', value: 'Stock Transfer' },
    { key: 'inventory.valuation', namespace: 'inventory', value: 'Inventory Valuation' },
    { key: 'inventory.movements', namespace: 'inventory', value: 'Movement History' },

    // Invoices, Returns, Reports, Admin
    { key: 'invoices.title', namespace: 'invoices', value: 'Invoices & Receipts' },
    { key: 'invoices.thermalReceipt', namespace: 'invoices', value: 'Thermal Receipt' },
    { key: 'invoices.a4Invoice', namespace: 'invoices', value: 'A4 Invoice' },
    { key: 'invoices.shareEmail', namespace: 'invoices', value: 'Email Invoice' },
    { key: 'invoices.shareWhatsApp', namespace: 'invoices', value: 'WhatsApp Share' },
    { key: 'returns.title', namespace: 'returns', value: 'Returns, Refunds & Exchanges' },
    { key: 'returns.newReturn', namespace: 'returns', value: 'New Return' },
    { key: 'returns.approve', namespace: 'returns', value: 'Approve Return' },
    { key: 'reports.title', namespace: 'reports', value: 'Reports & Analytics' },
    { key: 'admin.title', namespace: 'admin', value: 'Super Admin Control Center' },
    { key: 'admin.saveConfig', namespace: 'admin', value: 'Save & Publish Version' },
    { key: 'admin.resetDefaults', namespace: 'admin', value: 'Reset to Defaults' },
    { key: 'admin.restoreVersion', namespace: 'admin', value: 'Restore Version' },
  ],
  ta: [
    // App & Auth
    { key: 'app.title', namespace: 'common', value: 'ரீடெயில் பிஓஎஸ் எண்டர்பிரைஸ்' },
    { key: 'app.subtitle', namespace: 'common', value: 'விற்பனை முனை, பில்லிங் மற்றும் சரக்கு மேலாண்மை' },
    { key: 'auth.loginTitle', namespace: 'auth', value: 'மின்னஞ்சல் OTP மூலம் உள்நுழைக' },
    { key: 'auth.loginSubtitle', namespace: 'auth', value: 'ஒருமுறை கடவுச்சொல் (OTP) பெற உங்கள் பதிவு செய்யப்பட்ட மின்னஞ்சலை உள்ளிடவும்.' },
    { key: 'auth.emailLabel', namespace: 'auth', value: 'பணி மின்னஞ்சல் முகவரி' },
    { key: 'auth.emailPlaceholder', namespace: 'auth', value: 'you@company.com' },
    { key: 'auth.sendOtp', namespace: 'auth', value: 'OTP அனுப்பு' },
    { key: 'auth.otpLabel', namespace: 'auth', value: '6 இலக்க OTP உள்ளிடவும்' },
    { key: 'auth.verifySignIn', namespace: 'auth', value: 'சரிபார்த்து உள்நுழை' },
    { key: 'auth.resendOtp', namespace: 'auth', value: 'மீண்டும் OTP அனுப்பு' },
    { key: 'auth.changeEmail', namespace: 'auth', value: 'மின்னஞ்சலை மாற்று' },
    { key: 'auth.logout', namespace: 'auth', value: 'வெளியேறு' },

    // Navigation
    { key: 'nav.dashboard', namespace: 'nav', value: 'முகப்பு பலகை' },
    { key: 'nav.pos', namespace: 'nav', value: 'பில்லிங் (POS)' },
    { key: 'nav.invoices', namespace: 'nav', value: 'விலைப்பட்டியல்கள்' },
    { key: 'nav.products', namespace: 'nav', value: 'பொருட்கள்' },
    { key: 'nav.inventory', namespace: 'nav', value: 'சரக்கு நிலை' },
    { key: 'nav.purchases', namespace: 'nav', value: 'கொள்முதல்' },
    { key: 'nav.customers', namespace: 'nav', value: 'வாடிக்கையாளர்கள்' },
    { key: 'nav.suppliers', namespace: 'nav', value: 'விநியோகஸ்தர்கள்' },
    { key: 'nav.returns', namespace: 'nav', value: 'திருப்பங்கள்' },
    { key: 'nav.reports', namespace: 'nav', value: 'அறிக்கைகள்' },
    { key: 'nav.admin', namespace: 'nav', value: 'கட்டுப்பாட்டு மையம்' },

    // Common Actions
    { key: 'common.save', namespace: 'common', value: 'சேமி' },
    { key: 'common.cancel', namespace: 'common', value: 'ரத்து' },
    { key: 'common.edit', namespace: 'common', value: 'திருத்து' },
    { key: 'common.delete', namespace: 'common', value: 'காப்பகப்படுத்து' },
    { key: 'common.restore', namespace: 'common', value: 'மீட்டமை' },
    { key: 'common.search', namespace: 'common', value: 'தேடு...' },
    { key: 'common.add', namespace: 'common', value: 'புதியது சேர்' },
    { key: 'common.exportCsv', namespace: 'common', value: 'CSV பதிவிறக்கு' },
    { key: 'common.exportPdf', namespace: 'common', value: 'PDF பதிவிறக்கு' },
    { key: 'common.print', namespace: 'common', value: 'அச்சிடு' },
    { key: 'common.loading', namespace: 'common', value: 'ஏற்றுகிறது...' },
    { key: 'common.noData', namespace: 'common', value: 'தரவு எதுவும் இல்லை.' },
    { key: 'common.confirm', namespace: 'common', value: 'உறுதிப்படுத்து' },
    { key: 'common.close', namespace: 'common', value: 'மூடு' },
    { key: 'common.actions', namespace: 'common', value: 'செயல்கள்' },
    { key: 'common.status', namespace: 'common', value: 'நிலை' },
    { key: 'common.allBranches', namespace: 'common', value: 'அனைத்து கிளைகள்' },
    { key: 'common.refresh', namespace: 'common', value: 'புதுப்பி' },

    // Dashboard
    { key: 'dashboard.title', namespace: 'dashboard', value: 'வணிக முகப்பு பலகை' },
    { key: 'dashboard.todaySales', namespace: 'dashboard', value: 'இன்றைய விற்பனை' },
    { key: 'dashboard.todayBills', namespace: 'dashboard', value: 'இன்றைய பில்கள்' },
    { key: 'dashboard.lowStock', namespace: 'dashboard', value: 'குறைந்த சரக்கு பொருட்கள்' },
    { key: 'dashboard.expiringSoon', namespace: 'dashboard', value: 'காலாவதி ஆகவுள்ளவை (30 நா)' },
    { key: 'dashboard.salesTrend', namespace: 'dashboard', value: 'விற்பனை போக்கு (7 நாட்கள்)' },
    { key: 'dashboard.paymentSplit', namespace: 'dashboard', value: 'கட்டண முறைகள்' },
    { key: 'dashboard.topProducts', namespace: 'dashboard', value: 'அதிகம் விற்பனையானவை' },
    { key: 'dashboard.recentInvoices', namespace: 'dashboard', value: 'சமீபத்திய பில்கள்' },

    // POS Billing
    { key: 'pos.newBill', namespace: 'pos', value: 'புதிய பில்' },
    { key: 'pos.searchPlaceholder', namespace: 'pos', value: 'பொருள் பெயர், SKU அல்லது பார்கோடு ஸ்கேன் செய்க (F2)...' },
    { key: 'pos.allCategories', namespace: 'pos', value: 'அனைத்து வகைகள்' },
    { key: 'pos.frequentItems', namespace: 'pos', value: 'அடிக்கடி விற்கப்படும் பொருட்கள்' },
    { key: 'pos.walkInCustomer', namespace: 'pos', value: 'நேரடி வாடிக்கையாளர்' },
    { key: 'pos.retail', namespace: 'pos', value: 'சில்லறை' },
    { key: 'pos.wholesale', namespace: 'pos', value: 'மொத்த விற்பனை' },
    { key: 'pos.holdBill', namespace: 'pos', value: 'பில் நிறுத்து' },
    { key: 'pos.heldBills', namespace: 'pos', value: 'நிறுத்தப்பட்ட பில்கள்' },
    { key: 'pos.subtotal', namespace: 'pos', value: 'உப மொத்தம்' },
    { key: 'pos.itemDiscount', namespace: 'pos', value: 'பொருள் தள்ளுபடி' },
    { key: 'pos.billDiscount', namespace: 'pos', value: 'பில் தள்ளுபடி' },
    { key: 'pos.taxableAmount', namespace: 'pos', value: 'வரிக்குரிய தொகை' },
    { key: 'pos.cgst', namespace: 'pos', value: 'CGST' },
    { key: 'pos.sgst', namespace: 'pos', value: 'SGST' },
    { key: 'pos.igst', namespace: 'pos', value: 'IGST' },
    { key: 'pos.rounding', namespace: 'pos', value: 'முழுமையாக்கம்' },
    { key: 'pos.grandTotal', namespace: 'pos', value: 'மொத்தத் தொகை' },
    { key: 'pos.checkout', namespace: 'pos', value: 'பில் முடி & பணம் பெறு' },
    { key: 'pos.amountReceived', namespace: 'pos', value: 'பெறப்பட்ட தொகை' },
    { key: 'pos.changeDue', namespace: 'pos', value: 'மீதித் தொகை' },
    { key: 'pos.emptyCart', namespace: 'pos', value: 'பில்லிங் தொடங்க பார்கோடை ஸ்கேன் செய்யவும் அல்லது பொருளைத் தட்டவும்.' },
    { key: 'pos.outOfStock', namespace: 'pos', value: 'சரக்கு இல்லை' },
    { key: 'pos.inStock', namespace: 'pos', value: 'சரக்கில் உள்ளது' },
    { key: 'pos.openCounter', namespace: 'pos', value: 'கவுண்டர் திற' },
    { key: 'pos.closeCounter', namespace: 'pos', value: 'கவுண்டர் மூடு' },
    { key: 'pos.interStateGst', namespace: 'pos', value: 'வெளிமாநில GST (IGST)' },
    { key: 'pos.splitPayment', namespace: 'pos', value: 'பிரிப்பு கட்டணம்' },
    { key: 'pos.completeSale', namespace: 'pos', value: 'விற்பனையை முடி' },

    // Products & Inventory
    { key: 'products.title', namespace: 'products', value: 'பொருள் மேலாண்மை' },
    { key: 'products.addProduct', namespace: 'products', value: 'பொருள் சேர்' },
    { key: 'products.sku', namespace: 'products', value: 'SKU' },
    { key: 'products.barcode', namespace: 'products', value: 'பார்கோடு' },
    { key: 'products.hsn', namespace: 'products', value: 'HSN குறியீடு' },
    { key: 'products.sellingPrice', namespace: 'products', value: 'விற்பனை விலை' },
    { key: 'products.mrp', namespace: 'products', value: 'MRP' },
    { key: 'products.gstRate', namespace: 'products', value: 'GST %' },
    { key: 'inventory.title', namespace: 'inventory', value: 'சரக்கு மேலாண்மை' },
    { key: 'inventory.adjustStock', namespace: 'inventory', value: 'சரக்கு சரிசெய்' },
    { key: 'inventory.transferStock', namespace: 'inventory', value: 'சரக்கு மாற்றம்' },
    { key: 'inventory.valuation', namespace: 'inventory', value: 'சரக்கு மதிப்பீடு' },
    { key: 'inventory.movements', namespace: 'inventory', value: 'சரக்கு நகர்வு வரலாறு' },

    // Invoices, Returns, Reports, Admin
    { key: 'invoices.title', namespace: 'invoices', value: 'விலைப்பட்டியல்கள் மற்றும் ரசீதுகள்' },
    { key: 'invoices.thermalReceipt', namespace: 'invoices', value: 'தெர்மல் ரசீது' },
    { key: 'invoices.a4Invoice', namespace: 'invoices', value: 'A4 விலைப்பட்டியல்' },
    { key: 'invoices.shareEmail', namespace: 'invoices', value: 'மின்னஞ்சலில் அனுப்பு' },
    { key: 'invoices.shareWhatsApp', namespace: 'invoices', value: 'வாட்ஸ்அப்பில் பகிர்' },
    { key: 'returns.title', namespace: 'returns', value: 'திருப்பங்கள் மற்றும் மாற்றங்கள்' },
    { key: 'returns.newReturn', namespace: 'returns', value: 'புதிய திருப்பம்' },
    { key: 'returns.approve', namespace: 'returns', value: 'ஒப்புதல் அளி' },
    { key: 'reports.title', namespace: 'reports', value: 'அறிக்கைகள் மற்றும் பகுப்பாய்வு' },
    { key: 'admin.title', namespace: 'admin', value: 'சூப்பர் அட்மின் கட்டுப்பாட்டு மையம்' },
    { key: 'admin.saveConfig', namespace: 'admin', value: 'சேமி & பதிப்பு வெளியிடு' },
    { key: 'admin.resetDefaults', namespace: 'admin', value: 'இயல்புநிலைக்கு மீட்டமை' },
    { key: 'admin.restoreVersion', namespace: 'admin', value: 'பதிப்பை மீட்டமை' },
  ],
};
