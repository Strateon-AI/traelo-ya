/**
 * Llamadas al modelo de IA. Las rutas usan estas cuatro funciones de
 * siempre; por debajo, lib/ai/provider.ts decide si va a Claude (Anthropic)
 * o a OpenAI según AI_PROVIDER, con reintento en Claude si OpenAI falla.
 *
 * Sin SDKs: cada proveedor es una sola petición HTTP, y así el proyecto no
 * suma dependencias nuevas.
 */

import { anyProviderConfigured, runAi } from "@/lib/ai/provider";
import type { AiResult } from "@/lib/ai/types";

export interface LlmResult {
  ok: boolean;
  text: string | null;
  error: string | null;
}

const TIMEOUT_MS = 45000;
/**
 * La búsqueda web hace varias vueltas (buscar, leer resultados, a veces
 * repetir), así que necesita más margen que una llamada normal — pero sigue
 * acotado para no comerse todo el maxDuration de la función junto con el
 * intento de leer la página que ya falló antes de llegar acá.
 */
const SEARCH_TIMEOUT_MS = 28000;

export function llmConfigured(): boolean {
  return anyProviderConfigured();
}

/**
 * true si hay un proveedor que puede buscar en la web y leer imágenes y PDF.
 * Antes eso era solo Anthropic; ahora los dos lo hacen.
 */
export function searchConfigured(): boolean {
  return anyProviderConfigured();
}

export async function askModel(systemPrompt: string, userContent: string): Promise<AiResult> {
  return runAi({ task: "text", system: systemPrompt, user: userContent, timeoutMs: TIMEOUT_MS });
}

/**
 * Igual que askModel, pero con búsqueda web. Se usa cuando no se pudo leer
 * la página del producto: el modelo busca el producto por nombre.
 */
export async function askModelWithSearch(systemPrompt: string, userContent: string): Promise<AiResult> {
  return runAi({ task: "search", system: systemPrompt, user: userContent, timeoutMs: SEARCH_TIMEOUT_MS });
}

/**
 * Lectura de una captura de pantalla. El timeout se recibe por parámetro
 * porque cada ruta tiene su propio maxDuration y tiene que vencer ANTES que
 * la función, para que el cliente reciba nuestro mensaje y no un 504.
 */
export async function askModelWithImage(
  systemPrompt: string,
  imageBase64: string,
  mediaType: string,
  timeoutMs: number = TIMEOUT_MS
): Promise<AiResult> {
  return runAi({
    task: "image",
    system: systemPrompt,
    user: "Analizá esta captura de pantalla de una página de producto.",
    fileBase64: imageBase64,
    mediaType,
    timeoutMs,
  });
}

/** Lectura de un PDF (recibo de almacén). Mismo criterio de timeout. */
export async function askModelWithDocument(
  systemPrompt: string,
  documentBase64: string,
  mediaType: string,
  timeoutMs: number = TIMEOUT_MS
): Promise<AiResult> {
  return runAi({
    task: "pdf",
    system: systemPrompt,
    user: "Leé este recibo de almacén y extraé los datos.",
    fileBase64: documentBase64,
    mediaType,
    fileName: "recibo.pdf",
    timeoutMs,
  });
}
