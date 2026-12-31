export type Locale = 'en' | 'ta';
export type DiscountType = 'NONE' | 'PERCENT' | 'FLAT';

export interface UserProfile {
  id: string;
  tenantId?: string | null;
  dealerId?: string | null;
  email: string;
  name: string;
  employeeCode?: string | null;
  roleKey: string;
  roleName: string;
  branchId: string | null;
  activeBranchId: string | null;
  preferredLocale: Locale;
  mustChangePassword?: boolean;
  permissions: string[];
}

export interface BranchInfo {
  id: string;
  code: string;
  name: string;
  city?: string;
  stateCode?: string;
  gstin?: string;
  address?: string;
  phone?: string;
}

export interface TenantEntitlements {
  tenantId: string;
  tenantName: string;
  isActive: boolean;
  currentPlanCode: string;
  currentPlanName: string;
  effectivePlanCode: string;
  effectivePlanName: string;
  subscriptionStatus: string;
  isTrialing: boolean;
  trialUsed?: boolean;
  trialDaysTotal: number;
  trialDaysRemaining: number;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  features: Record<string, boolean>;
  limits: {
    maxBranches: number;
    maxUsers: number;
    maxProducts: number;
    maxInvoicesPerMonth: number;
  };
  usage: {
    branches: number;
    users: number;
    products: number;
    invoicesThisMonth: number;
  };
  unreadNotifications: Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    sentAt: string;
  }>;
}

export interface SubscriptionPlanInfo {
  id: string;
  code: 'FREE' | 'SILVER' | 'GOLD';
  name: string;
  tagline: string;
  description: string;
  priceInr: number;
  gstRate: number;
  gstAmount: number;
  totalPayable: number;
  billingCycle: 'FREE' | 'ANNUAL' | 'MONTHLY';
  durationDays: number;
  trialDays: number;
  isRecommended: boolean;
  limits: {
    maxBranches: number;
    maxUsers: number;
    maxProducts: number;
    maxInvoicesPerMonth: number;
  };
  features: Record<string, boolean>;
}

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

export interface AppConfig {
  id?: string;
  version: number;
  summary: string;
  createdAt?: string;
  labelOverrides: { en: Record<string, string>; ta: Record<string, string> };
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
    locale: Locale;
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

export interface ProductItem {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  hsnCode: string;
  imageUrl?: string | null;
  description?: string;
  categoryId?: string | null;
  subcategoryId?: string | null;
  brandId?: string | null;
  unitId?: string;
  unit: { id: string; code: string; name: string; allowDecimalQty: boolean };
  category?: { id: string; name: string } | null;
  subcategory?: { id: string; name: string } | null;
  brand?: { id: string; name: string } | null;
  purchasePrice: number;
  sellingPrice: number;
  mrp: number;
  wholesalePrice: number;
  gstRate: number;
  taxInclusive: boolean;
  minStockLevel: number;
  reorderLevel: number;
  isFrequentlySold: boolean;
  isActive: boolean;
  stockOnHand: number;
  isLowStock?: boolean;
  variants: Array<{
    id: string;
    name: string;
    sku: string;
    barcode?: string | null;
    purchasePrice: number;
    sellingPrice: number;
    mrp: number;
    wholesalePrice: number;
    stockOnHand: number;
  }>;
}

export interface CustomerItem {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  stateCode: string;
  logoUrl?: string | null;
  groupId?: string | null;
  group?: { id: string; name: string; discountPct: number } | null;
  loyaltyPoints: number;
  storeCredit: number;
  outstandingBalance: number;
  invoiceCount?: number;
}
