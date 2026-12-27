import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { hexToRgbTriplet } from '../lib/utils';
import type { AppConfig, BranchInfo, Locale, TenantEntitlements, UserProfile } from '../types';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AppContextValue {
  loading: boolean;
  user: UserProfile | null;
  branches: BranchInfo[];
  config: AppConfig | null;
  activeConfig: AppConfig | null;
  previewConfig: AppConfig | null;
  entitlements: TenantEntitlements | null;
  isPlatformAdmin: boolean;
  setPreviewConfig: (cfg: AppConfig | null) => void;
  locale: Locale;
  darkMode: boolean;
  toggleDarkMode: () => void;
  setLocale: (l: Locale) => void;
  switchBranch: (branchId: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  t: (key: string, fallback?: string) => string;
  can: (permission: string) => boolean;
  hasFeature: (featureKey: string) => boolean;
  isModuleEnabled: (moduleKey: string) => boolean;
  fieldRule: (entity: string, field: string) => { required: boolean; visible: boolean };
  toast: (message: string, type?: ToastMessage['type']) => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [entitlements, setEntitlements] = useState<TenantEntitlements | null>(null);
  const [previewConfig, setPreviewConfig] = useState<AppConfig | null>(null);
  const [translations, setTranslations] = useState<{ en: Record<string, string>; ta: Record<string, string> }>({ en: {}, ta: {} });
  const [locale, setLocaleState] = useState<Locale>(() => (localStorage.getItem('rpos_locale') as Locale) || 'en');
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('rpos_dark') === 'true');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const activeConfig = previewConfig ?? config;
  const isPlatformAdmin = Boolean(user && (user.roleKey === 'SUPER_ADMIN' || user.permissions.includes('saas.manage')));

  const toast = useCallback((message: string, type: ToastMessage['type'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('rpos_dark', String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    const theme = activeConfig?.themeConfig;
    if (!theme) return;
    const root = document.documentElement;
    const prim = hexToRgbTriplet(theme.primaryColor);
    const acc = hexToRgbTriplet(theme.accentColor);
    if (prim) root.style.setProperty('--color-primary', prim);
    if (acc) root.style.setProperty('--color-accent', acc);
    if (theme.fontFamily) root.style.setProperty('--app-font', `'${theme.fontFamily}'`);
    if (theme.borderRadius) root.style.setProperty('--app-radius', theme.borderRadius);
    document.title = theme.businessName || 'RetailPOS Enterprise';
  }, [activeConfig?.themeConfig]);

  const refreshSession = useCallback(async () => {
    try {
      const data = await api.get<{
        user: UserProfile;
        branches: BranchInfo[];
        config: AppConfig;
        translations: { en: Record<string, string>; ta: Record<string, string> };
        entitlements: TenantEntitlements | null;
      }>('/auth/me');
      setUser(data.user);
      setBranches(data.branches);
      setConfig(data.config);
      setTranslations(data.translations);
      setEntitlements(data.entitlements ?? null);
      if (data.user.preferredLocale) {
        setLocaleState(data.user.preferredLocale);
        localStorage.setItem('rpos_locale', data.user.preferredLocale);
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setUser(null);
        setEntitlements(null);
        try {
          const boot = await api.get<{
            themeConfig: AppConfig['themeConfig'];
            defaultLocale: Locale;
            translations: { en: Record<string, string>; ta: Record<string, string> };
          }>('/auth/bootstrap');
          setTranslations(boot.translations);
          setConfig((prev) =>
            prev ?? {
              version: 0,
              summary: 'Bootstrap',
              labelOverrides: { en: {}, ta: {} },
              fieldRules: {},
              enabledModules: {},
              dashboardWidgets: [],
              navMenus: [],
              themeConfig: boot.themeConfig,
              billingRules: {} as AppConfig['billingRules'],
              invoiceTemplate: {} as AppConfig['invoiceTemplate'],
              notificationTemplates: {} as AppConfig['notificationTemplates'],
            }
          );
          if (!localStorage.getItem('rpos_locale')) setLocaleState(boot.defaultLocale);
        } catch {
          // ignore
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next);
      localStorage.setItem('rpos_locale', next);
      if (user) {
        api.patch('/auth/locale', { locale: next }).catch(() => {});
      }
    },
    [user]
  );

  const toggleDarkMode = useCallback(() => setDarkMode((d) => !d), []);

  const switchBranch = useCallback(
    async (branchId: string) => {
      await api.patch('/auth/active-branch', { branchId });
      await refreshSession();
      toast('Active branch switched.', 'success');
    },
    [refreshSession, toast]
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore
    }
    setUser(null);
    setEntitlements(null);
    setPreviewConfig(null);
    toast('Signed out safely.', 'info');
  }, [toast]);

  const t = useCallback(
    (key: string, fallback?: string): string => {
      const override = activeConfig?.labelOverrides?.[locale]?.[key];
      if (override) return override;
      const localized = translations[locale]?.[key];
      if (localized) return localized;
      const enVal = activeConfig?.labelOverrides?.en?.[key] || translations.en?.[key];
      return enVal || fallback || key;
    },
    [activeConfig, locale, translations]
  );

  const can = useCallback(
    (permission: string): boolean => {
      if (!user) return false;
      if (user.roleKey === 'SUPER_ADMIN') return true;
      return user.permissions.includes(permission);
    },
    [user]
  );

  const hasFeature = useCallback(
    (featureKey: string): boolean => {
      if (user?.roleKey === 'SUPER_ADMIN' && !user?.tenantId) return true;
      if (!entitlements) return true;
      return Boolean(entitlements.features[featureKey]);
    },
    [user, entitlements]
  );

  const isModuleEnabled = useCallback(
    (moduleKey: string): boolean => {
      if (!activeConfig?.enabledModules) return true;
      return activeConfig.enabledModules[moduleKey] !== false;
    },
    [activeConfig]
  );

  const fieldRule = useCallback(
    (entity: string, field: string) => {
      const r = activeConfig?.fieldRules?.[entity]?.[field];
      return { required: r?.required ?? false, visible: r?.visible ?? true };
    },
    [activeConfig]
  );

  return (
    <AppContext.Provider
      value={{
        loading,
        user,
        branches,
        config,
        activeConfig,
        previewConfig,
        entitlements,
        isPlatformAdmin,
        setPreviewConfig,
        locale,
        darkMode,
        toggleDarkMode,
        setLocale,
        switchBranch,
        refreshSession,
        logout,
        t,
        can,
        hasFeature,
        isModuleEnabled,
        fieldRule,
        toast,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
