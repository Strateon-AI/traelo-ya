/**
 * Compara Claude (Anthropic) y OpenAI sobre los mismos casos reales:
 * recibos de almacén en PDF, capturas de pantalla y links de producto.
 *
 * Corre en tu compu, no en Vercel. Usa los mismos prompts y los mismos
 * parsers que la app (lib/weightEstimate.ts), así que lo que se compara es
 * exactamente lo que vería un cliente. Cada caso va a los dos proveedores,
 * sin fallback, uno detrás del otro.
 *
 * Uso (las keys se toman del entorno de la terminal; el script nunca las
 * imprime). Ver docs/ia-proveedores.md.
 *
 *   npx tsx scripts/compare-ai-providers.ts \
 *     --recibos ~/Downloads/recibos \
 *     --capturas ~/Downloads/capturas \
 *     --links ~/Downloads/links.txt
 *
 * Cualquiera de las tres carpetas/archivos es opcional. El archivo de links
 * lleva un link por línea; opcionalmente, después de " | ", el nombre del
 * producto (se usa si la página no se puede leer y hay que buscar por nombre).
 *
 * Opciones: --divisor 5000 (divisor volumétrico; en la web sale de /admin),
 *           --salida ./comparacion-ia (carpeta del reporte).
 */

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { getProvider } from "@/lib/ai/provider";
import { estimateCostUsd } from "@/lib/ai/pricing";
import type { AiRequest, AiResult, ProviderName } from "@/lib/ai/types";
import { fetchProductPage } from "@/lib/productPage";
import { resolveProductUrl } from "@/lib/productUrl";
import {
  DEFAULT_VOLUMETRIC_DIVISOR,
  buildReceiptExtractionPrompt,
  buildScreenshotPrompt,
  buildWeightPrompt,
  buildWeightSearchPrompt,
  parseReceiptExtraction,
  parseScreenshotEstimate,
  parseWeightEstimate,
} from "@/lib/weightEstimate";

// Mismos timeouts que usan las rutas de la app.
const TIMEOUT = { text: 45_000, search: 28_000, image: 25_000, pdf: 50_000 } as const;
const IMAGE_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

interface Side {
  summary: string;
  ok: boolean;
  ms: number;
  costUsd: number | null;
  model: string;
  /** Valor normalizado para decidir si los dos coinciden. */
  value: unknown;
}

interface Row {
  kind: "recibo" | "captura" | "link";
  caso: string;
  claude: Side;
  openai: Side;
  coinciden: string;
}

// ---------- argumentos ----------

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function expand(p: string): string {
  return resolve(p.startsWith("~") ? join(homedir(), p.slice(1)) : p);
}

function filesIn(dir: string | undefined, exts: string[]): string[] {
  if (!dir) return [];
  const full = expand(dir);
  return readdirSync(full)
    .filter((f) => exts.includes(extname(f).toLowerCase()))
    .map((f) => join(full, f))
    .filter((f) => statSync(f).isFile())
    .sort();
}

// ---------- llamada a un proveedor ----------

async function call(name: ProviderName, req: AiRequest): Promise<AiResult> {
  return getProvider(name).run(req);
}

function side(result: AiResult, summary: string, value: unknown, parsedOk: boolean): Side {
  return {
    summary: result.ok ? summary : `ERROR: ${(result.error ?? "").slice(0, 120)}`,
    ok: result.ok && parsedOk,
    ms: result.durationMs,
    costUsd: estimateCostUsd(result.provider, result.model, result.usage),
    model: result.model,
    value,
  };
}

// ---------- recibos ----------

type Item = { numero: string | null; peso: number; dims: number[] | null; desc: string };

