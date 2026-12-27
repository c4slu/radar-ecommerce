import { NextResponse, type NextRequest } from "next/server";

/**
 * URL de retorno de chamada de notificações do Mercado Livre (DevCenter > sua aplicação).
 * O ML envia um POST com { topic, resource, user_id, ... } quando algo muda e espera um 200
 * em poucos segundos. Hoje o Radar não usa as notificações (a coleta é por polling no GitHub
 * Actions); a rota existe para o cadastro do app aceitar e para o ML não marcar a URL como
 * inválida. Endpoint público (liberado no proxy): não grava nada, só registra topic/resource.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { topic?: unknown; resource?: unknown };
    console.log("[ml/notifications]", String(body.topic ?? "?").slice(0, 40), String(body.resource ?? "?").slice(0, 120));
  } catch {
    // corpo vazio ou inválido: ainda responde 200 para o ML não repetir a entrega
  }
  return NextResponse.json({ ok: true });
}

/** Permite abrir a URL no navegador para conferir que está no ar. */
export function GET() {
  return NextResponse.json({ ok: true });
}
