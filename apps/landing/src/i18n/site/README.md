# Catálogos de textos del sitio (landing)

Textos de las páginas de marketing (`/`, `/agentic-browser`, `/manifesto`, `/uadp`, `/use-cases/*`,
`/vs/*`, `/404`), de sus componentes (cabecera, pie, descargas) y del layout (title, descripción,
OG). Los textos de la documentación están en `../docs/<código>.ts` (otro catálogo, otras reglas de
validación en `../docs/docs.test.ts`).

12 idiomas: `en` (fuente, sin prefijo de URL), `es`, `zh` (简体中文), `hi`, `ar` (RTL), `fr`,
`pt` (Português, Brasil), `ru`, `ja`, `de`, `pl`, `it`. Lista y metadatos en `../locales.ts`.

## Archivos

| Archivo | Qué es |
|---|---|
| `en.ts` | Catálogo en inglés, **fuente de verdad** (`SiteStrings = typeof en`). No se traduce. |
| `<código>.ts` | Un archivo por idioma, tipado `SiteOverride` (todo opcional). Vacío = todo en inglés. |
| `classes.ts` | Alias de clases CSS (`@c3`) usados dentro de textos con HTML. No se toca. |
| `catalog.ts` | Mezcla idioma sobre inglés (`getSiteStrings`) e informa de claves que faltan (`missingKeys`). |
| `links.ts` | Rutas por idioma (`localizePath`) y `richText` (enlaces y alias de clases). |
| `index.ts` | `useSite(Astro)`: lo que usa cada página o componente. |

## Cómo se traduce un idioma

1. Abre `src/i18n/site/<código>.ts`. Exporta un objeto `SiteOverride`; hoy es `{}`.
2. Copia de `en.ts` **solo** las claves que traduces, con la misma estructura (mismos nombres de
   espacio, `t`, listas y objetos). Una clave que no está sigue en inglés: no hace falta rellenarlo
   todo de una vez.
3. Las listas (`[ ... ]`) se rellenan **por posición**: el elemento 2 del idioma sustituye al
   elemento 2 del inglés. Para dejar un elemento en inglés, usa `{}` (objetos) o omite el final de la
   lista; no cambies el orden.
4. Traduce el texto, no la estructura. Reglas:
   - Conserva sin traducir: nombres de marca y producto (Astral, UADP, MCP, Claude Code, Cursor,
     Tauri, PerseuSoft...), código, comandos, rutas de archivo, nombres de flags, URLs y
     cifras con formato técnico (`1.8 s`).
   - Los valores con HTML (`<a>`, `<strong>`, `<code>`, `<br />`, `<span>`, entidades como
     `&middot;`) deben conservar **las mismas etiquetas, atributos y enlaces** que el inglés. Copia
     `href="..."` y `class="@c3"` tal cual; solo traduces el texto entre etiquetas. Puedes mover una
     etiqueta si el orden de las palabras de tu idioma lo exige.
   - Los marcadores `{nombre}` (por ejemplo `{label}`, `{date}`, `{command}`) se conservan.
   - Todo texto es HTML: escribe `&amp;` si necesitas un `&` literal junto a letras, y no uses `<`
     fuera de etiquetas reales.
   - No uses las expresiones "open source", "código abierto" ni "MIT" (el repositorio es privado).
   - No cambies el significado de las advertencias (por ejemplo, que Windows no está verificado).
   - Árabe (`ar`): escribe en árabe; el sitio ya aplica `dir="rtl"`. Deja los comandos y el código en
     latín.
5. Comprueba:

   ```bash
   pnpm vitest run apps/landing                 # valida claves, etiquetas, marcadores, enlaces y alias
   SITE_I18N_STRICT=1 pnpm vitest run apps/landing/src/i18n/site   # además exige que no falte ninguna clave
   pnpm --filter @astral/landing build          # construye las 12 versiones
   ```

   El test `site.test.ts` imprime, por idioma, cuántas claves están traducidas y cuántas
   faltan.

Para los textos de la documentación (`/docs`, `/<código>/docs`), el archivo es
`src/i18n/docs/<código>.ts`, que hoy re-exporta el inglés (`export const zh: DocsDict = en`):
sustituye ese valor por el objeto traducido, con las mismas claves que `src/i18n/docs/en.ts`.

## Añadir un texto o una página

- Texto nuevo: añade la clave a `en.ts` (en el espacio de la página o componente) y úsala con
  `tx.t.<clave>` (texto plano) o `<Fragment set:html={rich(tx.t.<clave>)} />` (con HTML). No dejes
  inglés escrito en el marcado.
- Enlace interno: `href={lnk("/uadp")}`; dentro de un texto del catálogo, `href="/uadp"` en inglés
  (se localiza al renderizar).
- Página nueva: vista en `src/views/<Nombre>.astro`, ruta fina en `src/pages/` y en
  `src/pages/[lang]/` (con `getStaticPaths = langStaticPaths`), y una entrada en `../routes.ts`
  (`SITE_PAGES`). `../routes.test.ts` comprueba que existe en los 12 idiomas.

## Título y descripción (SEO)

`src/seo.test.ts` recorre `dist/` y exige, por página y por idioma: título de 60 caracteres como
máximo y descripción de 70 a 160 (en `zh` y `ja`: 40 y 40 a 100), únicos dentro del idioma y distintos
del inglés (salvo el título de `/uadp`, que es el nombre del protocolo). Al traducir, ajusta la
longitud en el propio idioma; no copies el inglés. Política de URLs: sin barra final, salvo la raíz de
cada idioma (`/`, `/es/`); el canonical, el hreflang y el sitemap dicen lo mismo.
