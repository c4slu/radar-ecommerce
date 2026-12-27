"use client";

import { useMemo, useState } from "react";
import { calculateProfit, parseLocaleNumber, priceForTargetMargin } from "@radar/core";
import { brl, pct } from "@/lib/format";

/** Tarifas de referência (as do ML mudam por categoria e preço: confira na sua conta). */
const PRESETS = {
  classico: { label: "ML Clássico", pct: "11,5", fixed: "0" },
  premium: { label: "ML Premium", pct: "16,5", fixed: "0" },
  manual: { label: "Outro", pct: "", fixed: "" },
} as const;
type PresetKey = keyof typeof PRESETS;

/** Texto do campo -> número (vazio ou inválido vira 0). */
const n = (v: string) => {
  const x = parseLocaleNumber(v);
  return x != null && Number.isFinite(x) ? x : 0;
};
const money = (v: number) => v.toFixed(2).replace(".", ",");

function NumberField({
  label,
  value,
  onChange,
  hint,
  prefix,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  prefix?: string;
}) {
  return (
    <label className="block">
      <span className="label">
        {label}
        {prefix ? ` (${prefix})` : ""}
      </span>
      <input className="input" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="muted mt-1 block text-xs">{hint}</span>}
    </label>
  );
}

export function SimpleCalculator({ initialPrice, initialCost }: { initialPrice: string; initialCost: string }) {
  const [price, setPrice] = useState(initialPrice);
  const [cost, setCost] = useState(initialCost);
  const [preset, setPreset] = useState<PresetKey>("classico");
  const [feePct, setFeePct] = useState<string>(PRESETS.classico.pct);
  const [fixedFee, setFixedFee] = useState<string>(PRESETS.classico.fixed);
  const [shipping, setShipping] = useState("");
  const [tax, setTax] = useState("0");
  const [ads, setAds] = useState("");
  const [packaging, setPackaging] = useState("");
  const [other, setOther] = useState("");
  const [target, setTarget] = useState("20");

  const choosePreset = (k: PresetKey) => {
    setPreset(k);
    if (k !== "manual") {
      setFeePct(PRESETS[k].pct);
      setFixedFee(PRESETS[k].fixed);
    }
  };

  const base = useMemo(
    () => ({
      cost: n(cost),
      feePct: n(feePct) / 100,
      fixedFee: n(fixedFee),
      shipping: n(shipping),
      taxPct: n(tax) / 100,
      adsPct: n(ads) / 100,
      packaging: n(packaging),
      otherPerUnit: n(other),
    }),
    [cost, feePct, fixedFee, shipping, tax, ads, packaging, other],
  );
  const priceNum = n(price);
  const result = useMemo(() => calculateProfit({ ...base, price: priceNum }), [base, priceNum]);
  const targetPrice = useMemo(() => priceForTargetMargin(base, n(target) / 100), [base, target]);
  const ready = priceNum > 0;
  const tone = !ready ? "text-zinc-400" : result.status === "lucro" ? "text-emerald-700 dark:text-emerald-400" : result.status === "prejuizo" ? "text-red-600 dark:text-red-400" : "";

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
      <div className="card space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField label="Preço de venda" prefix="R$" value={price} onChange={setPrice} />
          <NumberField label="Custo do produto" prefix="R$" value={cost} onChange={setCost} hint="Já com o frete da compra" />
        </div>

        <div>
          <span className="label">Tarifa do marketplace</span>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
              <button key={k} type="button" aria-pressed={preset === k} onClick={() => choosePreset(k)} className={preset === k ? "btn" : "btn-secondary"}>
                {PRESETS[k].label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <NumberField
              label="Comissão"
              prefix="%"
              value={feePct}
              onChange={(v) => {
                setFeePct(v);
                setPreset("manual");
              }}
            />
            <NumberField
              label="Tarifa fixa por venda"
              prefix="R$"
              value={fixedFee}
              onChange={(v) => {
                setFixedFee(v);
                setPreset("manual");
              }}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField label="Frete pago por você" prefix="R$" value={shipping} onChange={setShipping} />
          <NumberField label="Imposto sobre a venda" prefix="%" value={tax} onChange={setTax} hint="MEI = 0; Simples ~4 a 6" />
          <NumberField label="Publicidade" prefix="% do preço" value={ads} onChange={setAds} />
          <NumberField label="Embalagem" prefix="R$" value={packaging} onChange={setPackaging} />
          <NumberField label="Outros custos por unidade" prefix="R$" value={other} onChange={setOther} />
          <NumberField label="Margem desejada" prefix="%" value={target} onChange={setTarget} hint="Para o preço sugerido" />
        </div>
      </div>

      <div className="space-y-4">
        <div className="card">
          <div className="text-xs uppercase tracking-wide text-zinc-400">Lucro por unidade</div>
          <div className={`mt-1 text-4xl font-semibold ${tone}`} aria-live="polite">
            {ready ? brl(result.profit) : "-"}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Margem" value={ready ? pct(result.margin, 1) : "-"} />
            <Stat label="ROI" value={ready ? pct(result.roi, 0) : "-"} hint="lucro / custo" />
            <Stat label="Preço mínimo" value={brl(result.minPrice)} hint="sem prejuízo" />
            <Stat label={`Preço p/ ${pct(n(target) / 100, 0)}`} value={brl(targetPrice)} hint="margem desejada" />
          </div>
          {targetPrice != null && (
            <button type="button" className="btn-secondary mt-4" onClick={() => setPrice(money(targetPrice))}>
              Usar o preço sugerido
            </button>
          )}
          {targetPrice == null && <p className="muted mt-4 text-xs">Comissão, imposto, publicidade e margem somam 100% ou mais: não existe preço que entregue essa margem.</p>}
        </div>

        <div className="card overflow-x-auto">
          <h2 className="mb-3 font-medium">Para onde vai o dinheiro</h2>
          <table className="table-rows w-full text-sm">
            <tbody>
              {ready &&
                result.lines.map((l) => (
                  <tr key={l.key} className="border-t border-[var(--border)] first:border-0">
                    <td className="py-2">{l.label}</td>
                    <td className="py-2 text-right tabular-nums">{brl(l.amount)}</td>
                    <td className="py-2 text-right tabular-nums text-zinc-500">{pct(l.amount / priceNum, 1)}</td>
                  </tr>
                ))}
              {ready && (
                <tr className="border-t border-[var(--border)] font-medium">
                  <td className="py-2">Lucro</td>
                  <td className={`py-2 text-right tabular-nums ${tone}`}>{brl(result.profit)}</td>
                  <td className="py-2 text-right tabular-nums text-zinc-500">{pct(result.margin, 1)}</td>
                </tr>
              )}
              {!ready && (
                <tr>
                  <td className="muted py-2">Informe o preço de venda para ver o detalhamento.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs uppercase tracking-wide text-zinc-400">{label}</div>
      <div className="whitespace-nowrap font-medium">{value}</div>
      {hint && <div className="muted whitespace-nowrap text-xs">{hint}</div>}
    </div>
  );
}
