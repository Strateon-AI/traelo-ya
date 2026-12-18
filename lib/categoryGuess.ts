/**
 * Adivina la categoría de tarifa fija a partir del nombre del producto, para
 * que un "iPad" no termine cotizado por kilo porque el cliente no tocó el
 * selector (pedido de Jeffer, dic 2026).
 *
 * - Devuelve el id de categoría solo cuando el nombre es inequívoco.
 * - Los celulares pueden ser nuevos o usados: no se adivina, se devuelve
 *   "celular" y el cotizador le pide al cliente que elija.
 * - Los accesorios (fundas, cargadores, etc.) nunca se clasifican: una funda
 *   para iPad se sigue cotizando por peso.
 *
 * Sin alias "@/": los tests lo importan directo con node --test.
 */

export type CategoryGuess =
  | { kind: "fija"; categoryId: string }
  | { kind: "celular" }
  | null;

const ACCESORIOS = [
  "funda", "case", "cover", "carcasa", "estuche", "protector", "mica", "vidrio", "glass",
  "templado", "skin", "sticker", "cargador", "charger", "cable", "adaptador", "adapter",
  "teclado", "keyboard", "lapiz", "pencil", "stylus", "soporte", "stand", "holder", "mount",
  "base", "dock", "correa", "malla", "band", "strap", "bolso", "bolsa", "bag", "sleeve",
  "mochila", "repuesto", "bateria externa", "power bank", "powerbank", "almohadillas",
  "ear tips", "tips",
];

/** minúsculas, sin acentos, sin signos: "Audífonos Sony" → "audifonos sony". */
function normalizar(nombre: string): string {
  return ` ${nombre
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

function tiene(texto: string, palabras: string[]): boolean {
  return palabras.some((p) => texto.includes(` ${p} `));
}

const REGLAS: { categoryId: string | "celular"; patrones: RegExp[] }[] = [
  {
    categoryId: "smartwatch",
    patrones: [/ apple watch /, / smartwatch /, / smart watch /, / galaxy watch /, / reloj inteligente /, / pixel watch /],
  },
  {
    categoryId: "tablet",
    patrones: [/ ipad /, / ipad (pro|air|mini) /, / tablet /, / tableta /, / galaxy tab /, / tab s\d+ /, / tab a\d* /, / fire hd /],
  },
  {
    categoryId: "laptop",
    patrones: [/ macbook /, / laptop /, / notebook /, / chromebook /, / thinkpad /, / portatil /, / computadora portatil /],
  },
  {
    categoryId: "audifonos",
    patrones: [/ airpods /, / audifonos /, / auriculares /, / headphones? /, / earbuds? /, / galaxy buds /, / buds\d* /],
  },
  {
    categoryId: "celular",
    patrones: [/ iphone /, / celular /, / smartphone /, / galaxy [saz] ?\d+/, / pixel \d+/, / redmi /, / xiaomi /, / moto [ge]\d*/, / motorola /],
  },
];

export function guessCategory(nombre: string): CategoryGuess {
  const texto = normalizar(nombre);
  if (texto.trim().length === 0) return null;
  if (tiene(texto, ACCESORIOS)) return null;
  for (const regla of REGLAS) {
    if (regla.patrones.some((re) => re.test(texto))) {
      return regla.categoryId === "celular"
        ? { kind: "celular" }
        : { kind: "fija", categoryId: regla.categoryId };
    }
  }
  return null;
}
