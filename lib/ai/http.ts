/** Utilidades compartidas por los dos proveedores. */

export async function withTimeout(promise: Promise<Response>, timeoutMs: number): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Saca de un texto cualquier cosa con forma de API key antes de loguearlo.
 * Las APIs no devuelven la key en sus errores, pero el costo de asegurarse
 * es cero: se reemplazan los valores exactos de las variables y cualquier
 * cadena con formato de key (sk-…, sk-ant-…).
 */
export function redactSecrets(message: string): string {
  let out = message;
  for (const name of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) {
    const value = process.env[name];
    if (value && value.length >= 8) out = out.split(value).join("[oculto]");
  }
  return out.replace(/sk-[A-Za-z0-9_-]{8,}/g, "[oculto]");
}
