import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient, Prisma } from '@prisma/client';
import { PERMISSIONS, ROLE_DEFINITIONS } from '../src/config/permissions.js';
import { DEFAULT_APP_CONFIG, DEFAULT_TRANSLATIONS } from '../src/config/defaults.js';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../src/config/plans.js';
import { hashPassword } from '../src/lib/crypto.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const prisma = new PrismaClient();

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
  for (const u of unitDefs) {
    await prisma.unit.upsert({
      where: { code: u.code },
      update: { name: u.name, allowDecimalQty: u.allowDecimalQty },
      create: u,
    });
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
      platformName: 'BILZET',
      supportEmail: 'support@bilzet.local',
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
      update: {
        name: p.name,
        tagline: p.tagline,
        description: p.description,
        limits: p.limits as unknown as Prisma.InputJsonValue,
        features: p.features as unknown as Prisma.InputJsonValue,
      },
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

  return { roleMap, planMap };
}

async function main() {
  const { roleMap, planMap } = await seedSystemMetadata();

  // Production never seeds demo products/customers/invoices or hardcoded passwords.
  // Initial dev bootstrap accounts only run when NODE_ENV !== 'production' or explicit env vars are supplied.
  const isProd = process.env.NODE_ENV === 'production';
  const superAdminCandidates: Array<{ email: string; name: string; pass: string }> = [];
  const envSuperEmail = (process.env.SEED_SUPER_ADMIN_EMAIL || '').toLowerCase();
  const superAdminPass = process.env.SEED_SUPER_ADMIN_PASSWORD || (isProd ? '' : 'superadmin123');
  if (!isProd) {
    superAdminCandidates.push({ email: 'superadmin@gmail.com', name: 'Super Admin', pass: superAdminPass });
  }
  if (envSuperEmail && envSuperEmail !== 'superadmin@gmail.com') {
    superAdminCandidates.push({
      email: envSuperEmail,
      name: process.env.SEED_SUPER_ADMIN_NAME || 'System Super Admin',
      pass: process.env.SEED_SUPER_ADMIN_PASSWORD || '',
    });
  }

  for (const sa of superAdminCandidates) {
    const existing = await prisma.user.findUnique({ where: { email: sa.email } });
    if (!existing) {
      await prisma.user.create({
        data: {
          email: sa.email,
          name: sa.name,
          roleId: roleMap.get('SUPER_ADMIN')!,
          passwordHash: sa.pass ? hashPassword(sa.pass) : null,
          mustChangePassword: Boolean(sa.pass),
          isActive: true,
        },
      });
      console.log(`Seeded SUPER_ADMIN account: ${sa.email}`);
    } else if (!existing.passwordHash && sa.pass) {
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          roleId: roleMap.get('SUPER_ADMIN')!,
          passwordHash: hashPassword(sa.pass),
          mustChangePassword: true,
        },
      });
      console.log(`Updated SUPER_ADMIN password hash for: ${sa.email}`);
    }
  }

  const shopAdminEmail = (process.env.SEED_SHOP_ADMIN_EMAIL || (isProd ? '' : 'admin@gmail.com')).toLowerCase();
  const shopAdminPass = process.env.SEED_SHOP_ADMIN_PASSWORD || (isProd ? '' : 'admin123');

  if (shopAdminEmail) {
    let mainBranch = await prisma.branch.findFirst({
      where: { isActive: true, tenantId: { not: null } },
      orderBy: { createdAt: 'asc' },
    });
    if (!mainBranch) {
      const freePlanId = planMap.get('FREE') ?? null;
      const tenant = await prisma.tenant.create({
        data: {
          slug: 'bilzet-store',
          name: 'BILZET Store',
          ownerEmail: shopAdminEmail,
          currentPlanId: freePlanId,
          subscriptionStatus: 'ACTIVE',
          isTrialing: false,
          trialUsed: false,
        },
      });
      mainBranch = await prisma.branch.create({
        data: {
          tenantId: tenant.id,
          code: 'MAIN-01',
          name: 'Main Store',
          email: shopAdminEmail,
          state: 'Tamil Nadu',
          stateCode: '33',
        },
      });
      await prisma.counter.create({
        data: { branchId: mainBranch.id, code: 'C1', name: 'Main Billing Counter', printerWidth: 80 },
      });
    }

    const existingShopAdmin = await prisma.user.findUnique({ where: { email: shopAdminEmail } });
    if (!existingShopAdmin) {
      await prisma.user.create({
        data: {
          email: shopAdminEmail,
          name: process.env.SEED_SHOP_ADMIN_NAME || 'Shop Owner Admin',
          roleId: roleMap.get('ADMIN')!,
          tenantId: mainBranch.tenantId,
          branchId: mainBranch.id,
          passwordHash: shopAdminPass ? hashPassword(shopAdminPass) : null,
          mustChangePassword: Boolean(shopAdminPass),
          isActive: true,
        },
      });
      console.log(`Seeded ADMIN account: ${shopAdminEmail}`);
    } else if (!existingShopAdmin.passwordHash && shopAdminPass) {
      await prisma.user.update({
        where: { id: existingShopAdmin.id },
        data: {
          roleId: roleMap.get('ADMIN')!,
          passwordHash: hashPassword(shopAdminPass),
          mustChangePassword: true,
        },
      });
      console.log(`Updated ADMIN password hash for: ${shopAdminEmail}`);
    }
  }

  console.log('Production-clean database seed complete (no demo business records seeded).');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
