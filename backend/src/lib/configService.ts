import { prisma } from './prisma.js';
import { DEFAULT_APP_CONFIG, DEFAULT_TRANSLATIONS, type AppConfigPayload } from '../config/defaults.js';

export function mergeWithDefaults(record: any | null): AppConfigPayload & { id?: string; version: number; summary: string; createdAt?: string } {
  if (!record) {
    return {
      ...DEFAULT_APP_CONFIG,
      version: 0,
      summary: 'Built-in defaults',
    };
  }

  return {
    id: record.id,
    version: record.version,
    summary: record.summary,
    createdAt: record.createdAt?.toISOString?.() ?? undefined,
    labelOverrides: {
      en: { ...(record.labelOverrides?.en ?? {}) },
      ta: { ...(record.labelOverrides?.ta ?? {}) },
    },
    fieldRules: { ...DEFAULT_APP_CONFIG.fieldRules, ...(record.fieldRules ?? {}) },
    enabledModules: { ...DEFAULT_APP_CONFIG.enabledModules, ...(record.enabledModules ?? {}) },
    dashboardWidgets: Array.isArray(record.dashboardWidgets) && record.dashboardWidgets.length
      ? record.dashboardWidgets
      : DEFAULT_APP_CONFIG.dashboardWidgets,
    navMenus: Array.isArray(record.navMenus) && record.navMenus.length
      ? record.navMenus
      : DEFAULT_APP_CONFIG.navMenus,
    themeConfig: { ...DEFAULT_APP_CONFIG.themeConfig, ...(record.themeConfig ?? {}) },
    billingRules: { ...DEFAULT_APP_CONFIG.billingRules, ...(record.billingRules ?? {}) },
    invoiceTemplate: {
      ...DEFAULT_APP_CONFIG.invoiceTemplate,
      ...(record.invoiceTemplate ?? {}),
      customLabels: {
        ...DEFAULT_APP_CONFIG.invoiceTemplate.customLabels,
        ...(record.invoiceTemplate?.customLabels ?? {}),
      },
    },
    notificationTemplates: {
      ...DEFAULT_APP_CONFIG.notificationTemplates,
      ...(record.notificationTemplates ?? {}),
    },
  };
}

export async function getActiveAppConfig(scope = 'GLOBAL') {
  const active = await prisma.appConfig.findFirst({
    where: { scope, isActive: true },
    orderBy: { version: 'desc' },
  });
  return mergeWithDefaults(active);
}

export async function getMergedTranslations(config?: AppConfigPayload) {
  const rows = await prisma.translation.findMany();
  const en: Record<string, string> = {};
  const ta: Record<string, string> = {};

  for (const item of DEFAULT_TRANSLATIONS.en) en[item.key] = item.value;
  for (const item of DEFAULT_TRANSLATIONS.ta) ta[item.key] = item.value;

  for (const r of rows) {
    if (r.locale === 'en') en[r.key] = r.value;
    if (r.locale === 'ta') ta[r.key] = r.value;
  }

  const activeConfig = config ?? (await getActiveAppConfig());
  Object.assign(en, activeConfig.labelOverrides?.en ?? {});
  Object.assign(ta, activeConfig.labelOverrides?.ta ?? {});

  return { en, ta };
}
