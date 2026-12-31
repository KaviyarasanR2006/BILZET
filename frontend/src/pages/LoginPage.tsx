import React, { useEffect, useState } from 'react';
import {
  Mail,
  ShieldCheck,
  ArrowRight,
  RotateCw,
  Languages,
  CheckCircle2,
  ScanBarcode,
  BarChart3,
  Building2,
  Building,
  User as UserIcon,
  Lock,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { cn } from '../lib/utils';
import { Input, Field } from '../components/ui';

type AuthMode = 'otp' | 'password' | 'register' | 'forgot';

export function LoginPage() {
  const { t, locale, setLocale, refreshSession, toast } = useApp();
  const [mode, setMode] = useState<AuthMode>('otp');
  const [step, setStep] = useState<'form' | 'otp'>('form');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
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
  const [googleConfigured, setGoogleConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ae = params.get('authError');
    if (ae) {
      setError(ae);
      window.history.replaceState({}, '', window.location.pathname);
    }
    api.get<{ configured: boolean }>('/auth/google/status')
      .then((d) => setGoogleConfigured(d.configured))
      .catch(() => setGoogleConfigured(false));
  }, []);

  const handleGoogleLogin = () => {
    if (!googleConfigured) {
      setError('Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env to enable Continue with Google.');
      return;
    }
    window.location.href = `${api.baseUrl}/auth/google`;
  };

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setStep('form');
    setOtp('');
    setPassword('');
    setNewPassword('');
    setError('');
    setInfo('');
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    setInfo('');
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }
    setLoading(true);
    try {
      const endpoint =
        mode === 'register'
          ? '/auth/register-otp'
          : mode === 'forgot'
            ? '/auth/forgot-password-otp'
            : '/auth/request-otp';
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
      toast(
        mode === 'register' ? 'Verification OTP sent!' : mode === 'forgot' ? 'Reset OTP sent!' : 'OTP sent to your email.',
        'success'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send OTP. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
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
      toast(
        mode === 'register'
          ? 'Welcome to BILZET! Your Free shop account is ready.'
          : 'Welcome back to BILZET!',
        'success'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Please enter the 6-digit verification OTP.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post<{ message: string }>('/auth/reset-password', {
        email: email.trim(),
        otp: otp.trim(),
        newPassword,
      });
      toast(res.message || 'Password updated! Please sign in.', 'success');
      switchMode('password');
      setInfo('Your password has been reset. You can sign in now.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!email.trim() || !password) {
      setError('Please enter both email and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post<{ user: { mustChangePassword?: boolean } }>('/auth/login-password', {
        email: email.trim(),
        password,
      });
      await refreshSession();
      toast(
        res.user?.mustChangePassword ? 'Signed in — please update your initial password.' : 'Welcome back to BILZET!',
        'success'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen grid grid-cols-1 lg:grid-cols-12"
      style={{ background: 'linear-gradient(135deg, #F8FAFC 0%, #EEF6F8 55%, #E6F3F5 100%)' }}
    >
      {/* Left BILZET Brand Panel (Desktop) — exact logo palette: #0B2D59 navy -> #146C8C blue -> #2BB6B8 teal */}
      <div
        className="hidden lg:flex lg:col-span-6 xl:col-span-7 text-white p-10 xl:p-14 flex-col justify-between relative overflow-hidden"
        style={{ background: 'linear-gradient(145deg, #071F3F 0%, #0B2D59 42%, #146C8C 82%, #1F8FA0 100%)' }}
      >
        <div
          className="absolute -bottom-32 -right-32 w-96 h-96 rounded-full opacity-25 pointer-events-none"
          style={{ background: 'radial-gradient(circle, #2BB6B8 0%, transparent 70%)' }}
        />

        {/* Complete Official BILZET Logo (never cropped or distorted) */}
        <div className="z-10 inline-flex items-center self-start bg-white rounded-2xl px-5 py-3 shadow-xl shadow-slate-950/25">
          <img
            src="/bilzet-logo.jpg"
            alt="BILZET"
            className="h-11 xl:h-12 w-auto max-w-[220px] object-contain"
          />
        </div>

        <div className="max-w-xl space-y-6 z-10">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold tracking-wide"
            style={{ backgroundColor: 'rgba(43, 182, 184, 0.18)', color: '#7AE3E4', border: '1px solid rgba(43, 182, 184, 0.35)' }}
          >
            Smart Retail POS &amp; GST Billing
          </span>
          <h1 className="text-4xl xl:text-5xl font-extrabold tracking-tight leading-[1.12] text-white">
            Fast billing, live inventory &amp;{' '}
            <span style={{ color: '#2BB6B8' }}>GST invoicing</span> for modern shops.
          </h1>
          <p className="text-base text-slate-200/90 leading-relaxed">
            Built for Indian shopkeepers, supermarkets, and wholesalers. Start free on your own clean workspace and grow cleanly on Silver or Gold.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-1">
            {[
              { icon: ScanBarcode, title: 'Barcode POS', desc: 'Fast billing & camera scanner' },
              { icon: BarChart3, title: 'GST Compliance', desc: 'GSTR-1, GSTR-3B & ITC exports' },
              { icon: Building2, title: 'Shop-Wise Data', desc: 'Isolated records per business' },
              { icon: CheckCircle2, title: 'Tamil & English', desc: 'Simple bilingual interface' },
            ].map((f) => (
              <div
                key={f.title}
                className="p-3.5 rounded-2xl backdrop-blur-sm"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)', border: '1px solid rgba(255, 255, 255, 0.14)' }}
              >
                <f.icon className="w-5 h-5 mb-2" style={{ color: '#2BB6B8' }} />
                <p className="text-sm font-bold text-white">{f.title}</p>
                <p className="text-xs text-slate-200/75 mt-0.5">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-300/80 z-10">
          <span>BILZET Retail Suite</span>
          <span>Secured with Email OTP &amp; Encrypted Sessions</span>
        </div>
      </div>

      {/* Right Auth Panel — clean white card on crisp light logo-matched surface */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center items-center p-5 sm:p-8 relative text-slate-900">
        <div className="absolute top-4 right-4 z-10">
          <button
            type="button"
            onClick={() => setLocale(locale === 'en' ? 'ta' : 'en')}
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl border border-slate-200 bg-white text-xs font-bold shadow-sm hover:bg-slate-50 transition"
            style={{ color: '#0B2D59' }}
          >
            <Languages className="w-3.5 h-3.5" style={{ color: '#146C8C' }} />
            <span>{locale === 'en' ? 'தமிழ்' : 'EN'}</span>
          </button>
        </div>

        <div className="w-full max-w-md space-y-5 mt-10 lg:mt-0 animate-page">
          {/* Mobile / Tablet complete uncropped BILZET logo */}
          <div className="lg:hidden flex justify-center">
            <div className="bg-white border border-slate-200 rounded-2xl px-5 py-3 shadow-sm">
              <img
                src="/bilzet-logo.jpg"
                alt="BILZET"
                className="h-11 w-auto max-w-[210px] object-contain"
              />
            </div>
          </div>

          <div className="text-center lg:text-left space-y-1">
            <h2 className="text-2xl font-extrabold tracking-tight" style={{ color: '#0B2D59' }}>
              {mode === 'register'
                ? 'Create Your Free Shop Account'
                : mode === 'password'
                  ? 'Sign In with Password'
                  : mode === 'forgot'
                    ? 'Reset Your Password'
                    : t('auth.loginTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              {mode === 'register'
                ? 'Start clean on the Free plan. Activate an optional 30-day Premium trial anytime.'
                : mode === 'password'
                  ? 'Enter your registered email and password to access your shop.'
                  : mode === 'forgot'
                    ? 'Verify your email with a 6-digit OTP to set a new password.'
                    : t('auth.loginSubtitle')}
            </p>
          </div>

          {/* Primary Navigation Tabs */}
          {mode !== 'forgot' && (
            <div className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/70 border border-slate-200">
              {[
                { id: 'otp' as const, label: 'Email OTP' },
                { id: 'password' as const, label: 'Password' },
                { id: 'register' as const, label: 'Sign Up' },
              ].map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => switchMode(tb.id)}
                  className={cn(
                    'py-2 rounded-xl text-xs font-bold transition-all',
                    mode === tb.id ? 'bg-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  )}
                  style={mode === tb.id ? { color: '#0B2D59' } : undefined}
                >
                  {tb.label}
                </button>
              ))}
            </div>
          )}

          {/* Crisp Auth Card */}
          <div className="bg-white rounded-3xl p-6 shadow-xl shadow-slate-900/5 border border-slate-200/90 space-y-4">
            {error && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            {info && (
              <div
                className="px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-start gap-2"
                style={{ backgroundColor: '#ECFDFB', border: '1px solid #99E2E2', color: '#0E5D63' }}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{info}</span>
              </div>
            )}

            {/* PASSWORD SIGN IN */}
            {mode === 'password' && (
              <form onSubmit={handlePasswordLogin} className="space-y-3.5">
                <Field label={t('auth.emailLabel')} required>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      type="email"
                      autoFocus
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@shop.com"
                      className="pl-9 bg-slate-50 border-slate-200 text-slate-900 focus:border-[#146C8C]"
                    />
                  </div>
                </Field>
                <Field label="Password" required>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="pl-9 bg-slate-50 border-slate-200 text-slate-900 focus:border-[#146C8C]"
                    />
                  </div>
                </Field>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-xs font-semibold hover:underline"
                    style={{ color: '#146C8C' }}
                  >
                    Forgot password?
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-xl text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition hover:opacity-95 disabled:opacity-60"
                  style={{ background: 'linear-gradient(135deg, #0B2D59 0%, #146C8C 65%, #2BB6B8 100%)' }}
                >
                  {loading ? <RotateCw className="w-4 h-4 animate-spin" /> : null}
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            {/* OTP / REGISTER / FORGOT — STEP 1 */}
            {mode !== 'password' && step === 'form' && (
              <form onSubmit={handleRequestOtp} className="space-y-3.5">
                {mode === 'register' && (
                  <>
                    <Field label="Shop / Business Name" required>
                      <div className="relative">
                        <Building className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <Input
                          required
                          value={businessName}
                          onChange={(e) => setBusinessName(e.target.value)}
                          placeholder="Your shop name"
                          className="pl-9 bg-slate-50 border-slate-200 text-slate-900"
                        />
                      </div>
                    </Field>
                    <Field label="Owner Full Name" required>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <Input
                          required
                          value={ownerName}
                          onChange={(e) => setOwnerName(e.target.value)}
                          placeholder="Your full name"
                          className="pl-9 bg-slate-50 border-slate-200 text-slate-900"
                        />
                      </div>
                    </Field>
                  </>
                )}

                <Field label={t('auth.emailLabel')} required>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      type="email"
                      autoFocus={mode !== 'register'}
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@shop.com"
                      className="pl-9 bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                </Field>

                {mode === 'register' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <Field label="Phone">
                      <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile number" className="bg-slate-50 border-slate-200 text-slate-900" />
                    </Field>
                    <Field label="City">
                      <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="bg-slate-50 border-slate-200 text-slate-900" />
                    </Field>
                    <div className="col-span-2">
                      <Field label="GSTIN (Optional)">
                        <Input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="33AABCU9603R1ZM" className="bg-slate-50 border-slate-200 text-slate-900" />
                      </Field>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-xl text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition hover:opacity-95 disabled:opacity-60"
                  style={{ background: 'linear-gradient(135deg, #0B2D59 0%, #146C8C 65%, #2BB6B8 100%)' }}
                >
                  {loading ? <RotateCw className="w-4 h-4 animate-spin" /> : null}
                  <span>
                    {mode === 'register'
                      ? 'Send Verification OTP'
                      : mode === 'forgot'
                        ? 'Send Password Reset OTP'
                        : t('auth.sendOtp')}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                {mode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => switchMode('password')}
                    className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800 pt-1"
                  >
                    Back to Sign In
                  </button>
                )}
              </form>
            )}

            {/* OTP / REGISTER / FORGOT — STEP 2 (VERIFY OTP) */}
            {mode !== 'password' && step === 'otp' && (
              <form onSubmit={mode === 'forgot' ? handleResetPassword : handleVerifyOtp} className="space-y-4">
                <div className="text-xs text-slate-600 text-center">
                  Enter the 6-digit code sent to <strong className="text-slate-900">{email}</strong>
                </div>
                <Field label={t('auth.otpLabel')} required>
                  <div className="relative">
                    {mode === 'forgot' ? (
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    )}
                    <Input
                      autoFocus
                      required
                      maxLength={6}
                      inputMode="numeric"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="pl-9 text-center tracking-[0.45em] font-mono text-lg bg-slate-50 border-slate-200 text-slate-900"
                    />
                  </div>
                </Field>

                {mode === 'forgot' && (
                  <Field label="New Password (min 8 characters)" required>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Create a strong password"
                        className="pl-9 bg-slate-50 border-slate-200 text-slate-900"
                      />
                    </div>
                  </Field>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-xl text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition hover:opacity-95 disabled:opacity-60"
                  style={{ background: 'linear-gradient(135deg, #0B2D59 0%, #146C8C 65%, #2BB6B8 100%)' }}
                >
                  {loading ? <RotateCw className="w-4 h-4 animate-spin" /> : null}
                  <span>
                    {mode === 'forgot'
                      ? 'Verify & Reset Password'
                      : mode === 'register'
                        ? 'Verify & Create Shop Account'
                        : t('auth.verifySignIn')}
                  </span>
                </button>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('form');
                      setOtp('');
                    }}
                    className="text-slate-500 hover:text-slate-800 font-semibold"
                  >
                    {t('auth.changeEmail')}
                  </button>
                  <button
                    type="button"
                    disabled={cooldown > 0 || loading}
                    onClick={() => handleRequestOtp()}
                    className="font-bold disabled:text-slate-400 flex items-center gap-1"
                    style={cooldown > 0 ? undefined : { color: '#146C8C' }}
                  >
                    <RotateCw className="w-3 h-3" />
                    {cooldown > 0 ? `${t('auth.resendOtp')} (${cooldown}s)` : t('auth.resendOtp')}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Continue with Google (OAuth 2.0) */}
          {mode !== 'forgot' && (
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="w-full h-11 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 shadow-sm text-sm font-bold text-slate-800 flex items-center justify-center gap-2.5 transition"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
                <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
              </svg>
              <span>Continue with Google</span>
            </button>
          )}

          <p className="text-center text-[11px] text-slate-500">
            Secure shopkeeper authentication • Free account with zero auto-charge
          </p>
        </div>
      </div>
    </div>
  );
}
