import type { AiUsage, ProviderName } from "./types";

/**
 * Precios de lista en US$, para estimar el costo de cada llamada en el
 * script de comparación. No se usan en producción.
 *
 * Revisados el 2026-11-03 en:
 * - OpenAI:    https://developers.openai.com/api/docs/pricing
 * - Anthropic: https://platform.claude.com/docs/en/about-claude/pricing
 *
 * Los precios cambian: si usás otro modelo, o pasó tiempo, actualizalos acá.
 * Un modelo que no esté en la tabla figura con costo "?" en el reporte.
 */
export const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = {
  // Anthropic
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
  // OpenAI
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6.1-terra": { input: 1, output: 5 },
};

/**
 * Por cada búsqueda web hecha, aparte de los tokens. Ambos cobran US$10 cada
 * 1.000 búsquedas; el contenido que traen se cobra como tokens de entrada,
 * que ya vienen contados en el uso que devuelve cada API.
 */
export const WEB_SEARCH_PER_CALL: Record<ProviderName, number> = {
  anthropic: 0.01,
  openai: 0.01,
};

export function estimateCostUsd(provider: ProviderName, model: string, usage: AiUsage | null): number | null {
  if (!usage) return null;
  const price = PRICE_PER_MTOK[model];
  if (!price) return null;
  return (
    (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 +
    usage.webSearches * WEB_SEARCH_PER_CALL[provider]
  );
}
