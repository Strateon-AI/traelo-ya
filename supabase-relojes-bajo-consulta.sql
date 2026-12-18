-- ============================================================
-- Tráelo Ya — categoría "Reloj de alta gama" con envío bajo consulta
-- Correr en Supabase (SQL Editor) DESPUÉS de que este cambio esté en
-- producción: con la versión anterior del sitio, la fila nueva se vería como
-- "tarifa fija US$ 0". Idempotente.
-- ============================================================

-- 1. Marca de "envío bajo consulta" por categoría. Las existentes quedan en
--    false, así que siguen igual que hoy.
alter table public.flat_rate_categories
  add column if not exists bajo_consulta boolean not null default false;

-- 2. La categoría nueva, al final de la lista. price_usd es obligatorio en
--    la tabla pero no se usa cuando bajo_consulta es true.
insert into public.flat_rate_categories (id, label, price_usd, sort_order, bajo_consulta)
values (
  'reloj_alta_gama',
  'Reloj de alta gama',
  0,
  (select coalesce(max(sort_order), 0) + 1 from public.flat_rate_categories),
  true
)
on conflict (id) do update
  set label = excluded.label,
      bajo_consulta = true,
      updated_at = now();