function receiptSide(result: AiResult): Side {
  const items: Item[] = result.ok
    ? parseReceiptExtraction(result.text ?? "").map((i) => ({
        numero: i.numeroRecibo,
        peso: i.pesoKg,
        dims: i.dimensionesCm
          ? [i.dimensionesCm.largo, i.dimensionesCm.ancho, i.dimensionesCm.alto].sort((a, b) => b - a)
          : null,
        desc: i.descripcion,
      }))
    : [];
  const summary =
    items.length === 0
      ? "sin ítems"
      : items
          .map(
            (i) =>
              `${i.desc} ${i.peso} kg${i.dims ? ` ${i.dims.map((d) => d.toFixed(1)).join("×")} cm` : ""}`
          )
          .join(" / ");
  return side(result, summary, items, items.length > 0);
}

function compareReceipts(a: Item[], b: Item[]): string {
  if (a.length === 0 || b.length === 0) return "no (uno sin ítems)";
  if (a.length !== b.length) return `no (${a.length} vs ${b.length} bultos)`;
  const sa = [...a].sort((x, y) => x.peso - y.peso);
  const sb = [...b].sort((x, y) => x.peso - y.peso);
  for (let i = 0; i < sa.length; i++) {
    if ((sa[i].numero ?? "") !== (sb[i].numero ?? "")) return "no (número de recibo)";
    if (Math.abs(sa[i].peso - sb[i].peso) > 0.02) return "no (peso)";
    const da = sa[i].dims;
    const db = sb[i].dims;
    if (Boolean(da) !== Boolean(db)) return "no (medidas en uno solo)";
    if (da && db && da.some((d, k) => Math.abs(d - db[k]) > 1.5)) return "no (medidas)";
  }
  return "sí";
}

// ---------- capturas ----------

type Shot = { precio: number | null; min: number; max: number; producto: string | null } | null;

function shotSide(result: AiResult): Side {
  const est = result.ok ? parseScreenshotEstimate(result.text ?? "") : null;
  const value: Shot =
    est && est.pesoCobrableKg
      ? { precio: est.precioUsd, min: est.pesoCobrableKg.min, max: est.pesoCobrableKg.max, producto: est.producto }
      : null;
  const summary = value
    ? `${value.producto ?? "?"} · ${value.precio !== null ? `US$ ${value.precio}` : "sin precio"} · ${value.min}–${value.max} kg`
    : "no se pudo leer";
  return side(result, summary, value, value !== null);
}

function compareShots(a: Shot, b: Shot): string {
  if (!a || !b) return "no (uno no leyó)";
  const samePrice =
    a.precio === null || b.precio === null ? a.precio === b.precio : Math.abs(a.precio - b.precio) <= 0.01;
  const overlap = a.min <= b.max && b.min <= a.max;
  if (!samePrice) return "no (precio)";
  if (!overlap) return "no (peso)";
  return "sí";
}

// ---------- links ----------

type Est = { max: number; fuente: string } | null;

function linkSide(result: AiResult, divisor: number): Side {
  const est = result.ok ? parseWeightEstimate(result.text ?? "", divisor) : null;
  const value: Est = est?.pesoCobrableKg ? { max: est.pesoCobrableKg.max, fuente: est.fuente } : null;
  const summary = est?.pesoCobrableKg
    ? `${est.producto ?? "?"} · ${est.pesoCobrableKg.min}–${est.pesoCobrableKg.max} kg (${est.fuente})`
    : "sin estimación";
  return side(result, summary, value, value !== null);
}

function compareLinks(a: Est, b: Est): string {
  if (!a || !b) return "no (uno sin estimación)";
  const diff = Math.abs(a.max - b.max) / Math.max(a.max, b.max);
  return diff <= 0.15 ? "sí" : `no (${Math.round(diff * 100)}% de diferencia)`;
}

// ---------- reporte ----------

function fmtCost(c: number | null): string {
  return c === null ? "?" : `US$ ${c.toFixed(5)}`;
}

