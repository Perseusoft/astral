# Landing: diseño sin aspecto "vibecodeado", ancho completo y SEO

Guía de `apps/landing` (astrallab.dev), pensada también para aplicarla a otras webs de PerseuSoft. Tiene tres partes:

1. Los rasgos que delatan una página generada por IA sin dirección de diseño, lo que ya quitamos (PR #198 y #199) y las reglas para que no vuelvan (secciones 1 a 3).
2. El sistema de ancho completo, al estilo de apple.com, que aprovecha pantallas grandes (sección 4, PR #206).
3. La lista de comprobación de metadatos y SEO (sección 5, PR #206 y #207).

La idea de fondo: si a un modelo le pides "una landing" sin más contexto, te da la landing media de internet. Cada elemento tiene que estar ahí por una razón concreta de Astral, no porque "las landings llevan eso".

## 1. Rasgos que delatan una página vibecodeada

### Decoración que no significa nada

| Rasgo | Por qué delata | Qué hacer en su lugar |
|---|---|---|
| Números de paso decorativos (`01 02 03`, números romanos) | Es el relleno por defecto para dar "estructura" a una lista que no la necesita. | Títulos claros. Numera solo si el orden importa de verdad (instrucciones de instalación). |
| Etiquetas en forma de píldora encima de cada título ("SERVIDOR MCP · MACOS Y LINUX") | Se repiten en cada sección y no aportan información que el título no diga. | Nada, o una línea de texto normal si el dato importa. |
| Títulos con degradado de color | Es el efecto "impacto" más barato. Si todo tiene degradado, nada destaca. | Texto sólido. Como mucho un elemento con degradado por página, o ninguno. |
| Manchas de color difuminadas detrás de las secciones (`blur-[120px]`) | Es el fondo por defecto de las plantillas de IA. Además son lo más caro de pintar en un móvil. | Fondo liso. Si hay movimiento, que cuente algo (la constelación de Astral). |
| Brillo que sigue al ratón, *glassmorphism* (`backdrop-blur`) | Efectos de moda de 2021–2022 que la IA aplica a todo. | Superficies opacas y bordes finos. |
| Puntos verdes que laten, chips "live" | Simulan actividad que no existe. | Quitarlos. Un indicador solo si refleja un estado real. |
| ✓ y ✗ repetidos en cada fila de tablas y listas | Ruido visual. La tabla ya dice qué tiene cada lado. | Texto. Un icono solo cuando sustituye a una palabra. |
| Falsos botones rojo/amarillo/verde de macOS en los bloques de código | Adorno copiado de miles de plantillas. | La barra del bloque con el nombre del archivo, sin más. |
| Emojis como iconos (🚀 ✨ ⚡) | Es el icono más barato para un modelo y se ve distinto en cada sistema. | SVG propios o una librería (Lucide, Phosphor), y solo si el icono aporta. |
| "Built with X · Y · Z" en el pie | Firma típica de proyecto generado. | Quitarlo. |

### Estructura de plantilla

| Rasgo | Qué hacer en su lugar |
|---|---|
| Cada sección con la misma fórmula: etiqueta + título con degradado + subtítulo, todo centrado | Variar el ritmo. Títulos alineados al inicio del texto (a la izquierda, o a la derecha en árabe), y centrar solo el hero o un cierre. |
| Rejillas de 3 o 6 tarjetas idénticas: icono en cuadrado de color + título + dos líneas | Columnas con una línea arriba y sin caja, o un mosaico asimétrico (una pieza grande y varias pequeñas) con contenido real. |
| Barras de color encima de cada tarjeta | Nada. La jerarquía la dan el tamaño y el peso del texto. |
| Botones con degradado y sombra de color | Botón sólido con el color de acento. |
| Tarjetas que se elevan o crecen al pasar el ratón sin ser clicables | Movimiento en hover solo en lo que se puede pulsar. |
| Todo con el mismo espaciado | Más aire entre secciones que dentro de ellas. |
| Todo metido en una columna estrecha en el centro | Ancho completo con márgenes fluidos (ver sección 3). |
| Acordeones que esconden lo mejor (el código, la salida real) | Lo que demuestra el producto se ve sin hacer clic. Los acordeones, para la FAQ. |

### Contenido

- **Copy genérico:** "Seamless", "Unlock", "Supercharge", "Revolutionize", "Next-generation". Mejor decir qué hace exactamente: "tu agente abre la pestaña, tú ves cada clic".
- **Datos sin fuente:** cada cifra lleva cómo y cuándo se midió (la web ya lo hace en el runner de CI).
- **Nombres de relleno** ("John Doe", "Acme") y testimonios inventados: nunca.
- **Imágenes generadas** con texto deformado: mejor capturas reales del producto, en inglés.
- **Botones que no llevan a ningún sitio** (`href="#"`): todo enlace funciona.
- **Una sola tipografía genérica** (Inter, Roboto) para todo. Astral usa Space Grotesk para texto y JetBrains Mono para código.

## 2. Lo que ya quitamos de astrallab.dev

- **PR #198:** paleta en variables, modo claro y oscuro, constelación de fondo, hero animado de una sola pasada.
- **PR #199:**
  - **Fuera:** números de paso, píldoras, títulos con degradado, manchas difuminadas, brillo del ratón, vidrio del menú, iconos en cuadrados, barras de color, puntos que laten, ✓ repetidas, falsos botones de ventana, botones con degradado, elevación en hover y la línea "Built with".
  - **Cambios:** tarjetas convertidas en columnas con línea superior, y títulos alineados al inicio.

## 3. Reglas para lo que se añada a partir de ahora

1. **Antes de añadir un adorno, pregunta qué dice.** Si la respuesta es "queda bonito", no va.
2. **Colores solo desde los tokens** de `apps/landing/src/styles/global.css` (`text-fg`, `text-fg-muted`, `text-accent-ink`, `border-ink/[…]`…). Nada de hex sueltos ni grises de Tailwind. Cada token tiene valor claro y oscuro, y `theme-contrast.test.ts` comprueba el contraste.
3. **El ámbar `#FFB84D` es relleno, no texto, en modo claro.** Sobre blanco no se lee (1.7:1). Para texto y enlaces se usa `--accent-ink`.
4. **Movimiento con significado y barato:** solo `transform` y `opacity`, pausado fuera de pantalla y nada con `prefers-reduced-motion`. Nunca animar filtros de desenfoque.
5. **Ancho completo:** las bandas de sección van de borde a borde, el contenido usa la rejilla común con márgenes fluidos, y los párrafos se limitan a unos 70 caracteres de ancho para que se puedan leer.
6. **Propiedades lógicas siempre** (`ms-`, `ps-`, `inset-inline`, `text-start`), para que el árabe salga en espejo sin reglas aparte.
7. **Textos en los 12 idiomas:** nada de texto suelto en el marcado. Las cadenas van en `src/i18n/site/<idioma>.ts` y las pruebas estrictas comprueban que no falte ninguna.
8. **Capturas reales del producto** en vez de ilustraciones genéricas, grabadas en inglés.
9. **Revisa la página como un visitante:** a 390, 1280 y 1920 px, en claro y en oscuro, y en árabe.

## 4. Ancho completo y responsive (al estilo de apple.com)

**Objetivo:** que la página use toda la pantalla, desde un móvil de 360 px hasta un monitor de 2560 px, sin quedarse en una columna estrecha en el centro. Solo el menú queda fijo arriba.

### La idea

- **Bandas a sangre:** el fondo, los bordes y los efectos de cada sección (`<section>`) van de borde a borde de la pantalla.
- **Una sola rejilla de contenido** dentro de cada banda, compartida por el menú, todas las secciones y el pie, para que los bordes izquierdos de todo coincidan.
- **Márgenes que crecen con la pantalla:** 16 px en un móvil y hasta 96 px en un monitor grande.
- **Tamaños fluidos con `clamp()`:** los títulos y el texto crecen sin saltos entre puntos de corte.
- **Los párrafos no se estiran:** aunque el contenedor mida 1920 px, cada párrafo se queda en unos 68–75 caracteres por línea para poder leerse.
- **Más columnas cuanto más ancha es la pantalla**, en vez de columnas más anchas.

### Las piezas (copiables a otra web)

```css
:root {
  --page-max: 1920px;                        /* ancho máximo del contenido, márgenes incluidos */
  --gutter: clamp(16px, 5vw, 96px);          /* margen lateral fluido */
  --edge: max(var(--gutter), calc((100% - var(--page-max)) / 2 + var(--gutter)));
                                             /* padding de una banda a sangre que alinea con la rejilla */
  --nav-h: 4.5rem;                           /* alto del menú fijo */
  --fs-display: clamp(2.75rem, 1.5rem + 3vw, 6.25rem);  /* titular del hero */
  --fs-h1: clamp(2.25rem, 1.25rem + 2.8vw, 5rem);
  --fs-h2: clamp(1.75rem, 1.15rem + 1.6vw, 3.5rem);
  --fs-lead: clamp(1.0625rem, 0.95rem + 0.4vw, 1.5rem); /* párrafo de entrada */
  --measure: 68ch;                           /* ancho de lectura */
}

/* El texto y los espacios en rem crecen un poco en pantallas enormes. */
html { font-size: clamp(16px, 0.5vw + 6.4px, 22px); scroll-padding-top: calc(var(--nav-h) + 1.5rem); }
[id] { scroll-margin-top: calc(var(--nav-h) + 1.5rem); }   /* los anclajes no quedan bajo el menú */

.page-wrap   { width: 100%; max-width: var(--page-max); margin-inline: auto; padding-inline: var(--gutter); }
.page-narrow { width: 100%; max-width: calc(46rem + 2 * var(--gutter)); margin-inline: auto; padding-inline: var(--gutter); }
:where(.page-wrap, .page-narrow) p { max-width: 75ch; }
.lead { font-size: var(--fs-lead); line-height: 1.65; max-width: var(--measure); }
.t-display { font-size: var(--fs-display); line-height: 1.04; letter-spacing: -0.035em; }
.t-h1 { font-size: var(--fs-h1); line-height: 1.08; letter-spacing: -0.03em; }
.t-h2 { font-size: var(--fs-h2); line-height: 1.15; letter-spacing: -0.025em; }

/* Rejilla que añade columnas sola según el ancho. */
.auto-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: clamp(24px, 3vw, 64px); }
```

### Cómo se usa

```html
<nav class="fixed top-0 w-full"><div class="page-wrap">…</div></nav>

<section class="border-b">                <!-- banda a sangre: fondo y borde de lado a lado -->
  <div class="page-wrap">                 <!-- contenido alineado con el menú -->
    <h2 class="t-h2">…</h2>
    <p class="lead">…</p>
    <div class="auto-grid">…</div>
  </div>
</section>
```

- **Sustituye los `max-w-4xl`, `max-w-5xl` y `max-w-6xl`** de cada sección por `.page-wrap`. Quedan solo en piezas que deben ser estrechas (un formulario, un aviso).
- **El hero va a dos columnas**, texto y producto, con `grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr)`. Su maqueta se dimensiona en `em` con un `font-size: clamp(…)`, así crece entera en pantallas grandes.
- **Una banda que no usa `.page-wrap`**, como una tira de logos, lleva `padding-inline: var(--edge)` para alinearse igual.
- **Imágenes y vídeos:** `max-width: 100%`, y `min-width: 0` en los hijos de grid y flex, para que nada empuje el ancho.
- **Solo propiedades lógicas** (`margin-inline`, `padding-inline`, `inset-inline`), así el árabe sale en espejo sin reglas aparte.

### Cómo se comprueba

- **Anchos a probar:** 360, 390, 768, 1024, 1280, 1440, 1920 y 2560 px.
- **En cada ancho:** `document.documentElement.scrollWidth <= innerWidth`, es decir, sin scroll horizontal. En astrallab.dev lo comprueba un script de Playwright.
- **Mira las capturas:**
  - que no haya líneas de texto kilométricas ni una isla pequeña en el centro de un monitor grande;
  - que el menú no tape los títulos al seguir un enlace con `#`;
  - con un idioma largo (alemán, ruso) y uno de derecha a izquierda (árabe).

## 5. Metadatos y SEO: lista de comprobación

Cada punto es lo que revisamos y corregimos en astrallab.dev. `apps/landing/src/seo.test.ts` comprueba casi todos en las 228 páginas generadas cada vez que se construye la web.

### Por página
- [ ] **`<title>` único**, de unos 60 caracteres como máximo (40 en chino y japonés), traducido en cada idioma.
- [ ] **`<meta name="description">` única**, de unos 120–160 caracteres (40–100 en chino y japonés), traducida. Describe lo que hay en la página, sin prometer funciones que no existen.
- [ ] **Un solo `<h1>`** y títulos en orden (h2, h3…). En `<html>`, el `lang` y el `dir` correctos.
- [ ] **Imágenes** con `alt`, `width` y `height`. Las decorativas con `alt=""`.
- [ ] **`<meta name="robots">`:** `index, follow, max-image-preview:large` en las páginas públicas y `noindex` en la 404, que además no declara canonical ni `og:url`.
- [ ] **Nada de `<meta name="keywords">`.** Google lo ignora desde hace años.

### Dirección canónica e idiomas
- [ ] **`<link rel="canonical">` absoluto** que apunta a la propia página en su idioma, con la misma política de `/` final que sirve el servidor. Nunca un canonical que redirige.
- [ ] **`hreflang`** de todos los idiomas, recíproco (cada versión apunta a todas), con los códigos correctos (`zh-CN`, `pt-BR`) y `x-default` apuntando a la versión por defecto.
- [ ] **Redirección por idioma del navegador** (si la hay):
  - solo en la primera visita a la versión por defecto;
  - nunca a robots: se salta si `navigator.webdriver` está activo o si el user agent es un bot, crawler o navegador headless;
  - la elección guardada del usuario siempre gana.
- [ ] **Sitemap:** todas las páginas indexables, en su forma canónica, con sus alternativas `xhtml:link` y `x-default`, sin páginas `noindex`. `robots.txt` lo enlaza.

### Al compartir (Open Graph y X/Twitter)
- [ ] **Etiquetas Open Graph:** `og:title`, `og:description`, `og:url` (igual al canonical), `og:type`, `og:locale` y `og:locale:alternate`.
- [ ] **`og:image` de 1200×630 de verdad**, comprobado en el archivo y no solo en la etiqueta, con su `og:image:alt`. Una imagen cuadrada sale recortada.
- [ ] **X/Twitter:** `twitter:card = summary_large_image` y `twitter:image:alt`.

### Datos estructurados (JSON-LD)
- [ ] **En todas las páginas:** `Organization` (la empresa) y `WebSite`.
- [ ] **`SoftwareApplication` solo en la portada**, con precio 0 si es gratis, `operatingSystem` y una descripción igual a la meta description.
- [ ] **`BreadcrumbList`** en las subpáginas.
- [ ] **`FAQPage` solo donde las preguntas se ven en la página.**
- [ ] **Sin afirmaciones falsas:** nada de "open source" si el repo es privado, nada de valoraciones inventadas y ningún `sameAs` a cuentas personales.

### Iconos y manifiesto
- [ ] **Iconos:** `favicon.ico`, que los rastreadores piden aunque haya SVG, y además `favicon.svg`, `apple-touch-icon` de 180 px, iconos de 192 y 512 px y `site.webmanifest`.
- [ ] **Color del tema:** dos `theme-color` con `media`, uno para claro y otro para oscuro.

### Servidor (nginx detrás de Cloudflare)
- [ ] **`absolute_redirect off`**, para que las redirecciones no salgan con el puerto o el esquema internos del contenedor (`http://dominio:58420/…`).
- [ ] **Página eliminada:** 301 a la página más cercana, en todos los idiomas, con y sin `/` final.
- [ ] **Caché:**
  - `immutable` de un año solo para los archivos con hash (`/_astro/`);
  - el logo, los iconos y la imagen para compartir, unas horas o un día, para que un cambio se vea.
- [ ] **Versiones alternativas** de una página (por ejemplo, `.md` para agentes): una cabecera `Link: <url html>; rel="canonical"` para que no compitan con la HTML.
- [ ] **Dos despliegues que actualizan la misma copia del repo en el servidor** comparten grupo de concurrencia en GitHub Actions, para que no choquen.

### Rendimiento que afecta al SEO
- [ ] **Fuentes:** que no bloqueen el render, con `display=swap` y la hoja cargada como `media="print"` y cambiada a `all` al terminar de cargar.
- [ ] **Scripts:** los del `<head>` (idioma, tema), pequeños y en línea. Ningún bundle de JS para efectos decorativos.
- [ ] **Movimiento:** solo `transform` y `opacity`, pausado fuera de pantalla.

### Lo que se verifica fuera del código
- La prueba de resultados enriquecidos de Google (Rich Results) para el JSON-LD.
- Search Console: el sitemap enviado y las páginas indexadas por idioma.
- Lighthouse en móvil (rendimiento y SEO).
- La vista previa del enlace en WhatsApp, X y LinkedIn.
- Una revisión de las traducciones por hablantes nativos.


## Fuentes

- [Impeccable: anti-patterns](https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns)
- [7 Signs a UI Has Been Vibe Coded (The Fountain Institute)](https://www.thefountaininstitute.com/blog/signs-vibe-coded-ui)
- [Anti AI slop ban list](https://github.com/Laith0003/ux-skill/wiki/Anti-AI-slop-ban-list)
- [How to detect AI slop in your design](https://github.com/Laith0003/ux-skill/wiki/How-to-detect-AI-slop-in-your-design)
- [Avoid vibecoded landing pages (MindStudio)](https://www.mindstudio.ai/blog/avoid-vibecoded-landing-pages)
- [I analyzed 100 vibe-coded websites (DEV)](https://dev.to/kaplich/i-analyzed-100-vibe-coded-websites-and-found-these-common-mistakes-5275)
- [7 common AI website mistakes (Search Engine Journal)](https://www.searchenginejournal.com/7-common-ai-website-mistakes-that-are-easy-to-avoid/574196/)
- [The "Built with AI" tell: 12 signals that drop trust (Utsubo)](https://www.utsubo.com/blog/built-with-ai-trust-signals-2026)
