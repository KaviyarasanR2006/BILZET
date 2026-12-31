import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient, Prisma } from '@prisma/client';
import { PERMISSIONS, ROLE_DEFINITIONS } from '../src/config/permissions.js';
import { DEFAULT_APP_CONFIG, DEFAULT_TRANSLATIONS } from '../src/config/defaults.js';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../src/config/plans.js';
import { calculateBill } from '../src/lib/billing.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const prisma = new PrismaClient();

function stockKey(branchId: string, productId: string, variantId?: string | null): string {
  return `${branchId}::${productId}::${variantId ?? 'BASE'}`;
}

async function seedSystemMetadata() {
  console.log('Seeding permissions & roles...');
  const permMap = new Map<string, string>();
  for (const p of PERMISSIONS) {
    const rec = await prisma.permission.upsert({
      where: { key: p.key },
      update: { module: p.module, description: p.description },
      create: p,
    });
    permMap.set(rec.key, rec.id);
  }

  const roleMap = new Map<string, string>();
  for (const r of ROLE_DEFINITIONS) {
    const role = await prisma.role.upsert({
      where: { key: r.key },
      update: { name: r.name, description: r.description, isSystem: r.isSystem },
      create: { key: r.key, name: r.name, description: r.description, isSystem: r.isSystem },
    });
    roleMap.set(role.key, role.id);

    for (const pk of r.permissions) {
      const pid = permMap.get(pk);
      if (pid) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: pid } },
          update: {},
          create: { roleId: role.id, permissionId: pid },
        });
      }
    }
  }

  console.log('Seeding translations (EN & TA)...');
  for (const locale of ['en', 'ta'] as const) {
    for (const entry of DEFAULT_TRANSLATIONS[locale]) {
      await prisma.translation.upsert({
        where: { locale_key: { locale, key: entry.key } },
        update: { namespace: entry.namespace },
        create: { locale, key: entry.key, namespace: entry.namespace, value: entry.value },
      });
    }
  }

  console.log('Seeding units...');
  const unitDefs = [
    { code: 'PCS', name: 'Piece', allowDecimalQty: false },
    { code: 'KG', name: 'Kilogram', allowDecimalQty: true },
    { code: 'G', name: 'Gram', allowDecimalQty: true },
    { code: 'L', name: 'Litre', allowDecimalQty: true },
    { code: 'ML', name: 'Millilitre', allowDecimalQty: true },
    { code: 'PKT', name: 'Packet', allowDecimalQty: false },
    { code: 'BOX', name: 'Box', allowDecimalQty: false },
  ];
  const unitMap = new Map<string, string>();
  for (const u of unitDefs) {
    const unit = await prisma.unit.upsert({
      where: { code: u.code },
      update: { name: u.name, allowDecimalQty: u.allowDecimalQty },
      create: u,
    });
    unitMap.set(u.code, unit.id);
  }

  console.log('Ensuring active AppConfig...');
  const existingConfig = await prisma.appConfig.findFirst({ where: { scope: 'GLOBAL' } });
  if (!existingConfig) {
    await prisma.appConfig.create({
      data: {
        scope: 'GLOBAL',
        isActive: true,
        labelOverrides: DEFAULT_APP_CONFIG.labelOverrides as unknown as Prisma.InputJsonValue,
        fieldRules: DEFAULT_APP_CONFIG.fieldRules as unknown as Prisma.InputJsonValue,
        enabledModules: DEFAULT_APP_CONFIG.enabledModules as unknown as Prisma.InputJsonValue,
        dashboardWidgets: DEFAULT_APP_CONFIG.dashboardWidgets as unknown as Prisma.InputJsonValue,
        navMenus: DEFAULT_APP_CONFIG.navMenus as unknown as Prisma.InputJsonValue,
        themeConfig: DEFAULT_APP_CONFIG.themeConfig as unknown as Prisma.InputJsonValue,
        billingRules: DEFAULT_APP_CONFIG.billingRules as unknown as Prisma.InputJsonValue,
        invoiceTemplate: DEFAULT_APP_CONFIG.invoiceTemplate as unknown as Prisma.InputJsonValue,
        notificationTemplates: DEFAULT_APP_CONFIG.notificationTemplates as unknown as Prisma.InputJsonValue,
        summary: 'Default system configuration v1',
      },
    });
  }

  console.log('Seeding SaaS platform config & subscription plans...');
  await prisma.platformConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      platformName: 'RetailPOS Enterprise',
      supportEmail: 'support@retailpos.local',
      defaultTrialDays: 30,
      defaultGstRate: 18,
      trialGrantPlanCode: 'GOLD',
      autoDowngradeEnabled: true,
      reminderDays: [7, 3, 1],
    },
  });

  const planMap = new Map<string, string>();
  for (const p of DEFAULT_SUBSCRIPTION_PLANS) {
    const plan = await prisma.subscriptionPlan.upsert({
      where: { code: p.code },
      update: { name: p.name, tagline: p.tagline, description: p.description },
      create: {
        code: p.code,
        name: p.name,
        tagline: p.tagline,
        description: p.description,
        priceInr: p.priceInr,
        gstRate: p.gstRate,
        billingCycle: p.billingCycle,
        durationDays: p.durationDays,
        trialDays: p.trialDays,
        isRecommended: p.isRecommended,
        sortOrder: p.sortOrder,
        limits: p.limits as unknown as Prisma.InputJsonValue,
        features: p.features as unknown as Prisma.InputJsonValue,
      },
    });
    planMap.set(p.code, plan.id);
  }

  return { roleMap, unitMap, planMap };
}

