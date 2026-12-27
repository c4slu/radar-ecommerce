"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, settings } from "@radar/db";
import { requireUser } from "@/lib/auth";
import { SETTINGS_KEYS } from "@/lib/data";
import { firstError, formObject, zInt, zNum, type ActionState } from "@/lib/forms";

const settingsSchema = z
  .object({
    oppMaxListings: zInt().refine((v) => v >= 1, "Máximo de anúncios deve ser 1 ou mais"),
    oppPriceMin: zNum().refine((v) => v >= 0, "Preço mínimo inválido"),
    oppPriceMax: zNum().refine((v) => v > 0, "Preço máximo inválido"),
  })
  .refine((d) => d.oppPriceMax > d.oppPriceMin, "Faixa de preço: o máximo deve ser maior que o mínimo");

export async function saveSettings(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireUser();
  const parsed = settingsSchema.safeParse(formObject(fd));
  if (!parsed.success) return { error: firstError(parsed.error) };
  const rows = Object.entries(parsed.data).map(([k, value]) => ({
    key: SETTINGS_KEYS[k as keyof typeof parsed.data],
    value,
  }));
  await getDb()
    .insert(settings)
    .values(rows)
    .onConflictDoUpdate({ target: settings.key, set: { value: sql`excluded.value`, updatedAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: "Critérios salvos" };
}

export async function disconnectMl() {
  await requireUser();
  const { disconnect } = await import("@radar/ml");
  await disconnect();
  revalidatePath("/configuracoes");
}
