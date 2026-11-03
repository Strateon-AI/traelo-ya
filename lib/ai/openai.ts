import type { AiProvider, AiRequest, AiResult, AiUsage } from "./types";
import { redactSecrets, withTimeout } from "./http";

/**
 * OpenAI por la Responses API (POST /v1/responses), sin SDK, igual que
 * Anthropic. Formatos según la documentación oficial (revisada 2026-11-03):
 *
 * - Imagen: { type: "input_image", image_url: "data:<mime>;base64,…" }
 *   https://developers.openai.com/api/docs/guides/images-vision
 * - PDF:    { type: "input_file", filename, file_data: "data:application/pdf;base64,…" }
 *   Con modelos con visión, la API extrae el texto y además una imagen de
 *   cada página. https://developers.openai.com/api/docs/guides/file-inputs
 * - Búsqueda web: tools: [{ type: "web_search" }]
 *   https://developers.openai.com/api/docs/guides/tools-web-search
 *
 * Modelo por defecto: gpt-6-luna, el más barato de la lista (US$0,10 por
 * millón de tokens de entrada, US$0,50 de salida), con entrada de imagen,
 * Responses API y la herramienta web_search.
 * https://developers.openai.com/api/docs/models/gpt-6-luna
 *
 * El modelo de salida es el mismo JSON de siempre: el prompt es el mismo y
 * el parseo lo hacen las mismas funciones de lib/weightEstimate.ts.
 */

const DEFAULT_MODEL = "gpt-6-luna";

/**
 * En los modelos de razonamiento, max_output_tokens incluye los tokens que
 * el modelo usa para pensar, no solo la respuesta. Por eso es bastante más
 * alto que el max_tokens de Claude: si se queda corto, la respuesta sale
 * cortada ("incomplete") y la llamada falla. Solo se cobra lo que se usa.
 */
const MAX_OUTPUT_TOKENS: Record<AiRequest["task"], number> = {
  text: 4000,
  search: 6000,
  image: 4000,
  pdf: 6000,
};

const TASK_LABEL: Record<AiRequest["task"], string> = {
  text: "OpenAI",
  search: "OpenAI (búsqueda)",
  image: "OpenAI (imagen)",
  pdf: "OpenAI (documento)",
};

function model(): string {
  return process.env.OPENAI_MODEL || DEFAULT_MODEL;
}

/**
 * Los modelos de razonamiento (o-series, gpt-5*, gpt-6*) aceptan
 * `reasoning.effort` y no `temperature`; los anteriores (gpt-4o, gpt-4.1)
 * al revés. Mandar el parámetro equivocado hace fallar la llamada.
 */
export function isReasoningModel(name: string): boolean {
  return /^(o\d|gpt-5|gpt-6)/i.test(name);
}

/** "low" por defecto: estas tareas son de extracción, no de razonamiento largo. */
function reasoningEffort(): string {
  return (process.env.OPENAI_REASONING_EFFORT || "low").trim().toLowerCase();
}

function buildContent(req: AiRequest): unknown[] {
  const instruction = { type: "input_text", text: req.user };
  switch (req.task) {
    case "image":
      return [
        {
          type: "input_image",
          image_url: `data:${req.mediaType};base64,${req.fileBase64}`,
          detail: "auto",
        },
        instruction,
      ];
    case "pdf":
      return [
        {
          type: "input_file",
          filename: req.fileName || "recibo.pdf",
          file_data: `data:application/pdf;base64,${req.fileBase64}`,
        },
        instruction,
      ];
    default:
      return [instruction];
  }
}

interface OpenAiOutputItem {
  type: string;
  content?: Array<{ type: string; text?: string }>;
}

interface OpenAiResponse {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { message?: string } | null;
  output?: OpenAiOutputItem[];
  output_text?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * El texto de la respuesta está en los ítems "message" del arreglo output
 * (con búsqueda, antes vienen los ítems "web_search_call"). Se toma el
 * último mensaje, que es la respuesta final — mismo criterio que con Claude.
 */
export function extractOpenAiText(data: OpenAiResponse): string | null {
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text;
  const messages = (data.output ?? []).filter((item) => item.type === "message");
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = (messages[i].content ?? [])
      .filter((c) => c.type === "output_text" && typeof c.text === "string")
      .map((c) => c.text)
      .join("");
    if (text.trim()) return text;
  }
  return null;
}

function readUsage(data: OpenAiResponse): AiUsage | null {
  if (!data.usage) return null;
  return {
    inputTokens: data.usage.input_tokens ?? 0,
    outputTokens: data.usage.output_tokens ?? 0,
    webSearches: (data.output ?? []).filter((item) => item.type === "web_search_call").length,
  };
}

export function buildOpenAiBody(req: AiRequest, modelName: string): Record<string, unknown> {
  return {
    model: modelName,
    instructions: req.system,
    input: [{ role: "user", content: buildContent(req) }],
    max_output_tokens: MAX_OUTPUT_TOKENS[req.task],
    // Que OpenAI no guarde la conversación: los recibos traen datos de
    // terceros y no hay ninguna razón para dejarlos almacenados del otro lado.
    store: false,
    ...(isReasoningModel(modelName)
      ? { reasoning: { effort: reasoningEffort() } }
      : { temperature: 0.1 }),
    ...(req.task === "search" ? { tools: [{ type: "web_search" }] } : {}),
  };
}

export const openAiProvider: AiProvider = {
  name: "openai",
  model,
  configured: () => Boolean(process.env.OPENAI_API_KEY),

  async run(req: AiRequest): Promise<AiResult> {
    const started = Date.now();
    const modelName = model();
    const done = (r: Omit<AiResult, "provider" | "model" | "durationMs">): AiResult => ({
      provider: "openai",
      model: modelName,
      ...r,
      durationMs: Date.now() - started,
    });

    if (!process.env.OPENAI_API_KEY) {
      return done({ ok: false, text: null, error: "Falta OPENAI_API_KEY.", usage: null });
    }

    try {
      const res = await withTimeout(
        fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          },
          body: JSON.stringify(buildOpenAiBody(req, modelName)),
        }),
        req.timeoutMs
      );

      if (!res.ok) {
        const body = await res.text();
        return done({
          ok: false,
          text: null,
          error: redactSecrets(`${TASK_LABEL[req.task]} respondió ${res.status}: ${body.slice(0, 300)}`),
          usage: null,
        });
      }

      const data = (await res.json()) as OpenAiResponse;
      const usage = readUsage(data);

      if (data.status && data.status !== "completed") {
        const reason = data.incomplete_details?.reason ?? data.error?.message ?? data.status;
        return done({
          ok: false,
          text: null,
          error: redactSecrets(`${TASK_LABEL[req.task]}: respuesta ${data.status} (${reason})`),
          usage,
        });
      }

      const text = extractOpenAiText(data);
      return text
        ? done({ ok: true, text, error: null, usage })
        : done({ ok: false, text: null, error: `${TASK_LABEL[req.task]}: respuesta vacía.`, usage });
    } catch (err) {
      return done({
        ok: false,
        text: null,
        error: redactSecrets(
          err instanceof Error ? err.message : `No se pudo contactar a ${TASK_LABEL[req.task]}.`
        ),
        usage: null,
      });
    }
  },
};
