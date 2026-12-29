import type { ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  CircleHelp,
  LockKeyhole,
  ShieldAlert,
} from "lucide-react";

export function LegalPanel({
  kicker,
  title,
  description,
  actions,
  children,
  className = "",
}: {
  kicker?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 max-w-full border border-ink/10 bg-card shadow-[0_12px_36px_rgba(19,33,38,.04)] ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-5 border-b border-ink/10 px-5 py-5 sm:px-7">
        <div className="min-w-0">
          {kicker && <p className="eyebrow mb-2">{kicker}</p>}
          <h2 className="font-serif text-2xl font-semibold leading-tight text-ink">
            {title}
          </h2>
          {description && (
            <p className="mt-2 max-w-3xl text-sm leading-7 text-ink/60">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:max-w-full">
            {actions}
          </div>
        )}
      </div>
      <div className="min-w-0 p-5 sm:p-7">{children}</div>
    </section>
  );
}

export function FieldLabel({
  children,
  hint,
}: {
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
      {children}
      {hint && (
        <span className="ml-2 font-normal text-muted-foreground">{hint}</span>
      )}
    </label>
  );
}

export function TextField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  type = "text",
  disabled = false,
}: {
  label: ReactNode;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "date" | "url";
  disabled?: boolean;
}) {
  return (
    <div>
      <FieldLabel hint={hint}>{label}</FieldLabel>
      <input
        type={type}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={event => onChange(event.target.value)}
        className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm text-ink outline-none placeholder:text-muted-foreground/65 focus:border-gold-dark focus:ring-2 focus:ring-gold/20 disabled:cursor-not-allowed disabled:opacity-60"
      />
    </div>
  );
}

export function TextFieldArea({
  label,
  hint,
  value,
  onChange,
  placeholder,
  rows = 5,
  disabled = false,
}: {
  label: ReactNode;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
}) {
  return (
    <div>
      <FieldLabel hint={hint}>{label}</FieldLabel>
      <textarea
        rows={rows}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={event => onChange(event.target.value)}
        className="w-full resize-y rounded-none border border-ink/15 bg-paper px-3 py-2.5 text-sm leading-7 text-ink outline-none placeholder:text-muted-foreground/65 focus:border-gold-dark focus:ring-2 focus:ring-gold/20 disabled:cursor-not-allowed disabled:opacity-60"
      />
    </div>
  );
}

export function StatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "gold" | "jade" | "red" | "navy";
}) {
  const toneClass = {
    neutral: "border-ink/15 bg-paper-deep text-ink/65",
    gold: "border-gold/45 bg-gold/10 text-gold-dark",
    jade: "border-jade/45 bg-jade/10 text-jade-dark",
    red: "border-destructive/35 bg-destructive/10 text-destructive",
    navy: "border-navy/20 bg-navy text-white",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold tracking-wide ${toneClass}`}
    >
      {children}
    </span>
  );
}

export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warning" | "danger" | "success";
}) {
  const config = {
    info: {
      icon: CircleHelp,
      classes: "border-ink/10 bg-paper-deep text-ink/72",
    },
    warning: {
      icon: AlertTriangle,
      classes: "border-gold/35 bg-gold/10 text-ink/80",
    },
    danger: {
      icon: ShieldAlert,
      classes: "border-destructive/25 bg-destructive/10 text-ink/80",
    },
    success: { icon: Check, classes: "border-jade/30 bg-jade/10 text-ink/80" },
  }[tone];
  const Icon = config.icon;
  return (
    <div
      className={`flex items-start gap-2.5 border px-3.5 py-3 text-xs leading-6 ${config.classes}`}
    >
      <Icon className="mt-1 size-4 shrink-0" />
      {children}
    </div>
  );
}

export function LoginRequiredNotice({ onLogin }: { onLogin: () => void }) {
  return (
    <Notice tone="warning">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        <span>
          <LockKeyhole className="mr-1 inline size-3.5" />
          此動作會將研究包送往受保護服務，需先登入；未點選前不會外送或自動儲存。
        </span>
        <button
          type="button"
          onClick={onLogin}
          className="shrink-0 font-bold text-gold-dark underline underline-offset-4"
        >
          登入
        </button>
      </div>
    </Notice>
  );
}

export function EmptyState({ title, copy }: { title: string; copy: string }) {
  return (
    <div className="border border-dashed border-ink/15 bg-paper/60 px-5 py-8 text-center">
      <p className="font-serif text-lg text-ink/70">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-xs leading-6 text-muted-foreground">
        {copy}
      </p>
    </div>
  );
}

export function ScrollTable({ children }: { children: ReactNode }) {
  return (
    <div className="w-full min-w-0 max-w-full overflow-x-auto border border-ink/10">
      <div className="min-w-[680px]">{children}</div>
    </div>
  );
}

export function MiniStat({
  label,
  value,
  note,
}: {
  label: string;
  value: string | number;
  note?: string;
}) {
  return (
    <div className="border-l-2 border-gold px-3 py-1">
      <p className="font-mono text-[10px] tracking-[.16em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 font-serif text-2xl font-semibold text-ink">{value}</p>
      {note && <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}
