import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from './context/AppContext';
import { Layout } from './components/Layout';
import { LoadingSpinner, ToastContainer, Card } from './components/ui';
import { LoginPage } from './pages/LoginPage';

// Lazy-load authenticated pages for fast initial load & optimal code splitting
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const PosPage = lazy(() => import('./pages/PosPage').then((m) => ({ default: m.PosPage })));
const InvoicesPage = lazy(() => import('./pages/InvoicesPage').then((m) => ({ default: m.InvoicesPage })));
const ProductsPage = lazy(() => import('./pages/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const PurchasesPage = lazy(() => import('./pages/PurchasesPage').then((m) => ({ default: m.PurchasesPage })));
const CustomersPage = lazy(() => import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const SuppliersPage = lazy(() => import('./pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const ReturnsPage = lazy(() => import('./pages/ReturnsPage').then((m) => ({ default: m.ReturnsPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const GstReportsPage = lazy(() => import('./pages/GstReportsPage').then((m) => ({ default: m.GstReportsPage })));
const ShopSettingsPage = lazy(() => import('./pages/ShopSettingsPage').then((m) => ({ default: m.ShopSettingsPage })));
const AdminCenterPage = lazy(() => import('./pages/AdminCenterPage').then((m) => ({ default: m.AdminCenterPage })));
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage })));
const SaasAdminPage = lazy(() => import('./pages/SaasAdminPage').then((m) => ({ default: m.SaasAdminPage })));
const DealerPortalPage = lazy(() => import('./pages/DealerPortalPage').then((m) => ({ default: m.DealerPortalPage })));

function Guarded({ module, permission, platformOnly, children }: { module: string; permission?: string; platformOnly?: boolean; children: React.ReactNode }) {
  const { can, isModuleEnabled, isPlatformAdmin } = useApp();
  if (platformOnly && !isPlatformAdmin) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center">
        <p className="font-bold text-ink">Platform Admin Access Required</p>
        <p className="text-sm text-ink-muted mt-1">Only Platform Super Admins can access the SaaS control portal.</p>
      </Card>
    );
  }
  if (!isModuleEnabled(module)) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center">
        <p className="font-bold text-ink">Module Disabled</p>
        <p className="text-sm text-ink-muted mt-1">This module is currently disabled by your administrator.</p>
      </Card>
    );
  }
  if (permission && !can(permission)) {
    return (
      <Card className="p-8 max-w-md mx-auto mt-10 text-center">
        <p className="font-bold text-ink">Access Denied</p>
        <p className="text-sm text-ink-muted mt-1">You do not have permission to view this section.</p>
      </Card>
    );
  }
  return <Suspense fallback={<LoadingSpinner />}>{children}</Suspense>;
}

export function App() {
  const { loading, user, isPlatformAdmin, toasts, dismissToast } = useApp();
  const isDealer = user?.roleKey === 'DEALER';

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface saas-canvas">
        <LoadingSpinner label="Launching BILZET..." />
      </div>
    );
  }

  return (
    <>
      {!user ? (
        <LoginPage />
      ) : (
        <Layout>
          <Routes>
            <Route path="/" element={isPlatformAdmin ? <Navigate to="/saas-admin" replace /> : isDealer ? <Navigate to="/dealer" replace /> : <Guarded module="dashboard" permission="dashboard.view"><DashboardPage /></Guarded>} />
            <Route path="/dealer" element={<Suspense fallback={<LoadingSpinner />}><DealerPortalPage /></Suspense>} />
            <Route path="/pos" element={<Guarded module="pos" permission="pos.access"><PosPage /></Guarded>} />
            <Route path="/invoices" element={<Guarded module="invoices" permission="invoices.view"><InvoicesPage /></Guarded>} />
            <Route path="/products" element={<Guarded module="products" permission="products.view"><ProductsPage /></Guarded>} />
            <Route path="/inventory" element={<Guarded module="inventory" permission="inventory.view"><InventoryPage /></Guarded>} />
            <Route path="/purchases" element={<Guarded module="purchases" permission="purchases.view"><PurchasesPage /></Guarded>} />
            <Route path="/customers" element={<Guarded module="customers" permission="customers.view"><CustomersPage /></Guarded>} />
            <Route path="/suppliers" element={<Guarded module="suppliers" permission="suppliers.view"><SuppliersPage /></Guarded>} />
            <Route path="/returns" element={<Guarded module="returns" permission="returns.view"><ReturnsPage /></Guarded>} />
            <Route path="/reports" element={<Guarded module="reports" permission="reports.sales"><ReportsPage /></Guarded>} />
            <Route path="/gst-reports" element={<Guarded module="reports" permission="reports.tax"><GstReportsPage /></Guarded>} />
            <Route path="/settings" element={<Guarded module="dashboard" permission="shop.settings"><ShopSettingsPage /></Guarded>} />
            <Route path="/subscription" element={<Guarded module="subscription"><SubscriptionPage /></Guarded>} />
            <Route path="/admin" element={<Guarded module="admin" permission="admin.config"><AdminCenterPage /></Guarded>} />
            <Route path="/saas-admin" element={<Guarded module="saas" platformOnly><SaasAdminPage /></Guarded>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      )}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