function esc(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function csvCell(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

function writeReport(rows: Row[], outDir: string) {
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

  const header =
    "| Tipo | Caso | Resultado Claude | Resultado OpenAI | ¿Coinciden? | Tiempo Claude | Tiempo OpenAI | Costo Claude | Costo OpenAI |\n" +
    "|---|---|---|---|---|---|---|---|---|\n";
  const body = rows
    .map(
      (r) =>
        `| ${r.kind} | ${esc(r.caso)} | ${esc(r.claude.summary)} | ${esc(r.openai.summary)} | ${r.coinciden} | ${(r.claude.ms / 1000).toFixed(1)} s | ${(r.openai.ms / 1000).toFixed(1)} s | ${fmtCost(r.claude.costUsd)} | ${fmtCost(r.openai.costUsd)} |`
    )
    .join("\n");

  const n = rows.length || 1;
  const sum = (xs: (number | null)[]) => xs.reduce<number>((acc, x) => acc + (x ?? 0), 0);
  const coinciden = rows.filter((r) => r.coinciden === "sí").length;
  const fallasClaude = rows.filter((r) => !r.claude.ok).length;
  const fallasOpenAi = rows.filter((r) => !r.openai.ok).length;
  const modelos = rows[0] ? `Claude: \`${rows[0].claude.model}\` · OpenAI: \`${rows[0].openai.model}\`` : "";

  const resumen = [
    `**Casos:** ${rows.length} · **coinciden:** ${coinciden} (${Math.round((coinciden / n) * 100)}%)`,
    `**Fallas:** Claude ${fallasClaude} · OpenAI ${fallasOpenAi}`,
    `**Tiempo promedio:** Claude ${(sum(rows.map((r) => r.claude.ms)) / n / 1000).toFixed(1)} s · OpenAI ${(sum(rows.map((r) => r.openai.ms)) / n / 1000).toFixed(1)} s`,
    `**Costo total estimado:** Claude US$ ${sum(rows.map((r) => r.claude.costUsd)).toFixed(4)} · OpenAI US$ ${sum(rows.map((r) => r.openai.costUsd)).toFixed(4)}`,
    modelos,
  ].join("  \n");

  const md =
    `# Comparación Claude vs OpenAI — ${new Date().toLocaleString("es-BO")}\n\n${resumen}\n\n${header}${body}\n\n` +
    "Criterio de \"coinciden\": recibos = mismos bultos, número de recibo, peso (±0,02 kg) y medidas (±1,5 cm); " +
    "capturas = mismo precio (±US$0,01) y rangos de peso que se superponen; links = peso cobrable máximo a menos de 15%.\n" +
    "Costo: precios de lista de lib/ai/pricing.ts × tokens que reportó cada API, más US$0,01 por búsqueda web.\n";

  const csv = [
    ["tipo", "caso", "claude", "openai", "coinciden", "ms_claude", "ms_openai", "usd_claude", "usd_openai"].join(","),
    ...rows.map((r) =>
      [
        r.kind,
        csvCell(r.caso),
        csvCell(r.claude.summary),
        csvCell(r.openai.summary),
        csvCell(r.coinciden),
        r.claude.ms,
        r.openai.ms,
        r.claude.costUsd ?? "",
        r.openai.costUsd ?? "",
      ].join(",")
    ),
  ].join("\n");

  const mdPath = join(outDir, `comparacion-${stamp}.md`);
  const csvPath = join(outDir, `comparacion-${stamp}.csv`);
  writeFileSync(mdPath, md);
  writeFileSync(csvPath, csv);
  console.log(`\n${md}\nReporte guardado en:\n  ${mdPath}\n  ${csvPath}`);
}

// ---------- main ----------

async function main() {
  const anthropic = getProvider("anthropic");
  const openai = getProvider("openai");
  console.log(
    `Claude: ${anthropic.configured() ? "configurado" : "FALTA ANTHROPIC_API_KEY"} (${anthropic.model()})\n` +
      `OpenAI: ${openai.configured() ? "configurado" : "FALTA OPENAI_API_KEY"} (${openai.model()})`
  );
  if (!anthropic.configured() || !openai.configured()) {
    console.error("\nHacen falta las dos keys en el entorno para comparar. El script no las lee de ningún otro lado.");
    process.exit(1);
  }

  const divisor = Number(arg("divisor")) || DEFAULT_VOLUMETRIC_DIVISOR;
  const outDir = expand(arg("salida") ?? "./comparacion-ia");
  const recibos = filesIn(arg("recibos"), [".pdf"]);
  const capturas = filesIn(arg("capturas"), Object.keys(IMAGE_TYPES));
  const linksFile = arg("links");
  const links = linksFile
    ? readFileSync(expand(linksFile), "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    : [];

  if (recibos.length + capturas.length + links.length === 0) {
    console.error("No hay casos. Pasá --recibos <carpeta>, --capturas <carpeta> y/o --links <archivo>.");
    process.exit(1);
  }
  console.log(`\n${recibos.length} recibos, ${capturas.length} capturas, ${links.length} links. Divisor: ${divisor}.\n`);

  const rows: Row[] = [];
  const both = async (req: AiRequest) => ({
    claude: await call("anthropic", req),
    openai: await call("openai", req),
  });

  for (const file of recibos) {
    process.stdout.write(`recibo  ${basename(file)} … `);
    const req: AiRequest = {
      task: "pdf",
      system: buildReceiptExtractionPrompt(),
      user: "Leé este recibo de almacén y extraé los datos.",
      fileBase64: readFileSync(file).toString("base64"),
      mediaType: "application/pdf",
      fileName: "recibo.pdf",
      timeoutMs: TIMEOUT.pdf,
    };
    const r = await both(req);
    const claude = receiptSide(r.claude);
    const oa = receiptSide(r.openai);
    const coinciden = compareReceipts(claude.value as Item[], oa.value as Item[]);
    rows.push({ kind: "recibo", caso: basename(file), claude, openai: oa, coinciden });
    console.log(coinciden);
  }

  for (const file of capturas) {
    process.stdout.write(`captura ${basename(file)} … `);
    const data = readFileSync(file).toString("base64");
    if (data.length > 4_000_000) {
      console.log("(más de 4 MB: en la web el navegador la achica antes de mandarla) … ");
    }
    const req: AiRequest = {
      task: "image",
      system: buildScreenshotPrompt(divisor),
      user: "Analizá esta captura de pantalla de una página de producto.",
      fileBase64: data,
      mediaType: IMAGE_TYPES[extname(file).toLowerCase()],
      timeoutMs: TIMEOUT.image,
    };
    const r = await both(req);
    const claude = shotSide(r.claude);
    const oa = shotSide(r.openai);
    const coinciden = compareShots(claude.value as Shot, oa.value as Shot);
    rows.push({ kind: "captura", caso: basename(file), claude, openai: oa, coinciden });
    console.log(coinciden);
  }

  for (const line of links) {
    const [rawUrl, nombre] = line.split(" | ").map((s) => s.trim());
    process.stdout.write(`link    ${rawUrl.slice(0, 60)} … `);
    const url = (await resolveProductUrl(rawUrl)) ?? rawUrl;
    // La página se lee una sola vez y la misma copia va a los dos
    // proveedores, para que la comparación sea justa.
    const page = await fetchProductPage(url);
    const req: AiRequest =
      page.ok && page.text
        ? {
            task: "text",
            system: buildWeightPrompt(divisor),
            user: `LINK: ${url}\n\nCONTENIDO DE LA PÁGINA:\n${page.text}`,
            timeoutMs: TIMEOUT.text,
          }
        : {
            task: "search",
            system: buildWeightSearchPrompt(divisor),
            user: `PRODUCTO: ${nombre || url}\nTIENDA (no se pudo leer la página): ${url}`,
            timeoutMs: TIMEOUT.search,
          };
    const r = await both(req);
    const claude = linkSide(r.claude, divisor);
    const oa = linkSide(r.openai, divisor);
    const coinciden = compareLinks(claude.value as Est, oa.value as Est);
    const modo = req.task === "search" ? " (búsqueda web)" : "";
    rows.push({ kind: "link", caso: `${rawUrl}${modo}`, claude, openai: oa, coinciden });
    console.log(coinciden);
  }

  writeReport(rows, outDir);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
