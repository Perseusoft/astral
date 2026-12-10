# Landing: cómo evitar que parezca "vibecodeada"

Guía de diseño de `apps/landing` (astrallab.dev). Recoge los rasgos que delatan una página generada por IA sin dirección de diseño, lo que ya quitamos de la web (PR #198 y #199) y las reglas para que no vuelvan.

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

## Fuentes

- [Impeccable: anti-patterns](https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns)
- [7 Signs a UI Has Been Vibe Coded (The Fountain Institute)](https://www.thefountaininstitute.com/blog/signs-vibe-coded-ui)
- [Anti AI slop ban list](https://github.com/Laith0003/ux-skill/wiki/Anti-AI-slop-ban-list)
- [How to detect AI slop in your design](https://github.com/Laith0003/ux-skill/wiki/How-to-detect-AI-slop-in-your-design)
- [Avoid vibecoded landing pages (MindStudio)](https://www.mindstudio.ai/blog/avoid-vibecoded-landing-pages)
- [I analyzed 100 vibe-coded websites (DEV)](https://dev.to/kaplich/i-analyzed-100-vibe-coded-websites-and-found-these-common-mistakes-5275)
- [7 common AI website mistakes (Search Engine Journal)](https://www.searchenginejournal.com/7-common-ai-website-mistakes-that-are-easy-to-avoid/574196/)
- [The "Built with AI" tell: 12 signals that drop trust (Utsubo)](https://www.utsubo.com/blog/built-with-ai-trust-signals-2026)
