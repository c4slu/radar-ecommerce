import { Calculator } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { SimpleCalculator } from "./simple-calculator";

/** Aceita ?preco= e ?custo= (ex.: link "Calcular" das oportunidades) e devolve no formato do campo. */
const asField = (v: string | undefined) => {
  const x = Number((v ?? "").replace(",", "."));
  return Number.isFinite(x) && x > 0 ? x.toFixed(2).replace(".", ",") : "";
};

export default async function CalculadoraPage({ searchParams }: { searchParams: Promise<{ preco?: string; custo?: string }> }) {
  const sp = await searchParams;
  return (
    <div>
      <PageHeader icon={Calculator} title="Calculadora de lucro" subtitle="Lucro, margem e preço de venda por unidade." />
      <SimpleCalculator initialPrice={asField(sp.preco)} initialCost={asField(sp.custo)} />
    </div>
  );
}
