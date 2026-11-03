import type { AiProvider, AiRequest, AiResult, AiUsage } from "./types";
import { withTimeout } from "./http";

/**
 * Claude (Anthropic Messages API), tal como funcionaba antes de la capa de
 * proveedor: mismos modelos, mismos max_tokens, misma temperatura, mismos
 * mensajes de error y la misma forma de elegir el bloque de texto. Lo único
 * nuevo es que además devuelve el uso de tokens, para comparar costos.
 */

const DEFAULT_MODEL = "claude-haiku-4-5-20251001";

/** max_tokens por tarea — los mismos valores que tenía lib/llm.ts. */
const MAX_TOKENS: Record<AiRequest["task"], number> = {
  text: 1024,
  search: 1536,
  image: 1024,
  pdf: 2048,
};

/** Prefijo de los mensajes de error, igual que antes. */
const ERROR_LABEL: Record<AiRequest["task"], string> = {
  text: "Anthropic",
  search: "Anthropic (búsqueda)",
  image: "Anthropic (imagen)",
  pdf: "Anthropic (documento)",
};

const EMPTY_LABEL: Record<AiRequest["task"], string> = {
  text: "Respuesta vacía del modelo.",
  search: "Respuesta vacía del modelo (búsqueda).",
  image: "Respuesta vacía del modelo (imagen).",
  pdf: "Respuesta vacía del modelo (documento).",
};

const CATCH_LABEL: Record<AiRequest["task"], string> = {
  text: "No se pudo contactar al modelo.",
  search: "No se pudo contactar al modelo (búsqueda).",
  image: "No se pudo contactar al modelo (imagen).",
  pdf: "No se pudo contactar al modelo (documento).",
};

function model(): string {
  return process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
}

function buildContent(req: AiRequest): unknown {
  switch (req.task) {
    case "image":
      return [
        {
          type: "image",
          source: { type: "base64", media_type: req.mediaType, data: req.fileBase64 },
        },
        { type: "text", text: req.user },
      ];
    case "pdf":
      return [
        {
          type: "document",
          source: { type: "base64", media_type: req.mediaType, data: req.fileBase64 },
        },
        { type: "text", text: req.user },
      ];
    default:
      return req.user;
  }
}

interface AnthropicResponse {
  content?: Array<{ type: string; text?: string }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    server_tool_use?: { web_search_requests?: number };
  };
}

function readUsage(data: AnthropicResponse): AiUsage | null {
  if (!data.usage) return null;
  return {
    inputTokens: data.usage.input_tokens ?? 0,
    outputTokens: data.usage.output_tokens ?? 0,
    webSearches: data.usage.server_tool_use?.web_search_requests ?? 0,
  };
}

function pickText(task: AiRequest["task"], data: AnthropicResponse): string | null {
  const blocks = (data.content ?? []).filter(
    (block) => block.type === "text" && typeof block.text === "string"
  );
  if (blocks.length === 0) return null;
  // Con búsqueda la respuesta trae varios bloques (búsquedas, resultados y
  // el texto final): el JSON que nos interesa es el ÚLTIMO bloque de texto.
  // En el resto, el primero — igual que antes.
  const block = task === "search" ? blocks[blocks.length - 1] : blocks[0];
  return block.text ?? null;
}

export const anthropicProvider: AiProvider = {
  name: "anthropic",
  model,
  configured: () => Boolean(process.env.ANTHROPIC_API_KEY),

  async run(req: AiRequest): Promise<AiResult> {
    const started = Date.now();
    const base = { provider: "anthropic" as const, model: model() };
    const done = (r: Omit<AiResult, "provider" | "model" | "durationMs">): AiResult => ({
      ...base,
      ...r,
      durationMs: Date.now() - started,
    });

    if (!process.env.ANTHROPIC_API_KEY) {
      return done({ ok: false, text: null, error: "Falta ANTHROPIC_API_KEY.", usage: null });
    }

    try {
      const res = await withTimeout(
        fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": process.env.ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: model(),
            max_tokens: MAX_TOKENS[req.task],
            temperature: 0.1,
            system: req.system,
            messages: [{ role: "user", content: buildContent(req) }],
            ...(req.task === "search"
              ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }] }
              : {}),
          }),
        }),
        req.timeoutMs
      );

      if (!res.ok) {
        // En "text" el error de siempre no incluía el cuerpo; en el resto sí.
        if (req.task === "text") {
          return done({ ok: false, text: null, error: `Anthropic respondió ${res.status}`, usage: null });
        }
        const body = await res.text();
        return done({
          ok: false,
          text: null,
          error: `${ERROR_LABEL[req.task]} respondió ${res.status}: ${body.slice(0, 300)}`,
          usage: null,
        });
      }

      const data = (await res.json()) as AnthropicResponse;
      const text = pickText(req.task, data);
      return text
        ? done({ ok: true, text, error: null, usage: readUsage(data) })
        : done({ ok: false, text: null, error: EMPTY_LABEL[req.task], usage: readUsage(data) });
    } catch (err) {
      const error =
        req.task === "text"
          ? CATCH_LABEL.text
          : err instanceof Error
            ? err.message
            : CATCH_LABEL[req.task];
      return done({ ok: false, text: null, error, usage: null });
    }
  },
};
