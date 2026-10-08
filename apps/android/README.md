# Astral para Android

App nativa **Kotlin + Jetpack Compose**. No es un webview y no es Tauri —
`apps/mobile/` es el shell Tauri antiguo y no tiene relación con este módulo.

Estado: **andamiaje**. Compila, arranca y toma decisiones de layout reales
contra ventanas reales. La capa de datos está stubbeada (ver
[Qué está stubbeado](#qué-está-stubbeado)).

## Compilar y ejecutar

Requisitos: JDK 17 o 21, y el Android SDK con `platform android-35` y
`build-tools 35.0.0`.

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"     # o donde esté tu SDK
cd apps/android
./gradlew assembleDebug          # APK en app/build/outputs/apk/debug/
./gradlew testDebugUnitTest      # tests de layout, en la JVM, sin emulador
./gradlew installDebug           # a un dispositivo o emulador conectado
```

`local.properties` (con `sdk.dir`) está en `.gitignore`: es específico de cada
máquina. Si `ANDROID_HOME` está exportado no hace falta crearlo; si no, basta
con `echo "sdk.dir=$ANDROID_HOME" > local.properties`.

El wrapper fija **Gradle 8.9**, que es la versión que AGP 8.7.3 acepta. Gradle 9
la rechaza — no cambies una sin la otra.

Los tests no necesitan dispositivo: todo el motor de layout es Kotlin puro.
Esa es la razón de que exista `layout/WindowGeometryAndroid.kt` como único punto
de contacto con `android.*`, y hay un test que lo verifica.

## La arquitectura responsive

Es el núcleo de este módulo, no un acabado.

> **La clase de dispositivo es una *salida* de medir la ventana actual, nunca
> una entrada.**

Un plegable es dos dispositivos distintos según su postura. Una tablet en
pantalla dividida es una ventana de ancho de móvil. Un móvil en horizontal es
más ancho que una tablet pequeña en vertical. Por eso no hay `isTablet`, no hay
`DeviceType` y no hay ningún `when (deviceType)` en ningún composable — y
`ArchitectureTest` falla la build si alguien añade uno.

### El flujo

```
BoxWithConstraints (dp)  ─┐
                          ├─>  WindowGeometry  ─>  LayoutPlanner.plan()  ─>  LayoutPlan
WindowInfoTracker (hinge)─┘         (puro)              (puro)              (rectángulos)
                                                                                  │
                                                                      AstralShell coloca
                                                                      contenido en ellos
```

| Fichero | Qué decide |
|---------|-----------|
| `layout/WindowGeometryAndroid.kt` | **El único** fichero de `layout/` que importa `android.*`. Mide la caja y convierte el `FoldingFeature` a dp. |
| `layout/WindowGeometry.kt` | La medición: ancho, alto, bisagras. Nada más. |
| `layout/AstralSizeClass.kt` | compact / medium / expanded, con los breakpoints de androidx (600/840, 480/900). |
| `layout/LayoutPlanner.kt` | **La única función** autorizada a ramificar sobre bisagra, postura o clase de tamaño. |
| `layout/PanelLayout.kt` | La aritmética de paneles, transliterada de `apps/desktop/src/lib/panel-layout.ts`. |
| `layout/LayoutPlan.kt` | El resultado: paneles, zonas prohibidas, navegación, celdas. |

### `WindowSizeClass`, pero sobre la caja y no sobre la Activity

`AstralSizeClass` usa los breakpoints publicados de androidx, pero se calcula a
partir de **cualquier caja** en vez de leerse de
`calculateWindowSizeClass(activity)`. La razón es concreta: un Fold abierto
tiene una ventana de ~674dp (`MEDIUM`) compuesta de **dos paneles de 327dp**
(`COMPACT` cada uno). Un size class a nivel de Activity no puede expresar eso, y
todo lo que lo consulte acaba con un caso especial para el plegable — que es
exactamente el razonamiento por nombre de dispositivo que esta arquitectura
existe para evitar.

`AstralSizeClassTest` lo afirma explícitamente.

### Plegables

`FoldingFeature` de Jetpack WindowManager, con los cuatro datos que importan:
límites de la bisagra, `HALF_OPENED` vs `FLAT`, `VERTICAL` vs `HORIZONTAL`, e
`isSeparating`.

| Postura | Cuándo | Qué hace |
|---------|--------|----------|
| `FLAT` | sin bisagra, o bisagra plana no separadora | Una ventana entera. Un Fold abierto y plano **no** se parte: dibujar una costura en una pantalla que el usuario sostiene como una sola es el bug clásico de plegables. |
| `BOOK` | bisagra vertical, `HALF_OPENED` | Dos páginas, dos paneles `CONTENT` iguales. |
| `TABLETOP` | bisagra horizontal, `HALF_OPENED` | Mitad superior `CONTENT` (se mira), mitad inferior `CONTROL` (se toca). No son intercambiables: estirar el brazo hasta la mitad vertical bambolea el aparato. |
| `SEPARATED` | bisagra separadora pero plana (dual-screen) | Dos paneles, sin metáfora de libro. La costura sigue siendo costura. |

Dos filtros que importan y son fáciles de omitir:

- Una bisagra que **no cruza la ventana de lado a lado** no la divide — en
  multiventana la ventana puede caer entera a un lado de la bisagra física.
  Tratarla como divisoria produce un panel de ancho negativo. Sigue siendo zona
  prohibida, pero no divide.
- Si una mitad queda por debajo de `MIN_PANE_DP` (240dp) no se parte: dos
  mitades inservibles son peores que una ventana entera. 240 y no 360 porque un
  Fold abierto da páginas de 327dp y un suelo de 360 se negaría a partir
  justo en el aparato para el que existe la partición.

`LayoutPlan.forbiddenZones` se expone aparte de los paneles aunque estos ya la
esquiven, porque un overlay (una hoja, un snackbar) se posiciona fuera del
sistema de paneles y también tiene que esquivarla.

### Sobrevivir a un plegado

Las dos mitades, y ninguna por separado:

1. `android:configChanges="screenSize|smallestScreenSize|screenLayout|orientation|density|uiMode|..."`
   en el manifiesto. Plegar, desplegar, rotar o entrar en pantalla dividida
   **no** recrea la Activity; Compose remide y no se pierde nada.
2. `AstralViewModel` para las recreaciones que sí ocurren de todos modos —
   cambio de idioma, cambio de tema, muerte del proceso. Paneles, transcripción
   y el prompt a medio escribir viven ahí, no en `remember`.

Además `WindowInfoTracker` emite en cambios de postura que **no** son cambios de
configuración: un Fold que pasa de `HALF_OPENED` a `FLAT` sin cambiar de tamaño
no toca `Configuration`. Una app que solo escuchara cambios de configuración
seguiría dibujando un layout de libro sobre un aparato que el usuario ha
aplanado.

Pendiente: `SavedStateHandle` para sobrevivir a la muerte del proceso.

### `ActivityEmbedding`: evaluado y descartado

`ActivityEmbedding` parte dos Activities en pantalla grande según reglas escritas
en `res/xml/*_split_config.xml`. Es la herramienta correcta para una app
multi-Activity que no se puede reescribir, y la incorrecta aquí: sus reglas
llevan su propio breakpoint (`splitMinWidthDp`) en un fichero de recursos que
los tests no pueden leer. La app tendría **dos** definiciones independientes de
"suficientemente ancho para dos paneles". Eso es precisamente la deriva que este
módulo existe para impedir, así que el comportamiento list-detail se hace en
Compose, donde `PanelLayout.columnsThatFit` es la única respuesta.

### Constantes compartidas

De `apps/desktop/src/lib/panel-layout.ts`, sin reinterpretar:

```
MIN_COLUMN_WIDTH  360     MIN_ROW_HEIGHT   300
MAX_COLUMNS       3       PREFERRED_TILE   620
GAP               16      EDGE             10
```

`PanelLayoutTest` las fija contra ese fichero. Si alguien ajusta 360 a 320 para
que un móvil se vea mejor, el test falla y le dice que el escritorio tiene el
mismo número y por qué.

**Lo que decide cada ventana** (columnas de panel, ya descontada la navegación):

| Ventana | Clase | Navegación | Columnas |
|---------|-------|-----------|----------|
| 320dp (tablet en split-screen) | compact | barra inferior | 1 |
| 360dp móvil | compact | barra inferior | 1 |
| 412dp móvil | compact | barra inferior | 1 |
| 374dp Fold cerrado | compact | barra inferior | 1 |
| 600dp phablet | medium | rail | 1 |
| 674dp Fold abierto y plano | medium | rail | 1 |
| 674dp Fold en libro | medium (páginas: compact) | barra inferior | 1 + 1 |
| 674dp Fold en tabletop | medium | rail | 1 |
| 840dp tablet | expanded | **rail** | 2 |
| 1280dp tablet horizontal | expanded | rail | 3 |
| 1440dp ventana de escritorio | expanded | drawer | 3 |

#### Por qué una tablet de 840dp lleva rail y no drawer

Lo sacó la aritmética, no el gusto. 840dp es `EXPANDED`, así que el size class
pide un drawer de 240dp. Eso deja 600dp de contenido, y 600dp caben **una**
columna legible — dos necesitan `2*360 + 16 = 736`. Con un rail de 80dp quedan
760dp, que caben **dos**. El drawer, que existe para que una pantalla grande se
sienta grande, habría hecho que una tablet de 840dp mostrara tantas respuestas
como un móvil de 360. El cromo se habría comido la función.

De ahí la regla, en `LayoutPlanner.navigationFor`: **la navegación nunca cuesta
una columna.** El drawer solo aparece donde es gratis, lo que sale en 1372dp
(`3*360 + 2*16 + 240 + 2*10`). Nadie eligió 1372; es lo que dan las constantes, y
se moverá solo si ellas se mueven.

## Temas

Tokens transcritos de `apps/desktop/src/index.css` — oscuro de `:root`, claro de
`[data-theme="light"]`. **Ningún valor fue reelegido.** Los valores claros en
particular se derivaron por medición: ese fichero documenta que el set anterior
medía 2.33:1–4.14:1 y fallaba WCAG AA casi en todas partes, y que
`styles/theme-contrast.test.ts` los remide desde el CSS. Elegir otro naranja
aquí reintroduciría en silencio un bug que ya costó dinero encontrar.

Dos roles que no son intercambiables:

- `accent` / `amber` / `tangerine` son **rellenos** (suelo 3:1).
- `accentText` es el de **texto** (suelo 4.5:1).

Ningún valor único cumple ambos suelos. Por eso hay dos tokens.

Un token no se puede portar: `--panel-blur`
(`blur(24px) saturate(140%)`). Compose no tiene un backdrop filter equivalente
aquí, y es lo que *paga* la translucidez de `--panel-bg`. Portar el alfa sin el
blur no da cristal, da sangrado: con tres paneles apilados en un móvil de 360dp
las tres cabeceras se leían unas a través de otras. Así que en Android
`panelBg` es opaco —el mismo rgb del CSS, sin el alfa que el blur compraba— y
`--shadow-panel` sí está portado (`AstralDimens.panelElevation`), porque en
tema claro el borde y la sombra son lo *único* que separa un panel del lienzo:
`rgba(245,245,247,0.94)` sobre `--bg` compone exactamente `#f5f5f7`.

Sigue al sistema (`isSystemInDarkTheme()`), y `AstralTheme` lo toma como
parámetro para que el toggle propio de Astral se enchufe sin tocar nada más.
Material You / color dinámico está deliberadamente **desactivado**: repintaría
Astral con los colores del fondo de pantalla y rompería tanto la marca como la
relación de contraste medida.

## Accesibilidad

Desde el principio, porque retrofitearla sale caro:

- **Todo el texto en `sp`**, nunca `dp` — es el equivalente a Dynamic Type.
  `ArchitectureTest` falla la build si aparece un `fontSize` en `dp`.
- **Objetivos táctiles ≥ 48dp**, incluidos los iconos de 20dp de la cabecera de
  panel, que se rellenan hasta 48dp de área táctil. Un icono de 20dp con un
  objetivo de 20dp es el defecto de accesibilidad más común en Compose.
- **Descripciones de contenido** en todo lo accionable; las filas de datos usan
  `clearAndSetSemantics` para leerse como una sola parada en vez de tres.
- **Sin `maxLines` en las etiquetas de datos**: a 200% de escala de fuente el
  recorte es justo lo que más duele.
- `@Preview(fontScale = 2.0f)` a 320dp de ancho — el peor caso de todas estas
  afirmaciones a la vez.
- RTL: `supportsRtl`, `Modifier.offset` (no `absoluteOffset`) e iconos
  auto-espejados.

## Qué está stubbeado

Todo lo que vendrá del core Rust compartido. La frontera es
**`core/AstralCore.kt`**, escrita como lo que *esta app* necesita, no como un
espejo de una API que todavía no existe.

`StubAstralCore` devuelve fixtures. Es obvio a propósito:

- Cada objeto lleva `ext["astral_fixture"] = "true"`, para que la UI pueda
  marcarlo y para que nadie demuestre números inventados como si fueran reales.
- Duerme 420ms. Un stub síncrono convierte en código muerto todos los estados de
  carga, que es la mayor parte de lo que un usuario de un navegador agéntico
  mira.
- Los secretos se guardan en memoria y mueren con el proceso. Persistir una
  clave BYOK en claro para que el andamiaje parezca terminado es exactamente el
  error que el core real existe para impedir.

Sustituirlo es **una clase nueva** en `AstralApplication` y cero cambios de UI.

También stubbeado / no hecho:

- El bucle agéntico. `AstralViewModel.submit()` hace el enrutado más burdo
  posible (nombra un servicio y sale ese) y no finge ser un agente.
- Un composable por tipo de esquema UADP. Hay uno solo, el de degradación
  elegante, que renderiza únicamente los campos base garantizados.
- Passkeys / WebAuthn.
- La tipografía: el escritorio auto-hospeda Space Grotesk y JetBrains Mono desde
  `node_modules`, que solo trae woff/woff2. Compose necesita ttf/otf, así que no
  hay nada que vendorizar desde este repo y se usa la sans de la plataforma con
  la escala tipográfica de Astral. La escala sí es la correcta; la familia no.
- El icono de launcher es un marcador vectorial, no la marca real de
  `design.pen`.
- Tests instrumentados (`androidTest`). Los 52 tests actuales son de JVM.

## Qué necesita del core compartido

Ver los KDoc de `core/AstralCore.kt`. En resumen:

| Necesidad | Método |
|-----------|--------|
| Autodescubrimiento `/.well-known/uadp.json`, con fallback a derivación prism | `discover(origin)` → manifiesto con `isDerived` |
| Llamar una acción con el token firmado inyectado por el core | `fetch(service, action, params, cursor)` |
| Derivación HTML→UADP de prism | `derive(url, html?)` |
| Servicios ya conocidos | `knownServices()` |
| Almacén de secretos, **solo escritura** | `putSecret` / `hasSecret` / `deleteSecret` / `secretKeys` |
| Firmar una petición sin que la clave vuelva a Kotlin | `useSecret(scope, key, request)` |

Tres formas deliberadas:

1. **`suspend`, no callbacks ni bloqueante.** Cada llamada cruza JNI y hace I/O.
   Llamarlas en el hilo principal debe ser imposible por construcción.
2. **No hay `getSecret`.** `CLAUDE.md` lo dice: las claves son solo-escritura
   desde la capa UI. Una interfaz con getter es una interfaz que alguien acaba
   llamando, así que no hay getter. `useSecret` es cómo se firma sin
   materializar la clave.
3. **Errores como resultado sellado, no excepciones.** "Servicio inalcanzable",
   "token rechazado" y "prism no pudo derivar nada" son tres cosas distintas que
   la UI muestra distinto, y `catch (e: Exception)` borra la distinción justo
   cuando importa.

## Tests

```bash
./gradlew testDebugUnitTest      # 52 tests, JVM, sin emulador
```

| Fichero | Qué cubre |
|---------|-----------|
| `LayoutPlannerTest` | Qué decide cada ventana real: columnas, anchos exactos, dónde prohíbe la bisagra. |
| `PanelLayoutTest` | La aritmética y las constantes compartidas con el escritorio. |
| `AstralSizeClassTest` | Los breakpoints, y que un panel responde por sí mismo. |
| `StubAstralCoreTest` | Que el stub cumple el contrato que el core real deberá cumplir. |
| `ArchitectureTest` | **Lee el árbol de fuentes** y falla si aparece un nombre de dispositivo, una comparación contra 600/840 fuera de `AstralSizeClass`, un import de `android.*` en `layout/`, un `when (posture)` en un composable, o un tamaño de texto en `dp`. |

`ArchitectureTest` es inusual —un test que afirma una propiedad *del código* y no
de su comportamiento— y es la única forma de que la regla de este módulo sea algo
más que un comentario que alguien contradirá en seis meses arreglando un bug en
una tablet.

## Previews

`ui/shell/AstralPreviews.kt`, uno por breakpoint, más las dos posturas de
plegable y uno a 200% de escala de fuente.

Las posturas **no** usan `@Preview(device = Devices.FOLDABLE)`: los presets dan
un tamaño de ventana y ningún `FoldingFeature`, así que un preview de plegable
hecho así muestra una ventana ancha y plana y no dice nada de las dos posturas
que importan. En su lugar se le pasa la geometría a mano, desde los mismos
fixtures de `layout/Windows.kt` que usan los tests — así un preview y una
aserción no pueden discrepar sobre qué es un Fold.
