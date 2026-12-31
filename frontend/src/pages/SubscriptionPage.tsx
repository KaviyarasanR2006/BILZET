import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Crown,
  Sparkles,
  Check,
  X,
  ShieldCheck,
  Download,
  CreditCard,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn, formatCurrency, formatDate, formatDateTime } from '../lib/utils';
import type { SubscriptionPlanInfo } from '../types';
import { Button, Card, Badge, Modal, PageHeader, LoadingSpinner } from '../components/ui';

declare global {
  interface Window {
    Razorpay?: any;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function limitText(v: number): string {
  return v === -1 ? 'Unlimited' : v.toLocaleString('en-IN');
}

export function SubscriptionPage() {
  const { user, entitlements, refreshSession, toast } = useApp();
  const queryClient = useQueryClient();

  const [payingPlan, setPayingPlan] = useState<string | null>(null);
  const [activatingTrial, setActivatingTrial] = useState(false);

  const handleActivateTrial = async () => {
    setActivatingTrial(true);
    try {
      await api.post('/subscriptions/activate-trial');
      await Promise.all([refreshSession(), queryClient.invalidateQueries({ queryKey: ['subscription-me'] })]);
      toast('Your 30-day Gold Premium trial is now active!', 'success');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Unable to activate trial.', 'error');
    } finally {
      setActivatingTrial(false);
    }
  };
  const [txState, setTxState] = useState<{
    status: 'processing' | 'success' | 'failed';
    title: string;
    message: string;
    receiptNumber?: string;
    planCode?: 'SILVER' | 'GOLD';
  } | null>(null);

  const plansQ = useQuery({
    queryKey: ['subscription-plans'],
    queryFn: () =>
      api.get<{
        plans: SubscriptionPlanInfo[];
        featureCatalog: Array<{ key: string; label: string; group: string }>;
        platform: { platformName: string; defaultTrialDays: number; trialGrantPlanCode: string };
        razorpay: { configured: boolean; keyId: string | null };
      }>('/subscriptions/plans'),
  });

  const meQ = useQuery({
    queryKey: ['subscription-me'],
    queryFn: () => api.get<{ isPlatformAdmin: boolean; payments: any[]; subscriptions: any[] }>('/subscriptions/me'),
  });

  const startRazorpayCheckout = async (plan: SubscriptionPlanInfo) => {
    if (plan.code === 'FREE') return;
    const paidPlanCode: 'SILVER' | 'GOLD' = plan.code;
    setPayingPlan(paidPlanCode);
    setTxState({ status: 'processing', title: 'Preparing Secure Checkout', message: `Creating Razorpay order for ${plan.name} (₹${plan.totalPayable.toFixed(2)} incl. GST)...` });

    try {
      const order = await api.post<{
        paymentId: string;
        receiptNumber: string;
        razorpayKeyId: string;
        orderId: string;
        amountPaise: number;
        currency: string;
        plan: { code: string; name: string; totalAmount: number };
      }>('/subscriptions/create-order', { planCode: paidPlanCode });

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setTxState({
          status: 'failed',
          title: 'Checkout Script Blocked',
          message: 'Unable to load Razorpay Checkout (check internet connection or ad blockers). No amount was charged.',
          planCode: paidPlanCode,
        });
        return;
      }

      setTxState(null);
      const rzp = new window.Razorpay({
        key: order.razorpayKeyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: plansQ.data?.platform.platformName || 'RetailPOS Enterprise',
        description: `${plan.name} Annual Subscription (incl. ${plan.gstRate}% GST)`,
        order_id: order.orderId,
        prefill: {
          name: user?.name || '',
          email: user?.email || '',
        },
        theme: { color: '#0D9488' },
        handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          setTxState({
            status: 'processing',
            title: 'Verifying Payment',
            message: 'Confirming cryptographic signature with Razorpay servers...',
          });
          try {
            const verify = await api.post<{ receiptNumber: string }>('/subscriptions/verify-payment', response);
            await Promise.all([
              refreshSession(),
              queryClient.invalidateQueries({ queryKey: ['subscription-me'] }),
            ]);
            setTxState({
              status: 'success',
              title: `${plan.name} Plan Activated!`,
              message: `Your payment was verified securely. Receipt ${verify.receiptNumber} is ready to download.`,
              receiptNumber: verify.receiptNumber,
            });
            toast(`Upgraded to ${plan.name}!`, 'success');
          } catch (err) {
            setTxState({
              status: 'failed',
              title: 'Verification Failed',
              message: err instanceof ApiError ? err.message : 'Unable to verify payment signature.',
              planCode: paidPlanCode,
            });
          }
        },
        modal: {
          ondismiss: () => {
            api.post('/subscriptions/mark-failed', { orderId: order.orderId, reason: 'User dismissed checkout.' }).catch(() => {});
            queryClient.invalidateQueries({ queryKey: ['subscription-me'] });
          },
        },
      });
      rzp.on('payment.failed', (resp: any) => {
        const desc = resp?.error?.description || 'Payment failed at gateway.';
        api.post('/subscriptions/mark-failed', { orderId: order.orderId, reason: desc }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['subscription-me'] });
        setTxState({ status: 'failed', title: 'Payment Failed', message: desc, planCode: paidPlanCode });
      });
      rzp.open();
    } catch (err) {
      setTxState({
        status: 'failed',
        title: err instanceof ApiError && err.code === 'RAZORPAY_NOT_CONFIGURED' ? 'Razorpay Keys Not Configured' : 'Order Creation Failed',
        message: err instanceof ApiError ? err.message : 'Could not initiate payment.',
        planCode: paidPlanCode,
      });
    } finally {
      setPayingPlan(null);
    }
  };

  if (plansQ.isLoading || meQ.isLoading) return <LoadingSpinner label="Loading plans & billing history..." />;

  const plans = plansQ.data?.plans ?? [];
  const features = plansQ.data?.featureCatalog ?? [];
  const rzpConfigured = plansQ.data?.razorpay.configured ?? false;

  return (
    <div className="space-y-6 max-w-[1440px] mx-auto animate-page">
      <PageHeader
        title="Subscription & Plans"
        subtitle="Simple annual pricing with transparent GST. Start free with 30 days of full Gold Premium access."
        badge={
          <Badge tone={rzpConfigured ? 'green' : 'amber'} dot>
            {rzpConfigured ? 'Razorpay Ready' : 'Razorpay Keys Pending'}
          </Badge>
        }
      />

      {/* Current Trial / Subscription Status Hero */}
      {entitlements && (
        <Card className="p-5 sm:p-6 bg-gradient-to-br from-teal-950 via-slate-900 to-indigo-950 text-white border-teal-700/40">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Crown className="w-5 h-5 text-amber-300" />
                <span className="text-base font-extrabold">{entitlements.tenantName}</span>
                <Badge tone="gold" dot>
                  {entitlements.isTrialing ? 'FREE • 30-Day Gold Trial' : `${entitlements.effectivePlanName} • ${entitlements.subscriptionStatus}`}
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-slate-300">
                {entitlements.isTrialing
                  ? `Activated ${entitlements.trialStartsAt ? formatDate(entitlements.trialStartsAt) : '-'} • Expires ${entitlements.trialEndsAt ? formatDate(entitlements.trialEndsAt) : '-'} • ${entitlements.trialDaysRemaining} of ${entitlements.trialDaysTotal} days remaining.`
                  : entitlements.currentPeriodEnd
                    ? `Current paid cycle valid through ${formatDate(entitlements.currentPeriodEnd)}.`
                    : entitlements.trialUsed
                      ? 'Your one-time 30-day Premium trial has ended. You are on the Free plan with mandatory BILZET invoice branding and all business data safely preserved.'
                      : 'Currently on Free plan (includes mandatory BILZET invoice branding). Activate your optional 30-day Premium trial anytime.'}
              </p>
              {entitlements.isTrialing && (
                <div className="w-full max-w-lg h-2.5 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 via-emerald-400 to-teal-300 transition-all duration-700"
                    style={{ width: `${Math.max(5, (entitlements.trialDaysRemaining / Math.max(1, entitlements.trialDaysTotal)) * 100)}%` }}
                  />
                </div>
              )}
              {!entitlements.isTrialing && !entitlements.trialUsed && entitlements.effectivePlanCode === 'FREE' && (
                <div className="pt-1">
                  <Button variant="accent" size="md" loading={activatingTrial} onClick={handleActivateTrial}>
                    <Sparkles className="w-4 h-4" /> Activate 30 Days Premium Access
                  </Button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center shrink-0">
              {[
                { label: 'Branches', val: `${entitlements.usage.branches}/${limitText(entitlements.limits.maxBranches)}` },
                { label: 'Users', val: `${entitlements.usage.users}/${limitText(entitlements.limits.maxUsers)}` },
                { label: 'Products', val: `${entitlements.usage.products}/${limitText(entitlements.limits.maxProducts)}` },
                { label: 'Bills / Mo', val: `${entitlements.usage.invoicesThisMonth}/${limitText(entitlements.limits.maxInvoicesPerMonth)}` },
              ].map((u) => (
                <div key={u.label} className="px-3 py-2 rounded-xl bg-white/8 border border-white/10">
                  <p className="text-[10px] text-slate-300 uppercase font-bold">{u.label}</p>
                  <p className="text-sm font-extrabold tabular-nums mt-0.5">{u.val}</p>
                </div>
              ))}
            </div>
          </div>
        </Card>
      )}

      {!rzpConfigured && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-500 mt-0.5" />
          <div>
            <p className="font-bold">Live/Test Razorpay Checkout requires API credentials</p>
            <p className="mt-0.5 opacity-90">
              Payments are never simulated. Add <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and <code>RAZORPAY_WEBHOOK_SECRET</code> to <code>backend/.env</code> to process UPI, QR, Card &amp; Netbanking upgrades. Platform Super Admin can also activate/extend plans manually in the SaaS Admin Portal.
            </p>
          </div>
        </div>
      )}

      {/* 3 Distinct Premium Pricing Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        {plans.map((plan) => {
          const isGold = plan.code === 'GOLD';
          const isSilver = plan.code === 'SILVER';
          const isCurrent = entitlements?.currentPlanCode === plan.code && !entitlements?.isTrialing;
          const isTrialOnThis = plan.code === 'FREE' && entitlements?.isTrialing;

          return (
            <div
              key={plan.id}
              className={cn(
                'relative flex flex-col rounded-3xl p-6 border transition-all duration-200 hover:-translate-y-1',
                isGold
                  ? 'bg-gradient-to-b from-slate-900 via-teal-950 to-slate-950 text-white border-amber-400/50 shadow-2xl shadow-teal-900/25'
                  : isSilver
                    ? 'bg-surface-elevated border-indigo-400/40 shadow-lg hover:border-indigo-500/60'
                    : 'bg-surface-elevated border-borderc shadow-sm hover:border-primary/40'
              )}
            >
              {plan.isRecommended && (
                <div className="absolute -top-3.5 left-1/2 -translate-x-1/2">
                  <Badge tone="gold" className="px-3.5 py-1 shadow-lg text-xs">
                    <Sparkles className="w-3.5 h-3.5" /> MOST POPULAR
                  </Badge>
                </div>
              )}

              <div className="flex items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-xl font-extrabold tracking-tight">{plan.name}</h3>
                  <p className={cn('text-xs font-medium mt-0.5', isGold ? 'text-teal-200/80' : 'text-ink-muted')}>
                    {plan.tagline}
                  </p>
                </div>
                {(isCurrent || isTrialOnThis) && (
                  <Badge tone={isTrialOnThis ? 'gold' : 'green'} dot>
                    {isTrialOnThis ? 'Trial Active' : 'Current'}
                  </Badge>
                )}
              </div>

              <div className="my-4">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-4xl font-extrabold tabular-nums tracking-tight">
                    ₹{plan.priceInr.toLocaleString('en-IN')}
                  </span>
                  <span className={cn('text-xs font-semibold', isGold ? 'text-slate-300' : 'text-ink-muted')}>
                    {plan.billingCycle === 'FREE' ? '/ forever' : '/ year'}
                  </span>
                </div>
                {plan.priceInr > 0 ? (
                  <p className={cn('text-[11px] mt-1 font-medium tabular-nums', isGold ? 'text-amber-300' : 'text-ink-muted')}>
                    + {plan.gstRate}% GST (₹{plan.gstAmount.toFixed(2)}) = <strong>₹{plan.totalPayable.toFixed(2)}</strong> payable
                  </p>
                ) : (
                  <p className="text-[11px] mt-1 font-semibold text-primary">
                    {plan.trialDays}-day full Gold trial included • ₹0 today
                  </p>
                )}
              </div>

              <p className={cn('text-xs leading-relaxed mb-5', isGold ? 'text-slate-300' : 'text-ink-muted')}>
                {plan.description}
              </p>

              {/* Limits Chips */}
              <div className={cn('grid grid-cols-2 gap-2 p-3 rounded-2xl text-[11px] mb-5', isGold ? 'bg-white/8' : 'bg-surface-muted/70')}>
                <div><span className="opacity-70 block">Branches</span><strong>{limitText(plan.limits.maxBranches)}</strong></div>
                <div><span className="opacity-70 block">Staff Users</span><strong>{limitText(plan.limits.maxUsers)}</strong></div>
                <div><span className="opacity-70 block">Products</span><strong>{limitText(plan.limits.maxProducts)}</strong></div>
                <div><span className="opacity-70 block">Bills / Month</span><strong>{limitText(plan.limits.maxInvoicesPerMonth)}</strong></div>
              </div>

              {/* Top Feature Bullets */}
              <ul className="space-y-2 text-xs flex-1 mb-6">
                {features.slice(0, 10).map((f) => {
                  const included = Boolean(plan.features[f.key]);
                  return (
                    <li key={f.key} className={cn('flex items-center gap-2', !included && 'opacity-45')}>
                      {included ? (
                        <Check className={cn('w-4 h-4 shrink-0', isGold ? 'text-emerald-400' : 'text-emerald-600')} />
                      ) : (
                        <X className="w-4 h-4 shrink-0" />
                      )}
                      <span>{f.label}</span>
                    </li>
                  );
                })}
              </ul>

              {plan.code === 'FREE' ? (
                <Button variant="secondary" disabled className="w-full h-11">
                  {isTrialOnThis ? `Trial Active (${entitlements?.trialDaysRemaining}d left)` : 'Default Starter Plan'}
                </Button>
              ) : (
                <Button
                  variant={isGold ? 'accent' : 'primary'}
                  size="lg"
                  loading={payingPlan === plan.code}
                  disabled={meQ.data?.isPlatformAdmin}
                  onClick={() => startRazorpayCheckout(plan)}
                  className="w-full"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>{isCurrent ? `Renew ${plan.name}` : `Upgrade to ${plan.name}`}</span>
                </Button>
              )}
            </div>
          );
        })}
      </div>

      {/* Full Feature Comparison Matrix */}
      <Card className="overflow-hidden">
        <div className="px-5 py-4 border-b border-borderc flex items-center gap-2">
          <Zap className="w-4 h-4 text-primary" />
          <h2 className="text-base font-extrabold text-ink">Complete Feature Comparison</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-surface-muted/70 border-b border-borderc text-ink-muted">
              <tr>
                <th className="text-left px-5 py-3 font-bold">Feature</th>
                {plans.map((p) => (
                  <th key={p.id} className="text-center px-4 py-3 font-bold text-ink">{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-borderc/60">
              {features.map((f) => (
                <tr key={f.key} className="hover:bg-surface-muted/35 transition">
                  <td className="px-5 py-3">
                    <span className="font-semibold text-ink">{f.label}</span>
                    <span className="block text-[10px] text-ink-muted">{f.group}</span>
                  </td>
                  {plans.map((p) => (
                    <td key={p.id} className="text-center px-4 py-3">
                      {p.features[f.key] ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 mx-auto" />
                      ) : (
                        <X className="w-4 h-4 text-slate-400/70 mx-auto" />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Subscription History (Trials, Activations, Renewals & Downgrades) */}
      {!meQ.data?.isPlatformAdmin && (
        <Card className="overflow-hidden">
          <div className="px-5 py-4 border-b border-borderc flex items-center justify-between">
            <h2 className="text-base font-extrabold text-ink">Subscription History</h2>
            <Badge tone="teal">{meQ.data?.subscriptions?.length ?? 0} records</Badge>
          </div>
          {!meQ.data?.subscriptions?.length ? (
            <p className="p-8 text-center text-xs text-ink-muted">No subscription events recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Plan</th>
                    <th className="text-left px-4 py-3">Status</th>
                    <th className="text-left px-4 py-3">Start Date</th>
                    <th className="text-left px-4 py-3">Expiry Date</th>
                    <th className="text-left px-4 py-3">Source / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {meQ.data.subscriptions.map((s: any) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-bold">{s.plan?.name || '-'}{s.isTrial ? ' (Trial)' : ''}</td>
                      <td className="px-4 py-3"><Badge tone={s.status === 'ACTIVE' || s.status === 'TRIAL' ? 'green' : 'slate'}>{s.status}</Badge></td>
                      <td className="px-4 py-3 text-xs text-ink-muted">{formatDate(s.startsAt)}</td>
                      <td className="px-4 py-3 text-xs text-ink-muted">{s.endsAt ? formatDate(s.endsAt) : '—'}</td>
                      <td className="px-4 py-3 text-xs text-ink-muted">{s.notes || s.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Payment History Table */}
      {!meQ.data?.isPlatformAdmin && (
        <Card className="overflow-hidden">
          <div className="px-5 py-4 border-b border-borderc flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary" />
              <h2 className="text-base font-extrabold text-ink">Subscription Payment History</h2>
            </div>
            <Badge tone="slate">Razorpay Verified</Badge>
          </div>
          {!meQ.data?.payments?.length ? (
            <p className="p-8 text-center text-xs text-ink-muted">No subscription payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-surface-muted/60 text-ink-muted border-b border-borderc">
                  <tr>
                    <th className="text-left px-4 py-3">Receipt #</th>
                    <th className="text-left px-4 py-3">Plan</th>
                    <th className="text-left px-4 py-3">Date</th>
                    <th className="text-right px-4 py-3">Amount (incl. GST)</th>
                    <th className="text-center px-4 py-3">Status</th>
                    <th className="text-right px-4 py-3">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderc/60">
                  {meQ.data.payments.map((p: any) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-mono font-bold text-xs">{p.receiptNumber}</td>
                      <td className="px-4 py-3 font-semibold">{p.plan?.name}</td>
                      <td className="px-4 py-3 text-xs text-ink-muted">{formatDateTime(p.createdAt)}</td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">{formatCurrency(p.totalAmount, '₹')}</td>
                      <td className="px-4 py-3 text-center">
                        <Badge dot tone={p.status === 'CAPTURED' ? 'green' : p.status === 'FAILED' ? 'red' : 'amber'}>
                          {p.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {p.status === 'CAPTURED' && (
                          <Button size="sm" variant="secondary" onClick={() => window.open(api.downloadUrl(`/subscriptions/payments/${p.id}/receipt`), '_blank')}>
                            <Download className="w-3.5 h-3.5" /> PDF
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Payment Processing / Success / Failure Modal */}
      <Modal open={!!txState} onClose={() => txState?.status !== 'processing' && setTxState(null)} title={txState?.title ?? ''} size="sm">
        {txState && (
          <div className="text-center space-y-4 py-2">
            {txState.status === 'processing' && <Loader2 className="w-12 h-12 text-primary animate-spin mx-auto" />}
            {txState.status === 'success' && <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />}
            {txState.status === 'failed' && <XCircle className="w-14 h-14 text-rose-500 mx-auto" />}
            <p className="text-sm text-ink-muted leading-relaxed">{txState.message}</p>
            {txState.status === 'failed' && txState.planCode && (
              <div className="flex justify-center gap-2 pt-2">
                <Button variant="secondary" onClick={() => setTxState(null)}>Close</Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const p = plans.find((x) => x.code === txState.planCode);
                    if (p) startRazorpayCheckout(p);
                  }}
                >
                  Retry Payment
                </Button>
              </div>
            )}
            {txState.status === 'success' && (
              <Button variant="primary" onClick={() => setTxState(null)} className="w-full">
                Done
              </Button>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
