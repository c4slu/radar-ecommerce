"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, mlListings } from "@radar/db";
import { requireUser } from "@/lib/auth";
import { firstError, formObject, zIntOpt, zNumOpt, type ActionState } from "@/lib/forms";

const lotSchema = z.object({
  custo: zNumOpt().refine((v) => v == null || v >= 0, "Custo inválido"),
  quantidade: zIntOpt().refine((v) => v == null || v >= 1, "Use 1 ou mais"),
  inicio: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .refine((v) => v <= new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }), "A data não pode ser no futuro")
    .optional(),
  frete: zNumOpt().refine((v) => v == null || v >= 0, "Frete inválido"),
  outros: zNumOpt().refine((v) => v == null || v >= 0, "Valor inválido"),
});

/** Mensagem curta para o usuário (sem stack nem resposta crua do ML). */
const message = (err: unknown) => (err instanceof Error ? err.message.slice(0, 220) : "Erro inesperado");

export async function syncMyListings(): Promise<ActionState> {
  await requireUser();
  try {
    const { syncListings } = await import("@radar/ml");
    const r = await syncListings();
    revalidatePath("/anuncios");
    const notes = [
      r.withoutVisits ? `${r.withoutVisits} sem dados de visitas` : null,
      r.truncated ? "só os primeiros 100 foram lidos" : null,
    ].filter(Boolean);
    return { ok: `${r.count} ${r.count === 1 ? "anúncio atualizado" : "anúncios atualizados"}${notes.length ? ` (${notes.join("; ")})` : ""}` };
  } catch (err) {
    console.error("[anuncios] sincronização:", err);
    return { error: message(err) };
  }
}

export async function saveLot(itemId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireUser();
  const parsed = lotSchema.safeParse(formObject(fd));
  if (!parsed.success) return { error: firstError(parsed.error) };
  const d = parsed.data;
  const db = getDb();
  const [before] = await db.select({ start: mlListings.lotStartedOn }).from(mlListings).where(eq(mlListings.itemId, itemId));
  if (!before) return { error: "Anúncio não encontrado" };
  await db
    .update(mlListings)
    .set({
      unitCost: d.custo ?? null,
      lotQuantity: d.quantidade ?? null,
      lotStartedOn: d.inicio ?? null,
      shippingPerUnit: d.frete ?? 0,
      otherPerUnit: d.outros ?? 0,
    })
    .where(eq(mlListings.itemId, itemId));
  // mudou o período medido: precisa ler visitas e vendas de novo
  if (before.start !== (d.inicio ?? null)) {
    const r = await syncMyListings();
    if (r?.error) return { error: `Custos salvos, mas não deu para medir o novo período: ${r.error}` };
  }
  revalidatePath("/anuncios");
  return { ok: "Salvo" };
}
