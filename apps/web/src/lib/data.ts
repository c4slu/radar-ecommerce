import "server-only";
import { getDb, settings } from "@radar/db";

/** Critérios do dashboard de oportunidades (tabela settings, editáveis em Configurações). */
export interface AppSettings {
  oppPriceMin: number;
  oppPriceMax: number;
  oppMaxListings: number;
}

const DEFAULTS: AppSettings = {
  oppPriceMin: 30,
  oppPriceMax: 300,
  oppMaxListings: 5,
};

const KEY_MAP: Record<string, keyof AppSettings> = {
  opp_price_min: "oppPriceMin",
  opp_price_max: "oppPriceMax",
  opp_max_listings: "oppMaxListings",
};
export const SETTINGS_KEYS = Object.fromEntries(Object.entries(KEY_MAP).map(([k, v]) => [v, k])) as Record<
  keyof AppSettings,
  string
>;

export async function getSettings(): Promise<AppSettings> {
  const rows = await getDb().select().from(settings);
  const out: AppSettings = { ...DEFAULTS };
  for (const r of rows) {
    const key = KEY_MAP[r.key];
    if (key) (out as unknown as Record<string, unknown>)[key] = r.value;
  }
  return out;
}
