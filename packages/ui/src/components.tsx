import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'ink' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:opacity-85 font-semibold',
  ink: 'bg-ink text-bg hover:opacity-85 font-semibold',
  secondary: 'border border-line bg-transparent text-ink hover:bg-raised font-semibold',
  ghost: 'text-muted hover:bg-raised hover:text-ink font-medium',
  danger: 'border border-danger-line text-danger hover:bg-danger/10 font-semibold',
};

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3.5 text-[13px] gap-1.5',
  md: 'h-10 px-5 text-sm gap-2',
  lg: 'h-14 px-7 text-base gap-3',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  ref?: Ref<HTMLButtonElement>;
  /** Shows a spinner and blocks clicks while the action runs. */
  loading?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  loading = false,
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center whitespace-nowrap rounded-full transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

/** A grey shape standing in for content that's still loading. Size it with classes. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'block animate-pulse rounded-full bg-raised motion-reduce:animate-none',
        className,
      )}
    />
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

/** Accessible on/off switch. `label` is read by screen readers; render visible text separately. */
export function Switch({ checked, onChange, label, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-line',
        className,
      )}
    >
      <span
        className={cx(
          'absolute h-4 w-4 rounded-full bg-surface shadow-sm transition-[left]',
          checked ? 'left-[18px]' : 'left-0.5',
        )}
      />
    </button>
  );
}

type Tone = 'ok' | 'warn' | 'neutral' | 'accent' | 'danger';

const DOT: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  neutral: 'bg-faint',
  accent: 'bg-accent',
  danger: 'bg-danger',
};

const TEXT: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  neutral: 'text-muted',
  accent: 'text-accent',
  danger: 'text-danger',
};

export function StatusDot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return (
    <span
      className={cx(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        DOT[tone],
        pulse && 'animate-rec-pulse',
      )}
    />
  );
}

/** A status word in colour. Deliberately not a dotted badge. */
export function Chip({
  tone = 'neutral',
  children,
  pulse,
}: {
  tone?: Tone;
  children: ReactNode;
  pulse?: boolean;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center text-[13px] font-medium',
        TEXT[tone],
        pulse && 'animate-rec-pulse',
      )}
    >
      {children}
    </span>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-raised"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      <div
        className="h-full rounded-full bg-ink transition-[width] duration-200"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-md bg-raised px-1.5 text-[11px] font-medium text-muted">{children}</kbd>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-card bg-surface', className)}>{children}</div>;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cx('h-3.5 w-3.5 animate-spin motion-reduce:animate-none', className)}
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** First focusable element on every page: jumps keyboard users past the header. */
export function SkipLink({ target = 'main' }: { target?: string }) {
  return (
    <a
      href={`#${target}`}
      className="sr-only z-50 rounded-ctl bg-ink px-4 py-2 text-sm font-medium text-bg focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
    >
      Skip to content
    </a>
  );
}
