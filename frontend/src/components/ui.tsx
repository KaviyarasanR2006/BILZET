import React, { useEffect, useState } from 'react';
import { X, Loader2, CheckCircle2, AlertCircle, Info, Sparkles } from 'lucide-react';
import { cn } from '../lib/utils';
import type { ToastMessage } from '../context/AppContext';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'accent' | 'success' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const variants = {
    primary:
      'btn-primary-grad text-white shadow-sm shadow-teal-900/20 hover:shadow-md hover:shadow-teal-700/25 hover:-translate-y-px border border-teal-500/20',
    accent:
      'btn-accent-grad text-slate-950 font-bold shadow-sm shadow-amber-900/15 hover:shadow-md hover:shadow-amber-500/30 hover:-translate-y-px border border-amber-400/40',
    success:
      'bg-emerald-600 text-white shadow-sm shadow-emerald-900/20 hover:bg-emerald-500 hover:shadow-md hover:-translate-y-px',
    secondary:
      'bg-surface-elevated text-ink border border-borderc shadow-xs hover:bg-surface-muted hover:border-primary/40 hover:-translate-y-px',
    danger:
      'bg-gradient-to-br from-rose-600 to-rose-700 text-white shadow-sm shadow-rose-900/20 hover:shadow-md hover:from-rose-500 hover:to-rose-600 hover:-translate-y-px',
    ghost:
      'bg-transparent text-ink-muted hover:text-ink hover:bg-surface-muted/80',
  };
  const sizes = {
    sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
    md: 'h-10 px-4 text-sm rounded-[var(--app-radius)] gap-2',
    lg: 'h-12 px-5 text-sm sm:text-base rounded-[var(--app-radius)] gap-2.5 font-semibold',
  };
  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap font-semibold tracking-[-0.01em] transition-all duration-150 select-none disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:shadow-none active:scale-[0.98]',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
      {children}
    </button>
  );
}

