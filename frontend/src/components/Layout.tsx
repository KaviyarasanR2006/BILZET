import React, { useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  ShoppingCart,
  Receipt,
  Package,
  Warehouse,
  ClipboardList,
  Users,
  Truck,
  RotateCcw,
  BarChart3,
  Sliders,
  Crown,
  Shield,
  Menu,
  X,
  Sun,
  Moon,
  LogOut,
  Languages,
  Building2,
  PlusCircle,
  Eye,
  Bell,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { cn, formatDate } from '../lib/utils';
import { Button, Badge } from './ui';

interface NavEntry {
  id: string;
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  module: string;
  permission?: string;
  platformOnly?: boolean;
  group: 'Operations' | 'Catalog & Stock' | 'Parties' | 'Insights' | 'Account' | 'Platform';
}

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    user,
    branches,
    activeConfig,
    previewConfig,
    setPreviewConfig,
    entitlements,
    isPlatformAdmin,
    locale,
    setLocale,
    darkMode,
    toggleDarkMode,
    switchBranch,
    refreshSession,
    logout,
    t,
    can,
    isModuleEnabled,
  } = useApp();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const isPosRoute = location.pathname === '/pos';
  const canAllBranches = can('admin.all_branches');
  const activeBranch = branches.find((b) => b.id === user?.activeBranchId);

  const navEntries: NavEntry[] = [
    { id: 'dashboard', label: t('nav.dashboard'), path: '/', icon: LayoutDashboard, module: 'dashboard', permission: 'dashboard.view', group: 'Operations' },
    { id: 'pos', label: t('nav.pos'), path: '/pos', icon: ShoppingCart, module: 'pos', permission: 'pos.access', group: 'Operations' },
    { id: 'invoices', label: t('nav.invoices'), path: '/invoices', icon: Receipt, module: 'invoices', permission: 'invoices.view', group: 'Operations' },
    { id: 'returns', label: t('nav.returns'), path: '/returns', icon: RotateCcw, module: 'returns', permission: 'returns.view', group: 'Operations' },
    { id: 'products', label: t('nav.products'), path: '/products', icon: Package, module: 'products', permission: 'products.view', group: 'Catalog & Stock' },
    { id: 'inventory', label: t('nav.inventory'), path: '/inventory', icon: Warehouse, module: 'inventory', permission: 'inventory.view', group: 'Catalog & Stock' },
    { id: 'purchases', label: t('nav.purchases'), path: '/purchases', icon: ClipboardList, module: 'purchases', permission: 'purchases.view', group: 'Catalog & Stock' },
    { id: 'customers', label: t('nav.customers'), path: '/customers', icon: Users, module: 'customers', permission: 'customers.view', group: 'Parties' },
    { id: 'suppliers', label: t('nav.suppliers'), path: '/suppliers', icon: Truck, module: 'suppliers', permission: 'suppliers.view', group: 'Parties' },
    { id: 'reports', label: t('nav.reports'), path: '/reports', icon: BarChart3, module: 'reports', permission: 'reports.sales', group: 'Insights' },
    { id: 'subscription', label: 'Subscription & Plans', path: '/subscription', icon: Crown, module: 'subscription', group: 'Account' },
    { id: 'admin', label: t('nav.admin'), path: '/admin', icon: Sliders, module: 'admin', permission: 'admin.config', group: 'Account' },
    { id: 'saas', label: 'SaaS Admin Portal', path: '/saas-admin', icon: Shield, module: 'saas', platformOnly: true, group: 'Platform' },
  ];

  const visibleEntries = navEntries.filter((e) => {
    if (e.platformOnly) return isPlatformAdmin;
    if (e.permission && !can(e.permission)) return false;
    return isModuleEnabled(e.module);
  });

  const groups = ['Operations', 'Catalog & Stock', 'Parties', 'Insights', 'Account', 'Platform'] as const;
  const unreadNotifs = entitlements?.unreadNotifications ?? [];

  const markNotifRead = async (id: string) => {
    await api.post(`/subscriptions/notifications/${id}/read`).catch(() => {});
    refreshSession();
  };

  const renderSidebar = (onNavigate?: () => void) => (
    <div className="flex flex-col h-full">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-borderc/80 flex items-center gap-3">
        {activeConfig?.themeConfig.logoUrl ? (
          <img
            src={activeConfig.themeConfig.logoUrl}
            alt={activeConfig.themeConfig.businessName}
            className="w-10 h-10 rounded-xl object-contain bg-surface-muted border border-borderc"
          />
        ) : (
          <div className="w-10 h-10 rounded-xl btn-primary-grad text-white flex items-center justify-center font-extrabold text-base shadow-md shadow-teal-900/25 shrink-0">
            {(activeConfig?.themeConfig.businessName || 'R').slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold text-ink truncate tracking-tight">
            {activeConfig?.themeConfig.businessName || t('app.title')}
          </p>
          <p className="text-[11px] font-medium text-ink-muted truncate">
            {entitlements ? entitlements.tenantName : activeBranch?.name || 'Platform Console'}
          </p>
        </div>
      </div>

      {/* Glowing Quick New Bill Button */}
      {can('pos.access') && isModuleEnabled('pos') && (
        <div className="px-3 pt-3 pb-1">
          <Button
            variant="accent"
            size="md"
            className="w-full h-11 shadow-md shadow-amber-500/20"
            onClick={() => {
              navigate('/pos');
              onNavigate?.();
            }}
          >
            <PlusCircle className="w-4 h-4" />
            <span>{t('pos.newBill')}</span>
          </Button>
        </div>
      )}

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {groups.map((grp) => {
          const items = visibleEntries.filter((i) => i.group === grp);
          if (!items.length) return null;
          return (
            <div key={grp} className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/70">{grp}</p>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    end={item.path === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'group flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-semibold transition-all duration-150 touch-target',
                        isActive
                          ? 'btn-primary-grad text-white shadow-sm shadow-teal-900/20'
                          : 'text-ink-muted hover:text-ink hover:bg-surface-muted/80'
                      )
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate flex-1">{item.label}</span>
                    {item.id === 'subscription' && entitlements?.isTrialing && (
                      <Badge tone="gold" className="px-1.5 py-0 text-[9px]">
                        {entitlements.trialDaysRemaining}d
                      </Badge>
                    )}
                  </NavLink>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Active Plan Mini-Card */}
      {entitlements && (
        <div className="mx-3 mb-2 p-3 rounded-xl bg-gradient-to-br from-primary/10 via-transparent to-amber-500/10 border border-primary/20">
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span className="flex items-center gap-1 text-primary">
              <Crown className="w-3.5 h-3.5" />
              {entitlements.isTrialing ? 'Gold Trial' : entitlements.effectivePlanName}
            </span>
            <Badge tone={entitlements.isTrialing ? 'gold' : entitlements.effectivePlanCode === 'GOLD' ? 'gold' : entitlements.effectivePlanCode === 'SILVER' ? 'indigo' : 'slate'} className="px-1.5 py-0 text-[9px]">
              {entitlements.isTrialing ? `${entitlements.trialDaysRemaining}d left` : entitlements.subscriptionStatus}
            </Badge>
          </div>
          {entitlements.isTrialing && (
            <div className="w-full h-1.5 rounded-full bg-surface-muted mt-2 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-teal-500 transition-all duration-500"
                style={{ width: `${Math.max(5, Math.min(100, (entitlements.trialDaysRemaining / Math.max(1, entitlements.trialDaysTotal)) * 100))}%` }}
              />
            </div>
          )}
          <button
            onClick={() => {
              navigate('/subscription');
              onNavigate?.();
            }}
            className="mt-2 text-[11px] font-bold text-primary hover:underline"
          >
            {entitlements.effectivePlanCode === 'GOLD' && !entitlements.isTrialing ? 'Manage Plan →' : 'Upgrade Plan →'}
          </button>
        </div>
      )}

      {/* Profile Footer */}
      <div className="p-3 border-t border-borderc/80 space-y-2">
        <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-surface-muted/65">
          <div className="w-8 h-8 rounded-full btn-primary-grad text-white font-bold text-xs flex items-center justify-center shrink-0">
            {user?.name?.slice(0, 2).toUpperCase() || 'U'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-ink truncate">{user?.name}</p>
            <p className="text-[10px] font-medium text-ink-muted truncate">{user?.roleName}</p>
          </div>
        </div>
        <button
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('auth.logout')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen flex overflow-hidden bg-surface saas-canvas">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 flex-col border-r border-borderc/80 bg-surface-elevated/95 backdrop-blur-md shrink-0">
        {renderSidebar()}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[84vw] bg-surface-elevated border-r border-borderc h-full shadow-2xl animate-page">
            <button
              aria-label="Close navigation"
              onClick={() => setDrawerOpen(false)}
              className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-surface-muted text-ink"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebar(() => setDrawerOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Super Admin Live Preview Banner */}
        {previewConfig && (
          <div className="bg-amber-500 text-slate-950 px-4 py-1.5 text-xs font-bold flex items-center justify-between gap-2 shrink-0">
            <span className="flex items-center gap-2"><Eye className="w-4 h-4" /> Preview Mode Active — Unsaved changes.</span>
            <button onClick={() => setPreviewConfig(null)} className="underline">Exit Preview</button>
          </div>
        )}

        {/* Premium Trial / Downgrade Status Banner */}
        {entitlements && entitlements.isTrialing && location.pathname !== '/subscription' && (
          <div className="px-3 sm:px-5 py-2 bg-gradient-to-r from-teal-900 via-teal-800 to-indigo-900 text-white text-xs flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="font-bold">FREE Plan • Gold Premium Trial</span>
              <span className="hidden sm:inline text-white/80">
                — <strong>{entitlements.trialDaysRemaining} days remaining</strong>
                {entitlements.trialEndsAt ? ` (ends ${formatDate(entitlements.trialEndsAt)})` : ''}. No auto-charge.
              </span>
            </div>
            <Button variant="accent" size="sm" onClick={() => navigate('/subscription')}>
              <Crown className="w-3.5 h-3.5" /> Upgrade Now
            </Button>
          </div>
        )}
        {entitlements && !entitlements.isTrialing && (entitlements.subscriptionStatus === 'DOWNGRADED_FREE' || entitlements.subscriptionStatus === 'EXPIRED') && location.pathname !== '/subscription' && (
          <div className="px-3 sm:px-5 py-2 bg-gradient-to-r from-rose-700 to-amber-700 text-white text-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-200 shrink-0" />
              <span>Your trial/plan ended — downgraded to <strong>Free Plan</strong>. All business data is safely preserved.</span>
            </div>
            <Button variant="accent" size="sm" onClick={() => navigate('/subscription')}>
              Restore Premium
            </Button>
          </div>
        )}

        {/* Top Header */}
        <header className="h-14 border-b border-borderc/80 glass-bar px-3 sm:px-5 flex items-center justify-between gap-3 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              aria-label="Open menu"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden p-2 rounded-xl hover:bg-surface-muted text-ink"
            >
              <Menu className="w-5 h-5" />
            </button>
            {canAllBranches && branches.length > 0 ? (
              <div className="flex items-center gap-1.5 bg-surface-muted/80 px-2.5 py-1.5 rounded-xl border border-borderc">
                <Building2 className="w-3.5 h-3.5 text-primary shrink-0" />
                <select
                  aria-label="Active Branch"
                  value={user?.activeBranchId || ''}
                  onChange={(e) => switchBranch(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-ink outline-none max-w-[140px] sm:max-w-[220px]"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id} className="bg-surface-elevated text-ink">
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              activeBranch && <Badge tone="teal" dot className="hidden sm:inline-flex">{activeBranch.name}</Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 relative">
            {/* Notification Bell */}
            {unreadNotifs.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Notifications"
                  className="relative p-2 rounded-xl border border-borderc bg-surface-elevated/80 hover:bg-surface-muted text-ink transition"
                >
                  <Bell className="w-4 h-4" />
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {unreadNotifs.length}
                  </span>
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-surface-elevated border border-borderc rounded-2xl shadow-2xl p-3 z-50 space-y-2 animate-modal">
                    <p className="text-xs font-bold text-ink px-1">Subscription Notifications</p>
                    <div className="max-h-72 overflow-y-auto space-y-1.5">
                      {unreadNotifs.map((n) => (
                        <div key={n.id} className="p-2.5 rounded-xl bg-surface-muted/70 text-xs space-y-1">
                          <p className="font-bold text-ink">{n.title}</p>
                          <p className="text-ink-muted text-[11px] leading-snug">{n.message}</p>
                          <button onClick={() => markNotifRead(n.id)} className="text-[10px] font-bold text-primary hover:underline">
                            Mark as read
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              onClick={() => setLocale(locale === 'en' ? 'ta' : 'en')}
              title="Switch Language (English / தமிழ்)"
              className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-xl border border-borderc bg-surface-elevated/80 hover:bg-surface-muted text-xs font-bold text-ink transition"
            >
              <Languages className="w-3.5 h-3.5 text-primary" />
              <span>{locale === 'en' ? 'தமிழ்' : 'EN'}</span>
            </button>

            <button
              onClick={toggleDarkMode}
              aria-label="Toggle dark mode"
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-borderc bg-surface-elevated/80 hover:bg-surface-muted text-ink transition"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
            </button>
          </div>
        </header>

        {/* Main Content Area */}
        <main className={cn('flex-1 overflow-y-auto', isPosRoute ? 'p-2 sm:p-3' : 'p-4 sm:p-6')}>
          {children}
        </main>
      </div>
    </div>
  );
}
