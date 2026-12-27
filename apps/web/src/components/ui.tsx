import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export function PageHeader({
  title,
  subtitle,
  action,
  icon: Icon,
}: {
  title: string;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <span className="mt-0.5 hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--surface)] text-[var(--lime)] sm:grid">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-[clamp(28px,4vw,40px)] font-bold tracking-tight text-balance">{title}</h1>
          {subtitle && <p className="muted mt-1.5 text-[15px]">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function Field({
  label,
  name,
  hint,
  className,
  ...props
}: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="label">{label}</span>
      <input name={name} className="input" {...props} />
      {hint && <span className="muted mt-1 block text-xs">{hint}</span>}
    </label>
  );
}

export function SelectField({
  label,
  name,
  options,
  className,
  ...props
}: {
  label: string;
  name: string;
  options: { value: string; label: string }[];
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="label">{label}</span>
      <select name={name} className="input" {...props}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TextArea({ label, name, ...props }: { label: string; name: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <textarea name={name} className="input min-h-20 py-2" {...props} />
    </label>
  );
}

const BADGE_TONES = {
  zinc: "bg-[var(--surface-3)] text-[var(--fg-muted)]",
  green: "bg-[var(--lime-bg)] text-[var(--lime)]",
  amber: "bg-[rgba(255,159,10,0.16)] text-[var(--orange)]",
  red: "bg-[var(--red-bg)] text-[var(--red)]",
  blue: "bg-[rgba(100,210,255,0.14)] text-[#64d2ff]",
} as const;

export function Badge({ children, tone = "zinc" }: { children: React.ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

export function EmptyState({ children, icon: Icon }: { children: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      {Icon && (
        <span className="surface-2 grid h-10 w-10 place-items-center rounded-full">
          <Icon className="muted h-5 w-5" aria-hidden />
        </span>
      )}
      <p className="muted max-w-sm text-sm">{children}</p>
    </div>
  );
}

export function LinkButton({ href, children, variant = "primary" }: { href: string; children: React.ReactNode; variant?: "primary" | "secondary" }) {
  return (
    <Link href={href} className={variant === "primary" ? "btn" : "btn-secondary"}>
      {children}
    </Link>
  );
}

/** Card de indicador (KPI) do padrão data-dense: rótulo, valor grande e contexto. */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "brand",
  href,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  tone?: "brand" | "blue" | "amber" | "red" | "slate";
  href?: string;
}) {
  const tones = {
    brand: "bg-[var(--lime-bg)] text-[var(--lime)]",
    blue: "bg-[rgba(100,210,255,0.14)] text-[#64d2ff]",
    amber: "bg-[rgba(255,159,10,0.16)] text-[var(--orange)]",
    red: "bg-[var(--red-bg)] text-[var(--red)]",
    slate: "bg-[var(--surface-3)] text-[var(--fg-muted)]",
  };
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="muted text-sm">{label}</span>
        {Icon && (
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tones[tone]}`}>
            <Icon className="h-4 w-4" aria-hidden />
          </span>
        )}
      </div>
      <div className="mt-2 text-[28px] font-semibold tracking-[-0.03em] tabular-nums">{value}</div>
      {hint && <div className="muted mt-1 text-xs">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="card card-hover block">
      {body}
    </Link>
  ) : (
    <div className="card">{body}</div>
  );
}

/** Cabeçalho de seção dentro de um card. */
export function CardTitle({ children, action, subtitle }: { children: React.ReactNode; action?: React.ReactNode; subtitle?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h2 className="font-semibold">{children}</h2>
        {subtitle && <p className="muted mt-0.5 text-xs">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Th({ children, right }: { children?: React.ReactNode; right?: boolean }) {
  return <th className={`muted px-3 py-2.5 text-[13px] font-medium ${right ? "text-right" : "text-left"}`}>{children}</th>;
}

export function Td({ children, right, className }: { children?: React.ReactNode; right?: boolean; className?: string }) {
  return <td className={`px-3 py-2.5 ${right ? "text-right tabular-nums" : ""} ${className ?? ""}`}>{children}</td>;
}

export const STATUS_TONE = { pesquisa: "blue", aprovado: "amber", ativo: "green", descontinuado: "zinc" } as const;

/** Rótulos legíveis para os valores internos (nunca mostrar "mercadolivre", "saida"...). */
export const STATUS_LABEL = { pesquisa: "Em pesquisa", aprovado: "Aprovado", ativo: "Ativo", descontinuado: "Descontinuado" } as const;
export const MOVEMENT_LABEL = { entrada: "Entrada", saida: "Saída", ajuste: "Ajuste" } as const;
export const MARKETPLACE_LABEL: Record<string, string> = { mercadolivre: "Mercado Livre", shopee: "Shopee", tiktokshop: "TikTok Shop" };