export function Card({
  className,
  interactive,
  children,
}: {
  className?: string;
  interactive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'bg-surface-elevated border border-borderc/90 rounded-[var(--app-radius)] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_-12px_rgba(15,23,42,0.1)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35),0_10px_28px_-14px_rgba(0,0,0,0.65)]',
        interactive && 'transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Badge({
  tone = 'slate',
  dot,
  className,
  children,
}: {
  tone?: 'green' | 'amber' | 'red' | 'blue' | 'teal' | 'indigo' | 'gold' | 'slate';
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const tones = {
    green: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/20',
    amber: 'bg-amber-500/14 text-amber-800 dark:text-amber-300 ring-amber-500/25',
    red: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/20',
    blue: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/20',
    teal: 'bg-primary/12 text-primary ring-primary/25',
    indigo: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 ring-indigo-500/25',
    gold: 'bg-gradient-to-r from-amber-500/20 to-yellow-500/20 text-amber-800 dark:text-amber-200 ring-amber-500/35',
    slate: 'bg-slate-500/12 text-slate-700 dark:text-slate-300 ring-slate-500/20',
  };
  const dotColors = {
    green: 'bg-emerald-500',
    amber: 'bg-amber-500',
    red: 'bg-rose-500',
    blue: 'bg-sky-500',
    teal: 'bg-primary',
    indigo: 'bg-indigo-500',
    gold: 'bg-amber-400',
    slate: 'bg-slate-400',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ring-1 ring-inset whitespace-nowrap',
        tones[tone],
        className
      )}
    >
      {dot && <span className={cn('w-1.5 h-1.5 rounded-full', dotColors[tone])} />}
      {children}
    </span>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'w-full h-10 px-3.5 text-sm bg-surface-elevated border border-borderc rounded-[var(--app-radius)] text-ink placeholder:text-ink-muted/80 focus:border-primary focus:ring-4 focus:ring-primary/12 outline-none transition-all',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'w-full h-10 px-3 text-sm bg-surface-elevated border border-borderc rounded-[var(--app-radius)] text-ink focus:border-primary focus:ring-4 focus:ring-primary/12 outline-none transition-all',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Field({
  label,
  required,
  children,
  hint,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-ink-muted">
        {label} {required && <span className="text-rose-500">*</span>}
      </span>
      {children}
      {hint && <span className="text-[11px] text-ink-muted block">{hint}</span>}
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  size = 'lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const maxW = {
    sm: 'max-w-md',
    md: 'max-w-xl',
    lg: 'max-w-3xl',
    xl: 'max-w-5xl',
  }[size];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-sm">
      <div className="fixed inset-0" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 w-full bg-surface-elevated border border-borderc rounded-2xl shadow-2xl max-h-[92vh] flex flex-col animate-modal',
          maxW
        )}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-borderc/80">
          <h3 className="text-base font-bold text-ink tracking-tight">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-xl text-ink-muted hover:text-ink hover:bg-surface-muted transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} size="sm">
      <p className="text-sm text-ink-muted leading-relaxed mb-6">{message}</p>
      <div className="flex justify-end gap-2.5">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function AnimatedNumber({ value, prefix = '', decimals = 0 }: { value: number; prefix?: string; decimals?: number }) {
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || Math.abs(value - display) < 0.01) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const from = display;
    const dur = 420;
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const formatted = display.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return <>{prefix}{formatted}</>;
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone = 'teal',
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon: React.ReactNode;
  tone?: 'teal' | 'amber' | 'rose' | 'sky' | 'indigo' | 'emerald';
  onClick?: () => void;
}) {
  const styles = {
    teal: 'from-teal-500/15 to-emerald-500/10 text-primary ring-primary/20',
    emerald: 'from-emerald-500/15 to-green-500/10 text-emerald-600 dark:text-emerald-400 ring-emerald-500/20',
    amber: 'from-amber-500/20 to-orange-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/25',
    rose: 'from-rose-500/18 to-pink-500/10 text-rose-600 dark:text-rose-400 ring-rose-500/20',
    sky: 'from-sky-500/15 to-cyan-500/10 text-sky-600 dark:text-sky-400 ring-sky-500/20',
    indigo: 'from-indigo-500/15 to-violet-500/10 text-indigo-600 dark:text-indigo-400 ring-indigo-500/20',
  }[tone];

  return (
    <div
      onClick={onClick}
      className={cn(
        'relative overflow-hidden bg-surface-elevated border border-borderc/90 rounded-[var(--app-radius)] p-4 sm:p-5 flex items-start justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_-12px_rgba(15,23,42,0.1)] transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md',
        onClick && 'cursor-pointer'
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-ink-muted truncate">{label}</p>
        <div className="text-2xl font-extrabold text-ink mt-1.5 tabular-nums tracking-tight truncate">{value}</div>
        {sub && <p className="text-[11px] font-medium text-ink-muted mt-1 truncate">{sub}</p>}
      </div>
      <div className={cn('p-3 rounded-2xl bg-gradient-to-br ring-1 ring-inset shrink-0', styles)}>{icon}</div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('rounded-xl bg-surface-muted skeleton-shimmer', className)} />;
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      <div className="flex justify-between items-center">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-10 w-32" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Skeleton className="h-72 lg:col-span-2 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
      <div className="p-4 rounded-2xl bg-gradient-to-br from-primary/12 to-indigo-500/10 text-primary ring-1 ring-primary/15 mb-3.5">
        {icon}
      </div>
      <p className="text-sm font-bold text-ink">{title}</p>
      {subtitle && <p className="text-xs text-ink-muted mt-1 max-w-sm leading-relaxed">{subtitle}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSpinner({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-ink-muted text-sm">
      <div className="relative">
        <div className="w-10 h-10 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
        <Sparkles className="w-3.5 h-3.5 text-primary absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
      </div>
      <span className="font-medium">{label}</span>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5 animate-page">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="text-xs sm:text-sm text-ink-muted mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ToastContainer({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: string) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((t) => {
        const style =
          t.type === 'success'
            ? 'border-emerald-400/40 bg-emerald-950/95 text-emerald-50 shadow-emerald-950/40'
            : t.type === 'error'
              ? 'border-rose-400/40 bg-rose-950/95 text-rose-50 shadow-rose-950/40'
              : 'border-slate-500/40 bg-slate-900/95 text-slate-50 shadow-slate-950/40';
        const Icon = t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
        return (
          <div
            key={t.id}
            className={cn(
              'pointer-events-auto animate-modal flex items-start gap-2.5 px-4 py-3 rounded-xl border backdrop-blur-md shadow-2xl text-sm font-medium',
              style
            )}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1 leading-snug">{t.message}</span>
            <button onClick={() => onDismiss(t.id)} aria-label="Dismiss" className="opacity-70 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