async function seedDemoData(roleMap: Map<string, string>, unitMap: Map<string, string>, planMap: Map<string, string>) {
  console.log('Ensuring default SaaS tenant for flagship demo data...');
  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + 30 * 86400 * 1000);
  const defaultTenant = await prisma.tenant.upsert({
    where: { slug: 'retailpos-flagship-demo' },
    update: {},
    create: {
      slug: 'retailpos-flagship-demo',
      name: 'RetailPOS Flagship Demo',
      ownerEmail: 'storeadmin@retailpos.local',
      phone: '044-24341234',
      city: 'Chennai',
      state: 'Tamil Nadu',
      stateCode: '33',
      gstin: '33AABCR1234F1Z5',
      currentPlanId: planMap.get('FREE') ?? null,
      subscriptionStatus: 'TRIAL',
      isTrialing: true,
      trialStartsAt: now,
      trialEndsAt,
    },
  });

  const existingTrialSub = await prisma.subscription.findFirst({ where: { tenantId: defaultTenant.id } });
  if (!existingTrialSub && planMap.get('FREE')) {
    await prisma.subscription.create({
      data: {
        tenantId: defaultTenant.id,
        planId: planMap.get('FREE')!,
        status: 'TRIAL',
        isTrial: true,
        startsAt: now,
        endsAt: trialEndsAt,
        source: 'SIGNUP_TRIAL',
        notes: 'Initial 30-day Gold Premium trial on Free plan.',
      },
    });
  }

  console.log('Seeding branches & counters...');
  const mainBranch = await prisma.branch.upsert({
    where: { code: 'CHN-01' },
    update: { tenantId: defaultTenant.id },
    create: {
      tenantId: defaultTenant.id,
      code: 'CHN-01',
      name: 'Chennai Main Flagship',
      address: '142 Anna Salai, T. Nagar',
      city: 'Chennai',
      state: 'Tamil Nadu',
      stateCode: '33',
      pincode: '600017',
      phone: '044-24341234',
      email: 'chennai@retailpos.local',
      gstin: '33AABCR1234F1Z5',
    },
  });

  const branch2 = await prisma.branch.upsert({
    where: { code: 'MDU-02' },
    update: { tenantId: defaultTenant.id },
    create: {
      tenantId: defaultTenant.id,
      code: 'MDU-02',
      name: 'Madurai West Branch',
      address: '78 West Masi Street',
      city: 'Madurai',
      state: 'Tamil Nadu',
      stateCode: '33',
      pincode: '625001',
      phone: '0452-2345678',
      email: 'madurai@retailpos.local',
      gstin: '33AABCR1234F2Z4',
    },
  });

  const c1 = await prisma.counter.upsert({
    where: { branchId_code: { branchId: mainBranch.id, code: 'C1' } },
    update: {},
    create: { branchId: mainBranch.id, code: 'C1', name: 'Express Counter 1', printerWidth: 80 },
  });
  await prisma.counter.upsert({
    where: { branchId_code: { branchId: mainBranch.id, code: 'C2' } },
    update: {},
    create: { branchId: mainBranch.id, code: 'C2', name: 'Main Billing Counter 2', printerWidth: 80 },
  });
  await prisma.counter.upsert({
    where: { branchId_code: { branchId: branch2.id, code: 'C1' } },
    update: {},
    create: { branchId: branch2.id, code: 'C1', name: 'Madurai Counter 1', printerWidth: 80 },
  });

  console.log('Seeding users across all 6 roles...');
  const superAdminEmail = (process.env.SEED_SUPER_ADMIN_EMAIL || 'superadmin@retailpos.local').toLowerCase();
  const usersToSeed = [
    { email: superAdminEmail, name: process.env.SEED_SUPER_ADMIN_NAME || 'System Super Admin', code: 'EMP-001', role: 'SUPER_ADMIN', branchId: null },
    { email: 'storeadmin@retailpos.local', name: 'Karthik Sundaram', code: 'EMP-002', role: 'STORE_ADMIN', branchId: mainBranch.id },
    { email: 'manager@retailpos.local', name: 'Priya Dharshini', code: 'EMP-003', role: 'MANAGER', branchId: mainBranch.id },
    { email: 'cashier@retailpos.local', name: 'Arun Kumar', code: 'EMP-004', role: 'CASHIER', branchId: mainBranch.id },
    { email: 'inventory@retailpos.local', name: 'Meenakshi Rao', code: 'EMP-005', role: 'INVENTORY_MANAGER', branchId: mainBranch.id },
    { email: 'accountant@retailpos.local', name: 'Suresh Babu', code: 'EMP-006', role: 'ACCOUNTANT', branchId: mainBranch.id },
    { email: 'madurai.manager@retailpos.local', name: 'Vignesh Raja', code: 'EMP-007', role: 'MANAGER', branchId: branch2.id },
  ];

  const userMap = new Map<string, string>();
  for (const u of usersToSeed) {
    const tId = u.role === 'SUPER_ADMIN' ? null : defaultTenant.id;
    const existing = await prisma.user.findFirst({
      where: { OR: [{ email: u.email }, { employeeCode: u.code }] },
    });
    const rec = existing
      ? await prisma.user.update({ where: { id: existing.id }, data: { tenantId: tId } })
      : await prisma.user.create({
          data: {
            tenantId: tId,
            email: u.email,
            name: u.name,
            employeeCode: u.code,
            branchId: u.branchId,
            roleId: roleMap.get(u.role)!,
            preferredLocale: 'en',
          },
        });
    userMap.set(u.role, rec.id);
  }

  console.log('Seeding categories & brands...');
  const categories = [
    { name: 'Groceries & Staples', slug: 'groceries-staples', sortOrder: 1 },
    { name: 'Beverages', slug: 'beverages', sortOrder: 2 },
    { name: 'Dairy & Bakery', slug: 'dairy-bakery', sortOrder: 3 },
    { name: 'Snacks & Confectionery', slug: 'snacks', sortOrder: 4 },
    { name: 'Personal Care', slug: 'personal-care', sortOrder: 5 },
    { name: 'Household Essentials', slug: 'household', sortOrder: 6 },
  ];
  const catMap = new Map<string, string>();
  for (const c of categories) {
    const cat = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {},
      create: c,
    });
    catMap.set(c.slug, cat.id);
  }

  const subCats = [
    { name: 'Rice & Grains', slug: 'rice-grains', parent: 'groceries-staples' },
    { name: 'Oils & Ghee', slug: 'oils-ghee', parent: 'groceries-staples' },
    { name: 'Tea & Coffee', slug: 'tea-coffee', parent: 'beverages' },
    { name: 'Spices & Masalas', slug: 'spices-masalas', parent: 'groceries-staples' },
  ];
  for (const sc of subCats) {
    const cat = await prisma.category.upsert({
      where: { slug: sc.slug },
      update: {},
      create: { name: sc.name, slug: sc.slug, parentId: catMap.get(sc.parent) },
    });
    catMap.set(sc.slug, cat.id);
  }

  const brandNames = ['Cauvery Farms', 'Deccan Gold', 'Nilgiri Fresh', 'Aroma Roast', 'PureLeaf', 'SparkClean', 'Harvest Crest', 'VitaGlow'];
  const brandMap = new Map<string, string>();
  for (const b of brandNames) {
    const rec = await prisma.brand.upsert({
      where: { name: b },
      update: {},
      create: { name: b },
    });
    brandMap.set(b, rec.id);
  }

  console.log('Seeding customer groups & customers...');
  const grpRegular = await prisma.customerGroup.upsert({
    where: { name: 'Regular' },
    update: {},
    create: { name: 'Regular', discountPct: 0, description: 'Standard retail customers' },
  });
  const grpVip = await prisma.customerGroup.upsert({
    where: { name: 'Gold Member' },
    update: {},
    create: { name: 'Gold Member', discountPct: 3, description: 'Repeat loyalty customers' },
  });
  const grpWholesale = await prisma.customerGroup.upsert({
    where: { name: 'Wholesale Partner' },
    update: {},
    create: { name: 'Wholesale Partner', discountPct: 5, description: 'B2B bulk buyers' },
  });

  const customers = [
    { code: 'CUS-001', name: 'Lakshmi Narayanan', phone: '9840112233', email: 'lakshmi@example.com', groupId: grpVip.id, loyaltyPoints: 240, stateCode: '33' },
    { code: 'CUS-002', name: 'Senthil Murugan', phone: '9840223344', email: 'senthil@example.com', groupId: grpRegular.id, loyaltyPoints: 65, stateCode: '33' },
    { code: 'CUS-003', name: 'Ananya Textiles Pvt Ltd', phone: '9840334455', email: 'accounts@ananyatextiles.example', gstin: '33AAECA9988D1Z2', groupId: grpWholesale.id, loyaltyPoints: 500, stateCode: '33' },
    { code: 'CUS-004', name: 'Kavya Krishnan', phone: '9840445566', email: 'kavya.k@example.com', groupId: grpRegular.id, loyaltyPoints: 120, stateCode: '29' },
  ];
  const custRecords = [];
  for (const c of customers) {
    custRecords.push(await prisma.customer.upsert({ where: { code: c.code }, update: {}, create: c }));
  }

  console.log('Seeding suppliers...');
  const suppliers = [
    { code: 'SUP-001', name: 'Southern Agro Distributors', contactPerson: 'Ramesh Iyer', phone: '9444112233', email: 'sales@southernagro.example', gstin: '33AABCS1122E1Z1', address: 'Ambattur Industrial Estate, Chennai', stateCode: '33' },
    { code: 'SUP-002', name: 'Metro FMCG Wholesale', contactPerson: 'Divya Nair', phone: '9444556677', email: 'orders@metrofmcg.example', gstin: '33AAECM5544G1Z9', address: 'Guindy, Chennai', stateCode: '33' },
  ];
  const supRecords = [];
  for (const s of suppliers) {
    supRecords.push(await prisma.supplier.upsert({ where: { code: s.code }, update: {}, create: s }));
  }

  console.log('Seeding products, variants, batches, and branch stock...');
  const catalog = [
    { sku: 'GRC-001', barcode: '8901000000011', name: 'Ponni Raw Rice (1 kg)', cat: 'groceries-staples', sub: 'rice-grains', brand: 'Cauvery Farms', unit: 'KG', hsn: '1006', cost: 52, sell: 68, mrp: 75, ws: 60, gst: 0, stock1: 180, stock2: 95, freq: true },
    { sku: 'GRC-002', barcode: '8901000000028', name: 'Basmati Aged Rice (1 kg)', cat: 'groceries-staples', sub: 'rice-grains', brand: 'Harvest Crest', unit: 'KG', hsn: '1006', cost: 92, sell: 125, mrp: 140, ws: 108, gst: 5, stock1: 85, stock2: 40, freq: true },
    { sku: 'GRC-003', barcode: '8901000000035', name: 'Cold Pressed Gingelly Oil (1 L)', cat: 'groceries-staples', sub: 'oils-ghee', brand: 'Cauvery Farms', unit: 'L', hsn: '1515', cost: 310, sell: 385, mrp: 420, ws: 350, gst: 5, stock1: 42, stock2: 20, freq: true },
    { sku: 'GRC-004', barcode: '8901000000042', name: 'Pure Cow Ghee (500 ml)', cat: 'groceries-staples', sub: 'oils-ghee', brand: 'Nilgiri Fresh', unit: 'PKT', hsn: '0405', cost: 280, sell: 345, mrp: 365, ws: 315, gst: 12, stock1: 35, stock2: 18, freq: true },
    { sku: 'GRC-005', barcode: '8901000000059', name: 'Toor Dal Premium (1 kg)', cat: 'groceries-staples', sub: 'rice-grains', brand: 'Deccan Gold', unit: 'KG', hsn: '0713', cost: 132, sell: 165, mrp: 185, ws: 148, gst: 0, stock1: 60, stock2: 30, freq: true },
    { sku: 'GRC-006', barcode: '8901000000066', name: 'Idli Rava (1 kg)', cat: 'groceries-staples', sub: 'rice-grains', brand: 'Deccan Gold', unit: 'PKT', hsn: '1103', cost: 42, sell: 58, mrp: 65, ws: 50, gst: 5, stock1: 48, stock2: 25, freq: false },
    { sku: 'GRC-007', barcode: '8901000000073', name: 'Sambar Powder (200 g)', cat: 'groceries-staples', sub: 'spices-masalas', brand: 'Harvest Crest', unit: 'PKT', hsn: '0910', cost: 58, sell: 85, mrp: 95, ws: 72, gst: 5, stock1: 65, stock2: 40, freq: true },
    { sku: 'GRC-008', barcode: '8901000000080', name: 'Turmeric Powder (200 g)', cat: 'groceries-staples', sub: 'spices-masalas', brand: 'Harvest Crest', unit: 'PKT', hsn: '0910', cost: 40, sell: 60, mrp: 68, ws: 52, gst: 5, stock1: 4, stock2: 16, freq: false }, // low stock alert!
    { sku: 'GRC-009', barcode: '8901000000097', name: 'Sugar Refined (1 kg)', cat: 'groceries-staples', sub: 'rice-grains', brand: 'Deccan Gold', unit: 'KG', hsn: '1701', cost: 38, sell: 46, mrp: 52, ws: 42, gst: 5, stock1: 120, stock2: 60, freq: true },
    { sku: 'GRC-010', barcode: '8901000000103', name: 'Sea Salt Iodized (1 kg)', cat: 'groceries-staples', sub: 'spices-masalas', brand: 'Cauvery Farms', unit: 'PKT', hsn: '2501', cost: 16, sell: 24, mrp: 28, ws: 20, gst: 0, stock1: 90, stock2: 50, freq: true },
    { sku: 'BEV-001', barcode: '8901000000110', name: 'Filter Coffee Powder (250 g)', cat: 'beverages', sub: 'tea-coffee', brand: 'Aroma Roast', unit: 'PKT', hsn: '0901', cost: 118, sell: 160, mrp: 175, ws: 140, gst: 5, stock1: 55, stock2: 28, freq: true },
    { sku: 'BEV-002', barcode: '8901000000127', name: 'Nilgiri Dust Tea (500 g)', cat: 'beverages', sub: 'tea-coffee', brand: 'PureLeaf', unit: 'PKT', hsn: '0902', cost: 155, sell: 215, mrp: 235, ws: 190, gst: 5, stock1: 44, stock2: 22, freq: true },
    { sku: 'BEV-003', barcode: '8901000000134', name: 'Green Tea Bags (25s)', cat: 'beverages', sub: 'tea-coffee', brand: 'PureLeaf', unit: 'BOX', hsn: '0902', cost: 120, sell: 165, mrp: 180, ws: 145, gst: 5, stock1: 30, stock2: 14, freq: false },
    { sku: 'BEV-004', barcode: '8901000000141', name: 'Tender Coconut Water (200 ml)', cat: 'beverages', sub: 'tea-coffee', brand: 'Nilgiri Fresh', unit: 'PCS', hsn: '2202', cost: 26, sell: 40, mrp: 45, ws: 34, gst: 12, stock1: 72, stock2: 36, freq: true },
    { sku: 'DRY-001', barcode: '8901000000158', name: 'Full Cream Milk (1 L)', cat: 'dairy-bakery', sub: null, brand: 'Nilgiri Fresh', unit: 'L', hsn: '0401', cost: 54, sell: 66, mrp: 68, ws: 60, gst: 0, stock1: 28, stock2: 18, freq: true, expiresInDays: 5 }, // expiring soon!
    { sku: 'DRY-002', barcode: '8901000000165', name: 'Fresh Farm Curd (500 g)', cat: 'dairy-bakery', sub: null, brand: 'Nilgiri Fresh', unit: 'PKT', hsn: '0403', cost: 28, sell: 38, mrp: 40, ws: 33, gst: 0, stock1: 3, stock2: 12, freq: true, expiresInDays: 4 }, // low + expiring!
    { sku: 'DRY-003', barcode: '8901000000172', name: 'Whole Wheat Bread (400 g)', cat: 'dairy-bakery', sub: null, brand: 'Harvest Crest', unit: 'PKT', hsn: '1905', cost: 34, sell: 48, mrp: 50, ws: 42, gst: 0, stock1: 22, stock2: 10, freq: true, expiresInDays: 6 },
    { sku: 'DRY-004', barcode: '8901000000189', name: 'Salted Butter (100 g)', cat: 'dairy-bakery', sub: null, brand: 'Nilgiri Fresh', unit: 'PKT', hsn: '0405', cost: 44, sell: 58, mrp: 60, ws: 52, gst: 12, stock1: 36, stock2: 20, freq: false },
    { sku: 'SNK-001', barcode: '8901000000196', name: 'Roasted Cashew Salted (200 g)', cat: 'snacks', sub: null, brand: 'Harvest Crest', unit: 'PKT', hsn: '0801', cost: 195, sell: 265, mrp: 295, ws: 235, gst: 12, stock1: 24, stock2: 14, freq: false },
    { sku: 'SNK-002', barcode: '8901000000202', name: 'Madras Mixture (250 g)', cat: 'snacks', sub: null, brand: 'Cauvery Farms', unit: 'PKT', hsn: '2106', cost: 45, sell: 70, mrp: 80, ws: 58, gst: 12, stock1: 50, stock2: 30, freq: true },
    { sku: 'SNK-003', barcode: '8901000000219', name: 'Butter Biscuits Family Pack', cat: 'snacks', sub: null, brand: 'Deccan Gold', unit: 'PKT', hsn: '1905', cost: 28, sell: 40, mrp: 45, ws: 34, gst: 18, stock1: 75, stock2: 35, freq: true },
    { sku: 'SNK-004', barcode: '8901000000226', name: 'Dark Chocolate Bar (100 g)', cat: 'snacks', sub: null, brand: 'Aroma Roast', unit: 'PCS', hsn: '1806', cost: 85, sell: 125, mrp: 140, ws: 108, gst: 18, stock1: 40, stock2: 20, freq: false },
    { sku: 'PRC-001', barcode: '8901000000233', name: 'Herbal Bath Soap (125 g)', cat: 'personal-care', sub: null, brand: 'VitaGlow', unit: 'PCS', hsn: '3401', cost: 26, sell: 42, mrp: 45, ws: 35, gst: 18, stock1: 95, stock2: 45, freq: true },
    { sku: 'PRC-002', barcode: '8901000000240', name: 'Coconut Hair Oil (200 ml)', cat: 'personal-care', sub: null, brand: 'VitaGlow', unit: 'PCS', hsn: '3305', cost: 68, sell: 98, mrp: 110, ws: 84, gst: 18, stock1: 42, stock2: 22, freq: false },
    { sku: 'PRC-003', barcode: '8901000000257', name: 'Mint Fresh Toothpaste (150 g)', cat: 'personal-care', sub: null, brand: 'VitaGlow', unit: 'PCS', hsn: '3306', cost: 62, sell: 92, mrp: 100, ws: 78, gst: 18, stock1: 58, stock2: 30, freq: true },
    { sku: 'HSH-001', barcode: '8901000000264', name: 'Liquid Dishwash Gel (500 ml)', cat: 'household', sub: null, brand: 'SparkClean', unit: 'PCS', hsn: '3402', cost: 72, sell: 108, mrp: 120, ws: 94, gst: 18, stock1: 48, stock2: 24, freq: false },
    { sku: 'HSH-002', barcode: '8901000000271', name: 'Detergent Powder (1 kg)', cat: 'household', sub: null, brand: 'SparkClean', unit: 'PKT', hsn: '3402', cost: 105, sell: 148, mrp: 165, ws: 128, gst: 18, stock1: 38, stock2: 20, freq: true },
    { sku: 'HSH-003', barcode: '8901000000288', name: 'Floor Cleaner Citrus (1 L)', cat: 'household', sub: null, brand: 'SparkClean', unit: 'L', hsn: '3808', cost: 118, sell: 175, mrp: 195, ws: 150, gst: 18, stock1: 2, stock2: 14, freq: false }, // low stock!
  ];

  const productRecords = new Map<string, any>();
  const adminId = userMap.get('SUPER_ADMIN')!;
  for (const item of catalog) {
    const product = await prisma.product.upsert({
      where: { sku: item.sku },
      update: {},
      create: {
        sku: item.sku,
        barcode: item.barcode,
        name: item.name,
        hsnCode: item.hsn,
        categoryId: catMap.get(item.cat),
        subcategoryId: item.sub ? catMap.get(item.sub) : null,
        brandId: brandMap.get(item.brand),
        unitId: unitMap.get(item.unit)!,
        purchasePrice: item.cost,
        sellingPrice: item.sell,
        mrp: item.mrp,
        wholesalePrice: item.ws,
        gstRate: item.gst,
        taxInclusive: true,
        minStockLevel: 5,
        reorderLevel: 12,
        isFrequentlySold: item.freq,
      },
    });
    productRecords.set(item.sku, product);

    for (const [branch, qty] of [
      [mainBranch, item.stock1],
      [branch2, item.stock2],
    ] as const) {
      const key = stockKey(branch.id, product.id);
      const existingInv = await prisma.branchInventory.findUnique({ where: { stockKey: key } });
      if (!existingInv) {
        await prisma.branchInventory.create({
          data: {
            branchId: branch.id,
            productId: product.id,
            stockKey: key,
            qtyOnHand: qty,
            averageCost: item.cost,
          },
        });
        await prisma.stockMovement.create({
          data: {
            branchId: branch.id,
            productId: product.id,
            type: 'OPENING',
            qtyDelta: qty,
            balanceBefore: 0,
            balanceAfter: qty,
            unitCost: item.cost,
            referenceType: 'SEED',
            referenceId: branch.code,
            reason: 'Initial opening stock',
            performedById: adminId,
          },
        });
      }

      if (item.expiresInDays) {
        const expDate = new Date(Date.now() + item.expiresInDays * 86400 * 1000);
        const batchNum = `B-${item.sku}-${branch.code}`;
        const existingBatch = await prisma.productBatch.findFirst({
          where: { branchId: branch.id, productId: product.id, batchNumber: batchNum },
        });
        if (!existingBatch) {
          await prisma.productBatch.create({
            data: {
              branchId: branch.id,
              productId: product.id,
              batchNumber: batchNum,
              expiryDate: expDate,
              purchasePrice: item.cost,
              mrp: item.mrp,
              qtyOnHand: qty,
            },
          });
        }
      }
    }
  }

  // Seed one variant-enabled product example
  const riceProd = productRecords.get('GRC-001');
  if (riceProd) {
    await prisma.productVariant.upsert({
      where: { sku: 'GRC-001-5KG' },
      update: {},
      create: {
        productId: riceProd.id,
        name: '5 kg Bag',
        sku: 'GRC-001-5KG',
        barcode: '8901000005016',
        purchasePrice: 250,
        sellingPrice: 325,
        mrp: 360,
        wholesalePrice: 295,
        attributes: { weight: '5kg', pack: 'Bag' },
      },
    });
  }

  console.log('Seeding realistic sample invoices for dashboard analytics...');
  const existingInvCount = await prisma.invoice.count();
  if (existingInvCount === 0) {
    const cashierId = userMap.get('CASHIER')!;
    const samples = [
      { daysAgo: 0, customer: custRecords[0], method: 'UPI', lines: [{ sku: 'GRC-001', qty: 5 }, { sku: 'GRC-003', qty: 1 }, { sku: 'BEV-001', qty: 2 }] },
      { daysAgo: 0, customer: null, method: 'CASH', lines: [{ sku: 'DRY-001', qty: 2 }, { sku: 'DRY-003', qty: 1 }, { sku: 'SNK-002', qty: 2 }] },
      { daysAgo: 1, customer: custRecords[1], method: 'CARD', lines: [{ sku: 'GRC-002', qty: 3 }, { sku: 'GRC-004', qty: 1 }, { sku: 'PRC-001', qty: 4 }] },
      { daysAgo: 2, customer: custRecords[2], method: 'UPI', lines: [{ sku: 'GRC-005', qty: 4 }, { sku: 'HSH-002', qty: 3 }, { sku: 'BEV-002', qty: 2 }] },
      { daysAgo: 3, customer: null, method: 'CASH', lines: [{ sku: 'GRC-009', qty: 5 }, { sku: 'GRC-010', qty: 3 }, { sku: 'SNK-003', qty: 4 }] },
      { daysAgo: 4, customer: custRecords[3], method: 'CARD', lines: [{ sku: 'SNK-001', qty: 2 }, { sku: 'BEV-003', qty: 1 }, { sku: 'SNK-004', qty: 2 }] },
      { daysAgo: 5, customer: custRecords[0], method: 'UPI', lines: [{ sku: 'GRC-003', qty: 2 }, { sku: 'GRC-007', qty: 3 }, { sku: 'PRC-003', qty: 2 }] },
      { daysAgo: 6, customer: null, method: 'CASH', lines: [{ sku: 'BEV-004', qty: 6 }, { sku: 'DRY-004', qty: 2 }, { sku: 'HSH-001', qty: 1 }] },
    ];

    let seq = 1;
    for (const s of samples) {
      const invoiceDate = new Date(Date.now() - s.daysAgo * 86400 * 1000);
      const lineInputs = s.lines.map((l) => {
        const p = productRecords.get(l.sku)!;
        return {
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          hsnCode: p.hsnCode,
          unitCode: 'PCS',
          quantity: l.qty,
          unitPrice: Number(p.sellingPrice),
          unitCost: Number(p.purchasePrice),
          mrp: Number(p.mrp),
          gstRate: Number(p.gstRate),
          discountType: 'NONE' as const,
          discountValue: 0,
        };
      });

      const calc = calculateBill({
        items: lineInputs,
        taxInclusive: true,
        isInterState: false,
        billDiscountType: 'NONE',
        billDiscountValue: 0,
        loyaltyDiscount: 0,
        roundingMode: 'NEAREST_RUPEE',
      });

      const invNo = `INV-CHN-2627-${String(seq).padStart(5, '0')}`;
      await prisma.invoice.create({
        data: {
          invoiceNumber: invNo,
          idempotencyKey: `seed-invoice-${seq}`,
          branchId: mainBranch.id,
          counterId: c1.id,
          cashierId,
          customerId: s.customer?.id ?? null,
          saleType: 'RETAIL',
          status: 'COMPLETED',
          paymentStatus: 'PAID',
          isInterState: false,
          taxInclusive: true,
          subtotal: calc.subtotal,
          itemDiscountTotal: calc.itemDiscountTotal,
          billDiscountType: 'NONE',
          billDiscountValue: 0,
          billDiscountAmount: calc.billDiscountAmount,
          taxableAmount: calc.taxableAmount,
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          taxTotal: calc.taxTotal,
          roundingAdjustment: calc.roundingAdjustment,
          grandTotal: calc.grandTotal,
          amountReceived: calc.grandTotal,
          balanceReturned: 0,
          estimatedCost: calc.estimatedCost,
          estimatedProfit: calc.estimatedProfit,
          createdAt: invoiceDate,
          items: {
            create: calc.items.map((ci) => ({
              productId: ci.productId,
              productName: ci.productName,
              sku: ci.sku,
              hsnCode: ci.hsnCode,
              unitCode: ci.unitCode,
              quantity: ci.quantity,
              unitPrice: ci.unitPrice,
              unitCost: ci.unitCost,
              mrp: ci.mrp,
              discountType: ci.discountType,
              discountValue: ci.discountValue,
              discountAmount: ci.discountAmount,
              taxableAmount: ci.taxableAmount,
              gstRate: ci.gstRate,
              cgstRate: ci.cgstRate,
              sgstRate: ci.sgstRate,
              igstRate: ci.igstRate,
              cgstAmount: ci.cgstAmount,
              sgstAmount: ci.sgstAmount,
              igstAmount: ci.igstAmount,
              taxAmount: ci.taxAmount,
              lineTotal: ci.lineTotal,
            })),
          },
          payments: {
            create: [{ branchId: mainBranch.id, method: s.method, amount: calc.grandTotal, status: 'SUCCESS', createdAt: invoiceDate }],
          },
        },
      });
      seq++;
    }

    await prisma.invoiceSequence.upsert({
      where: { branchId_prefix_fiscalYear: { branchId: mainBranch.id, prefix: 'INV', fiscalYear: '2627' } },
      update: { lastNumber: seq - 1 },
      create: { branchId: mainBranch.id, prefix: 'INV', fiscalYear: '2627', lastNumber: seq - 1 },
    });
  }

  console.log('Seeded users:');
  for (const u of usersToSeed) {
    console.log(`  [${u.role}] ${u.email}`);
  }
}

async function main() {
  const { roleMap, unitMap, planMap } = await seedSystemMetadata();
  if (process.env.SEED_DEMO_DATA !== 'false') {
    await seedDemoData(roleMap, unitMap, planMap);
  } else {
    const email = process.env.SEED_SUPER_ADMIN_EMAIL?.toLowerCase();
    if (email) {
      await prisma.user.upsert({
        where: { email },
        update: {},
        create: {
          email,
          name: process.env.SEED_SUPER_ADMIN_NAME || 'System Super Admin',
          roleId: roleMap.get('SUPER_ADMIN')!,
        },
      });
    }
  }
  console.log('Database seed complete.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
