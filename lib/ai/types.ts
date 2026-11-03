/**
 * Tipos de la capa de proveedor de IA. Las rutas no los usan directo: hablan
 * con lib/llm.ts, que mantiene las mismas funciones de siempre y por debajo
 * elige el proveedor.
 */

export type ProviderName = "anthropic" | "openai";

/**
 * Las cuatro cosas que la app le pide a un modelo:
 * - text:   leer el texto de una página de producto (estimar peso por link)
 * - search: buscar el producto por nombre en la web ("dar más detalle")
 * - image:  leer una captura de pantalla
 * - pdf:    leer un recibo de almacén
 */
export type AiTask = "text" | "search" | "image" | "pdf";

export interface AiRequest {
  task: AiTask;
  system: string;
  /** Texto del usuario. En image/pdf es la instrucción que acompaña al archivo. */
  user: string;
  /** Base64 sin prefijo `data:` (solo image/pdf). */
  fileBase64?: string;
  mediaType?: string;
  fileName?: string;
  /** Tiempo total disponible para esta llamada, incluido un posible fallback. */
  timeoutMs: number;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
}

export interface AiResult {
  ok: boolean;
  text: string | null;
  error: string | null;
  provider: ProviderName;
  model: string;
  usage: AiUsage | null;
  durationMs: number;
  /** Presente si esta respuesta vino de Anthropic porque OpenAI falló. */
  fallbackFrom?: ProviderName;
}

export interface AiProvider {
  name: ProviderName;
  model(): string;
  configured(): boolean;
  run(req: AiRequest): Promise<AiResult>;
}
