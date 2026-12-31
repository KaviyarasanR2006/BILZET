import React, { useEffect, useState } from 'react';
import {
  Mail,
  ShieldCheck,
  ArrowRight,
  RotateCw,
  Languages,
  Sun,
  Moon,
  Sparkles,
  CheckCircle2,
  ScanBarcode,
  BarChart3,
  Building2,
  Building,
  User as UserIcon,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn } from '../lib/utils';
import { Button, Card, Input, Field, Badge } from '../components/ui';

export function LoginPage() {
  const { t, locale, setLocale, darkMode, toggleDarkMode, activeConfig, refreshSession, toast } = useApp();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [step, setStep] = useState<'form' | 'otp'>('form');

  const [email, setEmail] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [gstin, setGstin] = useState('');
  const [otp, setOtp] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    setInfo('');
    if (!email.trim()) {
      setError('Please enter your work email address.');
      return;
    }
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/auth/register-otp' : '/auth/request-otp';
      const body =
        mode === 'register'
          ? {
              businessName: businessName.trim(),
              ownerName: ownerName.trim(),
              email: email.trim(),
              phone: phone.trim(),
              city: city.trim(),
              gstin: gstin.trim(),
            }
          : { email: email.trim() };

      const res = await api.post<{ message: string; resendAfterSeconds: number; deliveryMode?: string }>(endpoint, body);
      setStep('otp');
      setCooldown(res.resendAfterSeconds ?? 60);
      setInfo(
        res.deliveryMode === 'dev_console'
          ? `${res.message} (Check backend console for the 6-digit OTP.)`
          : res.message
      );
      toast(mode === 'register' ? 'Verification OTP sent!' : 'OTP sent to your email.', 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send OTP. Verify server is running.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Please enter a valid 6-digit OTP code.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/auth/verify-otp', { email: email.trim(), otp: otp.trim() });
      await refreshSession();
      toast(mode === 'register' ? 'Welcome! Your 30-day Gold Premium trial is live!' : 'Welcome back!', 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setStep('form');
    setOtp('');
    setError('');
    setInfo('');
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-surface">
      {/* Left Hero Showcase (Desktop) */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 hero-mesh text-white p-10 xl:p-14 flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-3 z-10">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-500 text-slate-950 flex items-center justify-center font-extrabold text-xl shadow-lg">
            {(activeConfig?.themeConfig?.businessName || 'R').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <p className="text-lg font-extrabold tracking-tight">{activeConfig?.themeConfig?.businessName || t('app.title')}</p>
            <p className="text-xs text-teal-200/80">Next-Gen Retail &amp; GST Billing SaaS</p>
          </div>
        </div>

        <div className="max-w-xl space-y-6 z-10">
          <Badge tone="gold" className="px-3 py-1 text-xs">
            <Sparkles className="w-3.5 h-3.5" /> Free ₹0 Plan • 30-Day Full Gold Trial
          </Badge>
          <h1 className="text-4xl xl:text-5xl font-extrabold tracking-tight leading-[1.1]">
            Superfast billing, smart inventory &amp; <span className="text-amber-300">GST compliance</span> in one workspace.
          </h1>
          <p className="text-base text-slate-200/85 leading-relaxed">
            Built for supermarkets, retail stores, pharmacies, and multi-branch wholesalers across India. Zero card required, zero auto-deduction.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2">
            {[
              { icon: ScanBarcode, title: 'Barcode POS', desc: 'Continuous scanning & instant checkout' },
              { icon: BarChart3, title: 'Live GST & Profit', desc: 'CGST/SGST/IGST & margin analytics' },
              { icon: Building2, title: 'Multi-Branch Ready', desc: 'Stock transfers & isolated teams' },
              { icon: CheckCircle2, title: 'Tamil & English', desc: 'Instant bilingual customizable UI' },
            ].map((f) => (
              <div key={f.title} className="p-3.5 rounded-2xl bg-white/8 border border-white/12 backdrop-blur-md">
                <f.icon className="w-5 h-5 text-amber-300 mb-2" />
                <p className="text-sm font-bold">{f.title}</p>
                <p className="text-xs text-slate-300/80 mt-0.5">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-300/75 z-10">
          <span>Silver ₹1,500/yr • Gold ₹2,999/yr</span>
          <span>Secured by Email OTP &amp; RBAC</span>
        </div>
      </div>

      {/* Right Auth Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center items-center p-4 sm:p-8 relative saas-canvas">
        <div className="absolute top-4 right-4 flex items-center gap-2 z-10">
          <button
            onClick={() => setLocale(locale === 'en' ? 'ta' : 'en')}
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl border border-borderc bg-surface-elevated text-xs font-bold text-ink shadow-xs hover:bg-surface-muted transition"
          >
            <Languages className="w-3.5 h-3.5 text-primary" />
            <span>{locale === 'en' ? 'தமிழ்' : 'EN'}</span>
          </button>
          <button
            onClick={toggleDarkMode}
            aria-label="Toggle theme"
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-borderc bg-surface-elevated text-ink shadow-xs hover:bg-surface-muted transition"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="w-full max-w-md space-y-5 mt-10 lg:mt-0 animate-page">
          <div className="text-center lg:text-left space-y-1.5">
            <div className="lg:hidden inline-flex items-center justify-center w-12 h-12 rounded-2xl btn-primary-grad text-white font-extrabold text-xl shadow-md mb-1">
              {(activeConfig?.themeConfig?.businessName || 'R').slice(0, 1).toUpperCase()}
            </div>
            <h2 className="text-2xl font-extrabold tracking-tight text-ink">
              {mode === 'register' ? 'Start Your 30-Day Free Trial' : t('auth.loginTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-ink-muted">
              {mode === 'register'
                ? 'Launch your business on the FREE ₹0 plan with full Gold Premium access. No card needed.'
                : t('auth.loginSubtitle')}
            </p>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-surface-muted border border-borderc">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={cn(
                'py-2 rounded-xl text-xs font-bold transition-all',
                mode === 'login' ? 'bg-surface-elevated text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
              )}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={cn(
                'py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5',
                mode === 'register' ? 'bg-surface-elevated text-primary shadow-sm' : 'text-ink-muted hover:text-ink'
              )}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              Free 30-Day Trial
            </button>
          </div>

          <Card className="p-6 shadow-xl border-borderc/80">
            {error && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                {error}
              </div>
            )}
            {info && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                {info}
              </div>
            )}

            {step === 'form' ? (
              <form onSubmit={handleRequestOtp} className="space-y-3.5">
                {mode === 'register' && (
                  <>
                    <Field label="Business / Store Name" required>
                      <div className="relative">
                        <Building className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <Input required value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Sri Murugan Supermarket" className="pl-9" />
                      </div>
                    </Field>
                    <Field label="Owner Full Name" required>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <Input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Your full name" className="pl-9" />
                      </div>
                    </Field>
                  </>
                )}

                <Field label={t('auth.emailLabel')} required>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      type="email"
                      autoFocus={mode === 'login'}
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('auth.emailPlaceholder')}
                      className="pl-9 h-11"
                    />
                  </div>
                </Field>

                {mode === 'register' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <Field label="City (Optional)">
                      <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Chennai" />
                    </Field>
                    <Field label="GSTIN (Optional)">
                      <Input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="33AAAAA0000A1Z5" />
                    </Field>
                  </div>
                )}

                <Button type="submit" variant={mode === 'register' ? 'accent' : 'primary'} size="lg" loading={loading} className="w-full mt-2">
                  <span>{mode === 'register' ? 'Start Free 30-Day Gold Trial' : t('auth.sendOtp')}</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </form>
            ) : (
              <form onSubmit={handleVerify} className="space-y-4">
                <div className="flex items-center gap-2 text-xs text-ink-muted bg-surface-muted px-3 py-2.5 rounded-xl">
                  <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                  <span className="truncate font-semibold text-ink flex-1">{email}</span>
                  <button
                    type="button"
                    onClick={() => { setStep('form'); setOtp(''); setError(''); setInfo(''); }}
                    className="text-primary font-bold hover:underline shrink-0"
                  >
                    {t('auth.changeEmail')}
                  </button>
                </div>

                <Field label={t('auth.otpLabel')} required>
                  <Input
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="• • • • • •"
                    className="h-12 text-center text-2xl tracking-[0.5em] font-extrabold tabular-nums"
                  />
                </Field>

                <Button type="submit" variant="accent" size="lg" loading={loading} className="w-full">
                  <span>{mode === 'register' ? 'Verify & Launch Trial' : t('auth.verifySignIn')}</span>
                </Button>

                <button
                  type="button"
                  disabled={cooldown > 0 || loading}
                  onClick={() => handleRequestOtp()}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-primary disabled:opacity-50 py-1"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>{cooldown > 0 ? `${t('auth.resendOtp')} (${cooldown}s)` : t('auth.resendOtp')}</span>
                </button>
              </form>
            )}
          </Card>

          <p className="text-center text-[11px] text-ink-muted">
            Zero phone verification • No credit card required • Instant downgrade to Free after 30 days with data intact.
          </p>
        </div>
      </div>
    </div>
  );
}
