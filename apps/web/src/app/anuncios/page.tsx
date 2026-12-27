import { Store } from "lucide-react";
import { ne } from "drizzle-orm";
import { daysBetween, evaluateListing, LISTING_RULES, listingTips, type ListingResult, type ListingVerdict } from "@radar/core";
import { getDb, mlListings } from "@radar/db";
import { ActionForm } from "@/components/action-form";
import { Badge, EmptyState, Field, PageHeader, StatCard } from "@/components/ui";
import { brl, dateBr, num, pct } from "@/lib/format";
import { saveLot } from "./actions";
import { SyncButton } from "./sync-button";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Listing = typeof mlListings.$inferSelect;
type Daily = { d: string; v: number; s: number };
interface Row {
  l: Listing;
  days: number;
  r: ListingResult;
  tips: string[];
}

/** atualiza sozinho ao abrir se a última leitura tiver mais que isso */
const STALE_MS = 3 * 3_600_000;
/** comissão estimada antes da primeira venda, igual à da calculadora */
const FEE_PCT: Record<string, number> = { gold_special: 0.115, gold_pro: 0.165 };

const GROUPS: { verdict: ListingVerdict; title: string; subtitle: string; tone: "green" | "amber" | "red" | "zinc" }[] = [
  { verdict: "comprar", title: "Continue comprando", subtitle: "Vendem rápido e com margem.", tone: "green" },
  { verdict: "melhorar", title: "Dá para melhorar", subtitle: "Ajuste antes de comprar mais.", tone: "amber" },
  { verdict: "parar", title: "Não compre mais", subtitle: "Muita visita e nenhuma venda.", tone: "red" },
  { verdict: "observar", title: "Observe", subtitle: "Ainda falta dado para decidir.", tone: "zinc" },
];

const money = (v: number | null) => (v == null ? "" : v.toFixed(2).replace(".", ","));

function toRow(l: Listing): Row {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const days = Math.max(1, daysBetween(l.measuredFrom, day(l.syncedAt)));
  const r = evaluateListing({
    quantity: l.lotQuantity ?? l.sold + l.available,
    unitCost: l.unitCost,
    shippingPerUnit: l.shippingPerUnit,
    otherPerUnit: l.otherPerUnit,
    days,
    daysToLastSale: l.lastSaleOn ? daysBetween(l.measuredFrom, l.lastSaleOn) : null,
    visits: l.visits,
    sold: l.sold,
    revenue: l.revenue,
    fees: l.fees,
    price: l.price,
    estimatedFeePct: FEE_PCT[l.listingType ?? ""],
  });
  return { l, days, r, tips: listingTips({ status: l.status, available: l.available, title: l.title, pictures: l.pictures, visits: l.visits, sold: l.sold, days }) };
}

export default async function ListingsPage() {
  let setupNeeded = false;
  const listings = await getDb()
    .select()
    .from(mlListings)
    .where(ne(mlListings.status, "closed"))
    .catch((err: unknown) => {
      const m = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
      if (!/does not exist|não existe/i.test(m)) throw err;
      setupNeeded = true;
      return [] as Listing[];
    });

  const rows = listings.map(toRow).sort((a, b) => (b.r.profit ?? 0) - (a.r.profit ?? 0) || b.l.sold - a.l.sold || (b.l.visits ?? 0) - (a.l.visits ?? 0));
  const lastSync = listings.reduce<Date | null>((a, l) => (!a || l.syncedAt > a ? l.syncedAt : a), null);
  const stale = !setupNeeded && (!lastSync || Date.now() - lastSync.getTime() > STALE_MS);
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const visits = sum((r) => r.l.visits ?? 0);
  const sold = sum((r) => r.l.sold);
  const noCost = rows.filter((r) => r.l.unitCost == null).length;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Store}
        title="Meus anúncios"
        subtitle="Onde continuar comprando e onde melhorar, com os dados da sua conta."
        action={!setupNeeded && <SyncButton auto={stale} />}
      />

      {setupNeeded ? (
        <div className="card text-sm">
          <p className="font-medium">Falta criar a tabela dos anúncios no banco.</p>
          <p className="muted mt-1">
            No Supabase, abra o SQL Editor e rode o conteúdo de <code>packages/db/migrations/0004_ml_listings.sql</code> (ou rode <code>npm run db:setup</code> no computador).
          </p>
        </div>
      ) : !rows.length ? (
        <div className="card">
          <EmptyState icon={Store}>Nenhum anúncio ativo ou pausado por aqui ainda. Confira se o Mercado Livre está conectado em Ajustes e toque em Atualizar.</EmptyState>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Vendas" value={num(sold)} hint={`${rows.length} ${rows.length === 1 ? "anúncio" : "anúncios"}`} />
            <StatCard label="Receita" value={brl(sum((r) => r.l.revenue))} hint="pedidos pagos" />
            <StatCard label="Lucro" value={noCost === rows.length ? "-" : brl(sum((r) => r.r.profit ?? 0))} hint={noCost ? `falta o custo de ${noCost}` : "das unidades vendidas"} />
            <StatCard label="Visitas" value={num(visits)} hint={visits ? `${pct(sold / visits)} viram venda` : undefined} />
          </div>

          {GROUPS.map((g) => {
            const list = rows.filter((r) => r.r.verdict === g.verdict);
            if (!list.length) return null;
            return (
              <section key={g.verdict} className="space-y-3">
                <div>
                  <h2 className="flex items-center gap-2 text-[22px] font-bold">
                    {g.title} <Badge tone={g.tone}>{list.length}</Badge>
                  </h2>
                  <p className="muted mt-1 text-sm">{g.subtitle}</p>
                </div>
                <div className="grid items-start gap-4 lg:grid-cols-2">
                  {list.map((row) => (
                    <ListingCard key={row.l.itemId} row={row} tone={g.tone} />
                  ))}
                </div>
              </section>
            );
          })}

          <p className="muted text-xs">
            Cada anúncio é medido desde o início do lote ou, sem essa data, nos últimos {LISTING_RULES.windowDays} dias. O Mercado Livre pode levar até 48 horas para contar as visitas.
            {lastSync && ` Atualizado em ${lastSync.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}.`}
          </p>
        </>
      )}
    </div>
  );
}

