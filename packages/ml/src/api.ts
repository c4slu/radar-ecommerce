import { getAccessToken, MlError } from "./auth";

const API = "https://api.mercadolibre.com";
export const SITE = "MLB";

/** GET autenticado na API do ML, com renovação de token em 401 e espera em 429. */
export async function mlGet<T>(path: string, attempt = 0): Promise<T> {
  const token = await getAccessToken(attempt > 0 && attempt < 2);
  const res = await fetch(API + path, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.ok) return (await res.json()) as T;
  const body = await res.json().catch(() => null);
  if (res.status === 401 && attempt === 0) return mlGet<T>(path, 1);
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    return mlGet<T>(path, attempt + 1);
  }
  if (res.status === 403 && (body as { blocked_by?: string } | null)?.blocked_by === "PolicyAgent") {
    throw new MlError(
      `O Mercado Livre bloqueou este recurso para a sua aplicação (${path.split("?")[0]}). ` +
        "Desde 2025 a busca, o catálogo e as tendências só ficam liberados para aplicações autorizadas pelo ML.",
      403,
      body,
    );
  }
  throw new MlError(`ML ${res.status} em ${path}: ${JSON.stringify(body)?.slice(0, 300)}`, res.status, body);
}

/** 403 com `blocked_by: "PolicyAgent"`: a aplicação não tem a permissão funcional do recurso. */
export function isPolicyAgentBlock(err: unknown): err is MlError {
  return err instanceof MlError && err.status === 403 && (err.body as { blocked_by?: string } | null)?.blocked_by === "PolicyAgent";
}

/** Palavras mais buscadas no ML (geral ou por categoria), em ordem de popularidade. */
export async function getTrends(categoryId?: string): Promise<{ keyword: string; url: string }[]> {
  return mlGet(`/trends/${SITE}${categoryId ? `/${categoryId}` : ""}`);
}
