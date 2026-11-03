# Proveedor de IA: Claude u OpenAI

La app usa IA en cuatro lugares: estimar el peso desde un link, buscar el
producto por nombre ("dar más detalle"), leer capturas y leer recibos de
almacén en PDF. Por defecto todo va a **Claude** (Anthropic), como siempre.
Con una variable de entorno se puede pasar a **OpenAI**, y si OpenAI falla
la app reintenta sola con Claude.

## Variables

| Variable | Valores | Para qué |
|---|---|---|
| `AI_PROVIDER` | `anthropic` (por defecto) o `openai` | Qué proveedor se usa primero. |
| `OPENAI_API_KEY` | la key de OpenAI | Necesaria solo si `AI_PROVIDER=openai`. |
| `OPENAI_MODEL` | opcional, por defecto `gpt-6-luna` | Modelo de OpenAI. |
| `OPENAI_REASONING_EFFORT` | opcional: `none`, `low` (por defecto), `medium`… | Cuánto "piensa" el modelo. Más es más lento y caro. |
| `ANTHROPIC_API_KEY` | la key de siempre | Sigue haciendo falta: es el respaldo si OpenAI falla. |
| `ANTHROPIC_MODEL` | opcional, por defecto `claude-haiku-4-5-20251001` | Igual que antes. |
| `AI_CACHE_DISABLED` | `true` para apagarla | Solo para previews: no lee ni guarda la caché de estimaciones (ver abajo). |

Reglas:

- Si el proveedor elegido no tiene su key, se usa el otro.
- Si OpenAI responde con error, se corta por tiempo o devuelve una respuesta
  incompleta, la app reintenta con Claude **dentro del mismo tiempo máximo
  de la ruta**. Queda un aviso en los logs de Vercel que empieza con `[ai]`,
  con el motivo y sin claves.
- Si falla Claude, no hay reintento: es el comportamiento de siempre.

## Probar en un preview de Vercel (sin tocar producción)

1. Subir la rama: `git push -u origin ai-proveedor-openai`. Vercel arma un
   preview solo; producción (`main`) no cambia.
2. En Vercel → Project → Settings → Environment Variables, agregar **solo en
   el entorno Preview** (si se puede, limitado a la rama `ai-proveedor-openai`):
   - `AI_PROVIDER` = `openai`
   - `OPENAI_API_KEY` = la key de OpenAI
   - `AI_CACHE_DISABLED` = `true`
3. Confirmar que `ANTHROPIC_API_KEY` (y `SCRAPER_API_URL` / `SCRAPER_API_KEY`
   de ZenRows) también estén habilitadas para Preview, no solo para
   Production. Sin la de Anthropic no hay respaldo.
4. Volver a desplegar el preview para que tome las variables (Deployments →
   el del preview → Redeploy).

Ojo: el preview usa **la misma base de Supabase que producción**.

- Los pedidos que se manden desde el preview llegan al panel de Jeffer (y a
  Telegram, si esas variables están en Preview).
- Los recibos que se suban en el preview pasan a ser referencia de la IA en
  producción. Para probar recibos conviene usar el script de comparación, o
  borrar después las filas de prueba desde el panel.
- La caché de estimaciones también es compartida: por eso
  `AI_CACHE_DISABLED=true` en el preview.

## Comparar los dos proveedores con casos reales

```
export ANTHROPIC_API_KEY=…   # las mismas que están en Vercel
export OPENAI_API_KEY=…
npx tsx scripts/compare-ai-providers.ts \
  --recibos ~/Downloads/recibos \
  --capturas ~/Downloads/capturas \
  --links ~/Downloads/links.txt
```

- Necesita las dos keys en el entorno de la terminal (o en un archivo que le
  pases con `npx tsx --env-file=<archivo> …`). El proyecto no tiene un
  archivo de entorno local, y el script nunca imprime las keys.
- Para probar los links con ZenRows igual que en la web, exportar también
  `SCRAPER_API_URL` y `SCRAPER_API_KEY`; sin ellas, la página se pide directo
  y las tiendas que bloquean pasan a búsqueda web.
- `links.txt`: un link por línea. Opcional: `link | nombre del producto`,
  que se usa si la página no se puede leer y hay que buscar por nombre.
- Opcionales: `--divisor 5000` (el que esté en /admin) y `--salida <carpeta>`.
- Genera una tabla (Markdown y CSV) en `./comparacion-ia/`, que está en el
  `.gitignore` porque los nombres de los PDF suelen traer el nombre del
  cliente. Columnas: caso, resultado de Claude, resultado de OpenAI, si
  coinciden, tiempo y costo estimado de cada llamada.
- El costo sale de los precios de `lib/ai/pricing.ts` (revisados el
  2026-11-03) por los tokens que informa cada API.

## Pasar a producción y volver a Claude

- **Pasar:** agregar `AI_PROVIDER=openai` y `OPENAI_API_KEY` en Production y
  redeployar. **No** poner `AI_CACHE_DISABLED` en Production.
- **Volver a Claude:** borrar `AI_PROVIDER` en Production (o ponerle
  `anthropic`) y redeployar. No hace falta tocar código ni revertir commits.
- **Si algo se rompe en serio:** en Vercel → Deployments, "Promote to
  Production" sobre el último deploy anterior a este cambio. Es inmediato.