function ListingCard({ row: { l, days, r, tips }, tone }: { row: Row; tone: "green" | "amber" | "red" | "zinc" }) {
  return (
    <article className="card min-w-0 space-y-4">
      <div className="flex items-start gap-3">
        {l.thumbnail && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={l.thumbnail} alt="" className="h-14 w-14 shrink-0 rounded-xl bg-white object-contain" loading="lazy" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug">
            {l.permalink ? (
              <a href={l.permalink} target="_blank" rel="noreferrer" className="hover:underline">
                {l.title}
              </a>
            ) : (
              l.title
            )}
          </h3>
          <p className="muted mt-1 text-[13px]">
            {brl(l.price)} · {num(l.available)} no anúncio{l.status === "paused" ? " · pausado" : ""}
          </p>
        </div>
      </div>

      <div>
        <Badge tone={tone}>{r.title}</Badge>
        <p className="mt-2 text-sm">{r.reason}</p>
        {r.suggestedQty != null && (
          <p className="mt-1 text-sm font-semibold text-[var(--lime)]">
            Sugestão: comprar {num(r.suggestedQty)} {r.suggestedQty === 1 ? "unidade" : "unidades"}
            {l.unitCost != null && ` (${brl(r.suggestedQty * l.unitCost)})`}
          </p>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Vendas" value={num(l.sold)} hint={`em ${days} ${days === 1 ? "dia" : "dias"}`} />
        <Stat label="Visitas" value={num(l.visits)} hint={r.conversion != null ? `${pct(r.conversion)} compram` : undefined} />
        <Stat label="Lucro/un." value={brl(r.unitProfit)} hint={r.unitProfit == null ? "informe o custo" : r.estimated ? "estimado" : r.margin != null ? `margem ${pct(r.margin, 0)}` : undefined} negative={(r.unitProfit ?? 0) < 0} />
        <Stat label="Lucro total" value={l.sold ? brl(r.profit) : "-"} negative={(r.profit ?? 0) < 0} />
      </dl>

      <DailyBars data={(l.daily ?? []) as Daily[]} />

      {tips.length > 0 && (
        <div>
          <h4 className="text-[13px] font-medium text-[var(--fg-muted)]">Melhore o anúncio</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm">
            {tips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{l.unitCost == null ? "Informar custo e lote" : "Editar custo e lote"}</summary>
        <ActionForm action={saveLot.bind(null, l.itemId)} className="mt-2 space-y-4" variant="secondary">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Custo por unidade (R$)" name="custo" defaultValue={money(l.unitCost)} inputMode="decimal" hint="Com o frete da compra. Se vende em kit, o custo do kit." />
            <Field label="Unidades compradas" name="quantidade" defaultValue={l.lotQuantity ?? ""} inputMode="numeric" hint="Vazio = vendidas + disponíveis" />
            <Field label="Início do lote" name="inicio" type="date" defaultValue={l.lotStartedOn ?? ""} hint={`Medindo desde ${dateBr(l.measuredFrom)}`} />
            <Field label="Frete que você paga (R$)" name="frete" defaultValue={money(l.shippingPerUnit)} inputMode="decimal" hint="Por venda" />
            <Field label="Embalagem e outros (R$)" name="outros" defaultValue={money(l.otherPerUnit)} inputMode="decimal" hint="Por venda" />
          </div>
        </ActionForm>
      </details>
    </article>
  );
}

function Stat({ label, value, hint, negative }: { label: string; value: string; hint?: string; negative?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="muted text-[13px]">{label}</dt>
      <dd className={`whitespace-nowrap font-semibold tabular-nums ${negative ? "text-[var(--red)]" : ""}`}>{value}</dd>
      {hint && <dd className="muted text-xs">{hint}</dd>}
    </div>
  );
}

/** Visitas por dia; os dias com venda ficam em verde. */
function DailyBars({ data }: { data: Daily[] }) {
  const last = data.slice(-30);
  if (last.length < 2 || !last.some((d) => d.v || d.s)) return null;
  const max = Math.max(1, ...last.map((d) => d.v));
  return (
    <figure>
      <div className="flex h-12 items-end gap-[3px]" role="img" aria-label={`Visitas por dia de ${dateBr(last[0]!.d)} a ${dateBr(last.at(-1)!.d)}`}>
        {last.map((d) => (
          <span
            key={d.d}
            title={`${dateBr(d.d)}: ${d.v} visitas, ${d.s} vendas`}
            className={`min-w-0 flex-1 rounded-sm ${d.s ? "bg-[var(--lime)]" : "bg-[var(--surface-3)]"}`}
            style={{ height: `${Math.max(6, (d.v / max) * 100)}%` }}
          />
        ))}
      </div>
      <figcaption className="muted mt-1.5 text-xs">
        Visitas por dia. <span className="text-[var(--lime)]">Verde</span> = dia com venda.
      </figcaption>
    </figure>
  );
}
