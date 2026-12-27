import { Settings } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Badge, Field, PageHeader, Td } from "@/components/ui";
import { getSettings } from "@/lib/data";
import { saveSettings } from "./actions";
import { MlCard } from "./ml-card";

export const dynamic = "force-dynamic";

const INTEGRATIONS = [
  { name: "Supabase (login)", vars: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "ALLOWED_EMAIL"], phase: "em uso" },
  { name: "Banco de dados", vars: ["DATABASE_URL"], phase: "em uso" },
  { name: "Mercado Livre (app)", vars: ["ML_CLIENT_ID", "ML_CLIENT_SECRET"], phase: "catálogo e oportunidades" },
];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ml?: string; detalhe?: string }> }) {
  const { ml, detalhe } = await searchParams;
  const s = await getSettings();

  return (
    <div className="space-y-6">
      <PageHeader icon={Settings} title="Configurações" subtitle="Critérios das oportunidades e conexão com o Mercado Livre." />

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-medium">Critérios das oportunidades</h2>
          <ActionForm action={saveSettings}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Máx. de anúncios" name="oppMaxListings" defaultValue={s.oppMaxListings} inputMode="numeric" hint="o que conta como poucos" />
              <Field label="Preço de (R$)" name="oppPriceMin" defaultValue={s.oppPriceMin} inputMode="decimal" />
              <Field label="até (R$)" name="oppPriceMax" defaultValue={s.oppPriceMax} inputMode="decimal" />
            </div>
          </ActionForm>
        </div>

        <div className="space-y-6">
          <MlCard status={ml} detail={detalhe} />
          <div className="card overflow-x-auto">
            <h2 className="mb-3 font-medium">Integrações (.env)</h2>
            <table className="table-rows w-full text-sm">
              <tbody>
                {INTEGRATIONS.map((i) => {
                  const missing = i.vars.filter((v) => !process.env[v]);
                  return (
                    <tr key={i.name} className="border-t border-zinc-100 first:border-0 dark:border-zinc-800">
                      <Td>{i.name}</Td>
                      <Td>{missing.length === 0 ? <Badge tone="green">configurado</Badge> : <Badge tone="red">falta {missing.join(", ")}</Badge>}</Td>
                      <Td right className="text-xs text-zinc-500">
                        {i.phase}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
