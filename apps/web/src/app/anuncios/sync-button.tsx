"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import type { ActionState } from "@/lib/forms";
import { syncMyListings } from "./actions";

/** Atualiza os anúncios pelo ML. Com `auto`, já atualiza uma vez ao abrir a página (dados antigos). */
export function SyncButton({ auto }: { auto: boolean }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>();
  const ran = useRef(false);
  const run = () =>
    start(async () => {
      try {
        setState(await syncMyListings());
      } catch {
        setState({ error: "Não deu para atualizar. Tente de novo." });
      }
    });
  useEffect(() => {
    if (!auto || ran.current) return;
    ran.current = true;
    run();
    // só na abertura da página
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="btn-secondary" onClick={run} disabled={pending}>
        <RefreshCw className={`h-4 w-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {pending ? "Lendo o Mercado Livre..." : "Atualizar"}
      </button>
      <span role="status" aria-live="polite" className={`text-sm ${state?.error ? "text-[var(--red)]" : "text-[var(--lime)]"}`}>
        {!pending && (state?.error ?? state?.ok)}
      </span>
    </div>
  );
}
