import type { AiProvider, AiRequest, AiResult, ProviderName } from "./types";
import { anthropicProvider } from "./anthropic";
import { openAiProvider } from "./openai";
import { redactSecrets } from "./http";

/**
 * Elección de proveedor.
 *
 * - AI_PROVIDER=anthropic|openai (por defecto: anthropic). Cualquier otro
 *   valor se trata como anthropic.
 * - Si el proveedor elegido no tiene su API key cargada, se usa el otro —
 *   así funcionaba antes (Anthropic si había key, si no OpenAI).
 * - Si OpenAI falla y hay key de Anthropic, se reintenta con Anthropic y se
 *   deja un aviso en los logs (sin claves). Al revés no: si Claude falla, el
 *   error se devuelve como siempre.
 *
 * El reintento usa el tiempo que queda de la llamada original, no uno nuevo:
 * cada ruta tiene un maxDuration en Vercel, y si OpenAI tardó 20 s en
 * fallar, Claude no puede tener otros 25 s o Vercel corta la función.
 */

const PROVIDERS: Record<ProviderName, AiProvider> = {
  anthropic: anthropicProvider,
  openai: openAiProvider,
};

/** Menos que esto no alcanza para una llamada útil: mejor devolver el error. */
const MIN_FALLBACK_MS = 5000;

export function selectedProviderName(): ProviderName {
  return (process.env.AI_PROVIDER || "").trim().toLowerCase() === "openai" ? "openai" : "anthropic";
}

export function getProvider(name: ProviderName): AiProvider {
  return PROVIDERS[name];
}

function otherProvider(name: ProviderName): ProviderName {
  return name === "openai" ? "anthropic" : "openai";
}

/** El proveedor que efectivamente se va a usar (el elegido, o el otro si al elegido le falta la key). */
export function activeProvider(): AiProvider | null {
  const chosen = PROVIDERS[selectedProviderName()];
  if (chosen.configured()) return chosen;
  const other = PROVIDERS[otherProvider(chosen.name)];
  return other.configured() ? other : null;
}

export function anyProviderConfigured(): boolean {
  return activeProvider() !== null;
}

export async function runAi(req: AiRequest): Promise<AiResult> {
  const deadline = Date.now() + req.timeoutMs;
  const primary = activeProvider();

  if (!primary) {
    return {
      ok: false,
      text: null,
      error: "No hay API key de modelo configurada.",
      provider: selectedProviderName(),
      model: PROVIDERS[selectedProviderName()].model(),
      usage: null,
      durationMs: 0,
    };
  }

  const result = await primary.run(req);
  if (result.ok || primary.name !== "openai" || !anthropicProvider.configured()) {
    return result;
  }

  const remaining = deadline - Date.now();
  const motivo = redactSecrets(result.error ?? "sin detalle");
  if (remaining < MIN_FALLBACK_MS) {
    console.warn(
      `[ai] OpenAI (${result.model}) falló en "${req.task}" y no queda tiempo para reintentar con Anthropic: ${motivo}`
    );
    return result;
  }

  console.warn(
    `[ai] OpenAI (${result.model}) falló en "${req.task}" tras ${result.durationMs} ms; reintento con Anthropic. Motivo: ${motivo}`
  );
  const fallback = await anthropicProvider.run({ ...req, timeoutMs: remaining });
  if (!fallback.ok) {
    console.warn(`[ai] El reintento con Anthropic también falló en "${req.task}": ${redactSecrets(fallback.error ?? "")}`);
  }
  return { ...fallback, fallbackFrom: "openai" };
}
