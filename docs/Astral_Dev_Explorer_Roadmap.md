# Astral como explorador para desarrolladores: oportunidades y prioridades

Fecha: 14 de noviembre de 2026.

Este documento propone mejoras de producto a partir de la documentación y del código del repositorio. No describe funcionalidades nuevas ya implementadas ni resultados de una auditoría ejecutando la aplicación. Las prioridades y tamaños son estimaciones relativas; las ausencias se refieren a lo que no encontré en las áreas revisadas.

## 1. Dirección que elegiría

**Astral debería ser el espacio donde una tarea de desarrollo se convierte en una corrección verificable.**

El flujo central sería:

> Abrir tarea → reproducir → recoger evidencia → investigar con el agente → corregir en el editor → repetir la prueba → comparar → preparar la entrega.

El diferencial ya está parcialmente construido: el desarrollador y el agente comparten pestañas reales, problemas, red y pruebas. Lo que falta conectar es el contexto de trabajo: proyecto, ticket, commit, entorno, evidencia y resultado. Priorizaría esa conexión antes de ampliar funciones generales de navegación.

La unidad de producto sería una **sesión de trabajo vinculada a una tarea**, además de la pestaña y la prueba que ya existen. Una sesión debería responder: qué estoy resolviendo, cómo lo reproduzco, qué cambió y con qué evidencia puedo entregarlo.

## 2. Base existente que conviene aprovechar

| Capacidad observada | Evidencia local | Qué implica para las propuestas |
| --- | --- | --- |
| MCP con grupos de herramientas, permisos y auditoría | [Developer](Astral_Developer.md), [policy.rs](../crates/astral-mcp/src/policy.rs) | Ampliar el contrato existente, sin crear un segundo motor para agentes. |
| Problems, Network, Console y Performance compartidos con el agente | [DevtoolsDrawer.tsx](../apps/desktop/src/components/dev/DevtoolsDrawer.tsx) | La información de diagnóstico ya tiene una superficie común. |
| Error Inbox con fingerprints y correlación temporal con acciones | [errors.rs](../crates/astral-mcp/src/errors.rs) | Añadir persistencia y triage; no reconstruir la deduplicación básica. La proximidad temporal no prueba causalidad. |
| Resolución del frame superior mediante source maps del servidor local | [sourcemaps.rs](../crates/astral-mcp/src/sourcemaps.rs) | Extender el salto al editor y el contexto del código, conservando las restricciones de origen. |
| Vitals, pistas, timeline, peso de recursos y comparación de cargas recientes | [PerfView.tsx](../apps/desktop/src/components/dev/devtools/PerfView.tsx), [perf.rs](../crates/astral-mcp/src/perf.rs) | Ya existe comparación dentro de la sesión; la oportunidad son baselines persistentes y condiciones reproducibles. |
| Pruebas ligadas a tickets, colecciones, entornos y credenciales | [Astral_Tests.md](Astral_Tests.md), [project.rs](../crates/astral-mcp/src/project.rs) | Extender el modelo de proyecto y las referencias a ejecuciones. |
| Informes HTML/JSON, capturas y resumen Markdown | [testrun.rs](../crates/astral-mcp/src/testrun.rs) | La propuesta de entrega debe agregar y comparar evidencia, no limitarse a otro exportador de informes. |
| Runner, doctor y extensión de VS Code | [Astral_Test_Runner.md](Astral_Test_Runner.md), [doctor.rs](../crates/astral-test/src/doctor.rs), [Astral_Integrations.md](Astral_Integrations.md) | Llevar diagnóstico y validación a la UI usando capacidades existentes. |
| Aplicación local con fallos controlados | [DevLab](../tools/devlab/README.md) | Usarla para demostrar y verificar cada flujo antes de integrar servicios externos. |

## 3. Prioridades

P0 = primer ciclo de producto; P1 = después de validar el flujo central; P2 = exploración posterior. S/M/L indican tamaño relativo, no una promesa de fechas.

| ID | Propuesta | Prioridad | Tamaño | Resultado buscado |
| --- | --- | --- | --- | --- |
| DX-01 | Sesión de tarea con contexto y checklist | P0 | M | Cambiar de tarea sin reconstruir el contexto. |
| DX-02 | Paquete de reproducción y entrega | P0 | M | Reducir idas y vueltas entre dev, reviewer y QA. |
| DX-03 | Triage persistente y verificación de correcciones | P0 | M | Convertir errores observados en trabajo accionable. |
| DX-04 | Comparación de rendimiento entre versiones | P0 | L | Demostrar si un cambio mejora o empeora el flujo. |
| DX-05 | Onboarding y diagnóstico de capacidades | P0 | S–M | Llegar a una primera prueba sin pelear con configuración. |
| DX-06 | Salto del fallo al código y contexto para el agente | P1 | M | Reducir el tiempo de investigación. |
| DX-07 | Revisión visual, responsive y accesibilidad | P1 | L | Detectar fallos que un test funcional no ve. |
| DX-08 | Escenarios de API y estados difíciles | P1 | L | Probar errores, latencia y permisos de forma repetible. |
| DX-09 | Salud de suites y detección de intermitencia | P1 | M | Evitar suites verdes por casualidad. |
| DX-10 | Paleta de comandos y búsqueda de trabajo | P1 | M | Operar Astral con menos navegación y cambios de contexto. |
| DX-11 | Rendimiento y estabilidad de Astral | P0 medición / P1 ajustes | M–L | Que observar una app no vuelva lento el entorno de trabajo. |
| DX-12 | Evidencia del navegador conectada a trazas backend | P2 | L | Investigar fallos que cruzan frontend y servicios. |

## 4. Propuestas concretas

### DX-01 — Sesión de tarea

**Problema:** pestañas, errores y pruebas tienen contexto, pero un ticket necesita una vista que los reúna.

**MVP:** crear una tarea local con título, enlace opcional al issue, proyecto, entorno, referencia de commit y criterios de aceptación. Asociar pestañas, pruebas y ejecuciones existentes. Reabrirla conserva esos vínculos y muestra qué falta comprobar.

- Estados iniciales: pendiente, investigando, validando y lista para revisión.
- Cada criterio puede vincularse a evidencia o quedar explícitamente «sin verificar».
- El contexto enviado al agente incluye sólo pestañas compartidas y artefactos seleccionados.
- Empezar con pegar una URL de ticket; las sincronizaciones con trackers pueden llegar después.

**Aceptación:** cerrar y reabrir Astral permite recuperar una tarea con sus referencias; cambiar de tarea no mezcla evidencias; una ejecución antigua queda marcada si no corresponde al commit actual. Si hay cambios sin commit, registrar ese estado y no atribuir la ejecución a un árbol limpio.

**Encaje:** ampliar el dominio de proyecto alrededor de `project.rs` y `saved.rs`, con una vista de tarea que consuma los stores actuales. No introducir lectura indiscriminada del repo: el código actual limita qué carpetas lee y cualquier acceso adicional debe ser explícito.

### DX-02 — Paquete de reproducción y entrega

**Problema:** un informe de ejecución es útil, pero el reviewer necesita saber qué fallaba, qué se cambió y qué prueba la corrección.

**MVP:** acción «Preparar entrega» sobre una tarea. Generar Markdown y una carpeta exportable con:

- Resultado esperado y observado, pasos para reproducir y entorno.
- Commit y estado de trabajo de cada ejecución.
- Evidencia anterior y posterior, con enlaces relativos a capturas e informes.
- Criterios verificados, fallos pendientes y limitaciones de la comprobación.
- Prueba guardada y comando de reproducción, cuando exista un runner disponible.

La primera versión debe funcionar sin cuenta ni conexión a un tracker. Un conector posterior puede crear un borrador de issue o comentario de PR a partir del mismo paquete.

**Aceptación:** otra persona abre el paquete fuera de la carpeta original sin enlaces rotos; puede distinguir claramente evidencia antigua, actual y ausente; la exportación aplica redacción también a cuerpos, URLs y adjuntos. Las capturas requieren revisión o máscaras específicas: redactar texto de logs no oculta automáticamente secretos en píxeles.

**Encaje:** `testrun.rs`, `report_html.rs` y resultados de colecciones. Es una capa de composición sobre informes existentes.

### DX-03 — Triage persistente y «verificar corrección»

**Problema:** observar un error y agruparlo no equivale a gestionar su resolución entre sesiones y cambios de código.

**MVP:** persistir incidencias seleccionadas por proyecto con fingerprint, primera/última aparición, tarea asociada y estado: nuevo, investigando, resuelto o ignorado con motivo. Mostrar «nuevo desde la referencia elegida».

Añadir «Verificar corrección»: repetir el test asociado y contrastar el resultado esperado y el fingerprint. Si vuelve a ocurrir, reabrir la incidencia. Si no vuelve a ocurrir, informar «no observado en esta ejecución», sin garantizar que desapareció en todos los escenarios.

**Aceptación:** diez ocurrencias del mismo fallo no crean diez tickets; se puede inspeccionar una muestra concreta; la ausencia del error en un test que no alcanzó el paso relevante no marca el fallo como resuelto.

**Encaje:** `errors.rs`, `ErrorInbox.tsx`, `devtools-errors` y pruebas guardadas. Separar el registro persistente de incidencias del buffer acotado de captura.

### DX-04 — Rendimiento comparable y presupuestos por flujo

**Problema:** el historial de cargas actual ayuda a inspeccionar, pero no demuestra por sí solo que un commit sea más rápido.

**MVP:** guardar una referencia por ruta o prueba y compararla con un candidato bajo las mismas condiciones. Incluir motor y versión, OS, viewport, entorno, estado de caché, datos de prueba y commit. Registrar duración de pasos, métricas disponibles, peso y número de recursos.

- Ejecutar varias repeticiones; mostrar mediana, dispersión y número de muestras.
- Separar caché fría y caliente. No mezclar diferentes motores en una misma conclusión.
- Añadir presupuestos por proyecto: incremento absoluto y relativo, evitando ruido sobre valores pequeños.
- Mostrar recursos y fases relacionados con la regresión como pistas, no como causalidad demostrada.
- Las métricas no soportadas o sin suficientes interacciones siguen como «no disponibles», nunca cero ni aprobado.
- Empezar en modo informativo; activar fallo de CI sólo después de estabilizar el escenario.

**Aceptación:** un retraso controlado en DevLab aparece en la comparación; una medición incompatible no se presenta como mejora; el informe permite reconstruir las condiciones. Una métrica de laboratorio no se presenta como experiencia agregada de usuarios reales.

**Encaje:** `perf.rs`, `PerfView.tsx`, informes y runner. Persistir referencias fuera del historial temporal. Los presupuestos y su esquema serían contratos nuevos, no opciones disponibles hoy.

### DX-05 — Primera prueba y diagnóstico de capacidades

**Problema:** el usuario necesita distinguir una función no soportada de un permiso desactivado, un binario ausente o un fallo de conexión.

**MVP:** un recorrido corto: elegir proyecto → comprobar entorno → conectar agente → compartir pestaña → ejecutar una prueba de ejemplo → abrir evidencia. Reutilizar el doctor existente.

Mostrar por función: disponible, permiso requerido, dependencia ausente, no soportado o no verificado. Cada estado debe tener una acción concreta. La disponibilidad debe depender del sistema y motor detectados, no sólo de texto genérico.

**Aceptación:** completar el flujo con DevLab en una instalación limpia; un fallo de conexión indica qué componente falta; cambiar de plataforma no muestra controles que prometen capacidades inexistentes.

**Deuda inmediata:** README dice que el modo developer es macOS; `Astral_Developer.md` documenta también Linux y Windows pendiente de verificación real. La documentación de integraciones describe componentes implementados mientras la landing indica que algunos no están publicados. Distinguir **implementado**, **verificado** y **distribuido** en una matriz común, y reconciliarla antes de cambiar promesas públicas.

### DX-06 — Del fallo al archivo correcto

**MVP:** desde un error resuelto por source map, abrir archivo y línea en el editor configurado. Preparar un contexto para el agente con paso, stack, petición relacionada, fragmento relevante y prueba de reproducción.

La UI debe separar «dato observado», «hipótesis del agente» y «verificación pendiente». Pedir al agente la corrección en el entorno de desarrollo ya conectado; no convertir Astral en otro editor completo.

**Aceptación:** si el source map no coincide con el build o no puede resolverse, mostrar esa limitación; no inventar una línea. Los enlaces sólo apuntan al proyecto autorizado. Los cambios propuestos se validan repitiendo la prueba vinculada.

**Encaje:** `sourcemaps.rs`, Error Inbox, AiBar e integración de VS Code. La resolución de source maps ya existe; el añadido es cerrar la transición hacia la corrección.

### DX-07 — Revisión visual, responsive y accesibilidad

**MVP:** perfiles de viewport y capturas por paso, comparación con referencia y anotaciones. Añadir comprobaciones de overflow, nombres accesibles y recorrido básico con teclado, con alcance y soporte explícitos por motor.

- Comparar dentro del mismo motor, dimensiones y condiciones de fuentes.
- Permitir máscaras para datos dinámicos y una revisión humana de cambios esperados.
- Un diff visual detecta diferencias; no decide si el diseño es correcto.
- Un escaneo automático de accesibilidad no certifica accesibilidad completa.

**Aceptación:** DevLab incorpora un botón sin nombre, contenido que desborda y un cambio visual; el informe identifica cada caso sin convertir animaciones conocidas en regresiones constantes.

### DX-08 — Escenarios de API y estados difíciles

**MVP inicial:** fixtures controladas en DevLab o mediante un plugin local para respuestas lentas, vacías, 401, 403, 500 y desconexiones. Asociar el escenario a una prueba. Después evaluar interceptación de red por motor.

Una respuesta HTTP 500 no demuestra que la UI gestione el error: la prueba debe verificar el mensaje, recuperación y estado del formulario.

**Aceptación:** el mismo escenario produce el mismo fallo; queda visible qué estaba simulado; al terminar se restaura la configuración. No prometer interceptación universal antes de demostrar su viabilidad en los distintos webviews.

### DX-09 — Suites que merezcan confianza

**MVP:** histórico persistente por prueba, entorno y versión: tasa de fallos, duración, último éxito y fallos intermitentes. Permitir repetir un fallo para investigarlo, mostrando todos los intentos.

Añadir cuarentena con motivo y revisión pendiente. Una prueba en cuarentena no cuenta como validación del criterio que cubría. Incluir historial de cambios de localizadores; cualquier reparación sugerida por IA debe quedar visible.

**Aceptación:** un fallo seguido de un éxito no se presenta como ejecución completamente estable; se puede abrir el informe del primer fallo. Evaluar sugerencias de selección de tests por cambios sólo cuando existan relaciones fiables entre código y pruebas.

### DX-10 — Navegación centrada en trabajo

**MVP:** paleta de comandos para abrir tarea, cambiar entorno, encontrar test, repetir última ejecución, abrir problema y copiar contexto. Búsqueda transversal por ticket, prueba, URL e informe.

El entorno activo y el estado de acceso del agente deben verse sin abrir ajustes. La tarea conserva un layout útil para trabajar, pero el agente no debe reorganizarlo continuamente.

**Aceptación:** recorrer el flujo tarea → fallo → prueba → informe con teclado; foco correcto al volver de una webview nativa; acciones no disponibles explican el motivo. Probar particularmente la frontera DOM/webview, que ya tiene gestión específica en `native-occlusion`.

### DX-11 — Medir el coste de usar Astral

Esto trata el rendimiento del explorador, distinto del rendimiento de la web inspeccionada. No he realizado un profiling ni afirmo que los puntos siguientes sean cuellos de botella actuales.

**MVP de medición:** escenario repetible con varias pestañas, tráfico de red abundante, consola activa, apertura/cierre de DevTools, ejecución de una colección y reapertura de una sesión.

Registrar por plataforma:

- Tiempo hasta que Astral permite trabajar y latencia al cambiar de pestaña.
- CPU y memoria en reposo, captura activa y ejecución de tests.
- Volumen/frecuencia de IPC y coste de procesar eventos en Solid.
- Crecimiento de memoria y disco tras ciclos repetidos; retención de informes.

**Ajustes condicionados a evidencia:** listas virtualizadas donde exista coste medido, batches de eventos, límites de buffers, suspensión de trabajo que no se necesita y liberación de suscripciones. No suspender capturas requeridas por un test sólo porque su panel no esté visible.

**Aceptación:** comparación antes/después con el mismo escenario, sin perder eventos relevantes ni romper la continuidad de pruebas. Fijar presupuestos tras recoger una línea base, no inventar cifras de rendimiento.

**Encaje:** `store/devtools-activity.ts`, vistas Network/Console, captura Rust/JS y ciclo de vida de webviews.

### DX-12 — Del request a la traza backend

**MVP posterior:** cuando una respuesta exponga un identificador de traza, permitir abrirlo en el proveedor configurado para el proyecto. Correlacionar acción → request → identificador → enlace externo.

No asumir que todas las respuestas tienen trazas ni que Astral puede observar tiempos internos del backend. La integración debe distinguir latencia observada en navegador de tiempo de servidor y permitir enlaces locales cuando no haya proveedor externo.

**Aceptación:** un request de DevLab con identificador controlado abre la traza correcta; sin identificador se muestra «sin correlación»; el contexto exportado no incorpora credenciales del proveedor.

## 5. Modelo técnico propuesto

Extender los contratos existentes con entidades pequeñas, evitando meter todo en la estructura del test:

| Entidad nueva | Contenido mínimo | Persistencia sugerida |
| --- | --- | --- |
| TaskSession | Proyecto, ticket opcional, entorno, criterios, pestañas y referencias a pruebas | Almacenamiento local de Astral; exportación explícita. |
| EvidenceBundle | Referencias a ejecuciones, comparación, commit/estado de trabajo y adjuntos | Directorio local exportable con manifest versionado. |
| IssueRecord | Fingerprint, muestras seleccionadas, estado, tarea y verificaciones | Registro persistente separado del buffer de captura. |
| PerformanceBaseline | Condiciones, métricas, muestras, commit y motor | Datos locales; exportación opcional para CI. |
| CapabilitySnapshot | Plataforma, motor, versiones, funciones y motivos de indisponibilidad | Estado calculado; copia dentro de cada ejecución. |

Los nombres son propuestas, no APIs actuales. Mantener esquema versionado, límites de retención y referencias que toleren la eliminación de un informe. Una tarea debe indicar «evidencia eliminada», no quedar con un enlace silenciosamente roto.

Por MCP, añadir operaciones pequeñas para consultar contexto y preparar evidencia, reutilizando políticas y auditoría. La publicación en trackers debe ser una operación separada y explícita. Contenido de páginas, tickets y logs es contexto no confiable: no debe convertirse en autorización para ejecutar acciones.

## 6. Secuencia de implementación recomendada

### Entrega A — Resolver una tarea de principio a fin

DX-01 + DX-02 + la parte de diagnóstico de DX-05. Incluir también la medición inicial de DX-11 para disponer de una línea base.

**Demostración de aceptación:** crear una tarea local sobre el checkout de DevLab, asociar una prueba fallida, corregir el fixture en el editor, repetir y exportar la entrega con evidencia antes/después. Todo debe funcionar sin tracker externo.

### Entrega B — Encontrar y verificar issues

DX-03 + DX-06. Persistir problemas relevantes y conectar la investigación con código y pruebas.

**Demostración:** reproducir el fallo varias veces, mantener una sola incidencia, abrir su ubicación cuando exista source map, verificar la corrección y reabrirla si reaparece.

### Entrega C — Proteger rendimiento y experiencia

DX-04 + una primera versión de DX-07 + ajustes de DX-11 basados en mediciones.

**Demostración:** detectar una regresión controlada de latencia y otra visual; mostrar comparaciones reproducibles y límites de soporte por motor.

### Entrega D — Escalar sin perder confianza

DX-08 + DX-09 + DX-10. Evaluar DX-12 y conectores de trackers cuando el flujo local ya aporte valor y los usuarios pidan esa integración.

## 7. Cómo saber si aporta valor

Medir primero una línea base con tareas reales del equipo; después fijar objetivos. Métricas sugeridas:

| Métrica | Qué cuenta |
| --- | --- |
| Tiempo hasta la primera prueba útil | Desde registrar proyecto hasta abrir un informe que comprueba un criterio. |
| Tiempo de reproducción | Desde abrir una incidencia hasta observar el fallo siguiendo su evidencia. |
| Tiempo de verificación | Desde tener una corrección candidata hasta decidir si cumple los criterios. |
| Entregas con evidencia vigente | Tareas entregadas con prueba y commit/estado de trabajo identificados. |
| Reproducciones por otra persona | Paquetes que un reviewer puede reproducir sin pedir contexto adicional. |
| Ruido de alertas | Avisos descartados frente al total revisado, separados por tipo de comprobación. |
| Coste del explorador | CPU, memoria y latencia de Astral en los escenarios controlados. |

Estas métricas pueden empezar como registros locales y revisiones del equipo. No necesitan telemetría remota por defecto.

## 8. Qué pospondría

- Otro chat genérico sin vínculos a tareas y evidencia.
- Crear un editor completo o un gestor de issues que duplique herramientas del equipo.
- Integrar muchos trackers antes de demostrar el paquete local de entrega.
- Autocorrecciones que modifiquen tests o acepten baselines sin dejar revisión visible.
- Scores de calidad únicos que oculten qué se midió y qué quedó sin verificar.
- Promesas de paridad entre motores sin pruebas en las plataformas reales.

**Primera apuesta:** una tarea, un fallo reproducible, una corrección y una entrega verificable. Es la extensión más directa de las piezas que Astral ya tiene y la que probaría primero con nuestro propio trabajo diario.

## 9. Calidad de entrega: que «terminado» tenga evidencia

La calidad no debería depender de que el agente recuerde cada comprobación en cada conversación. Astral puede convertir la definición de terminado del proyecto en un contrato visible y ejecutable.

### DX-13 — Contrato de entrega por tipo de tarea

**Prioridad P0 · Tamaño M.** Complementa DX-01 y DX-02.

Definir plantillas versionadas para bugfix, funcionalidad, cambio visual y mejora de rendimiento. Cada tarea selecciona una plantilla y ajusta sus criterios antes de empezar. Evitar ejecutar todos los checks del proyecto para cualquier cambio.

| Tipo | Evidencia mínima propuesta |
| --- | --- |
| Bugfix | Reproducción del fallo anterior, test que valida el comportamiento esperado y ejecución posterior. Si no se reprodujo, declararlo. |
| Funcionalidad | Criterios de aceptación vinculados a pruebas; recorrido principal y estados de error relevantes. |
| Cambio visual | Capturas en viewports acordados, revisión de overflow y teclado, y revisión humana del resultado. |
| Performance | Referencia y candidato bajo condiciones comparables, repeticiones y dispersión. |

Separar estados **aprobado**, **fallido**, **no ejecutado**, **no soportado** y **excepción aceptada con motivo**. Un proceso con exit code cero no demuestra por sí solo que se comprobó el criterio correcto.

**MVP:** checklist derivado de la plantilla, vinculación de informes y un resumen de preparación para revisión. Cada check registra comando o prueba, entradas, entorno, versión, resultado y momento de ejecución. Los checks que exijan juicio humano permanecen manuales.

**Aceptación:** el agente no puede marcar una tarea como verificada sólo escribiendo «tests passed»; cambiar código relevante deja la evidencia anterior como desactualizada; una excepción no aparece como aprobación. La plantilla y las expectativas usadas deben quedar identificadas: cambiar el test para que pase no prueba que se corrigió el producto.

**Límite de integración:** Astral verifica sus propios tests; para build, typecheck o tests del repo, un adaptador del editor/runner ejecuta comandos explícitamente configurados y devuelve resultados estructurados. No ampliar el sandbox de `run_script` a shell arbitrario para resolver esto.

### DX-14 — Revisión de alcance antes de entregar

**Prioridad P1 · Tamaño M.**

Preparar una vista «qué cambió / qué comprobamos / qué falta» usando el diff y el contrato de la tarea. Comprobaciones deterministas: archivos inesperados según el alcance declarado, cambios en tests y baselines, checks pendientes y evidencia antigua. El agente puede proponer revisión semántica para riesgos concretos, citando el diff que motiva cada observación.

**Aceptación:** las observaciones incluyen evidencia y acción sugerida; no son una lista genérica de buenas prácticas. Los archivos ajenos a la tarea no se revierten automáticamente. La UI diferencia resultado de un check, observación de un modelo y decisión del reviewer.

**Utilidad diaria:** producir un borrador de PR con problema, cambio de comportamiento, validación real y límites, compuesto desde DX-02. Publicar sigue siendo una acción aparte.

## 10. Reducción de tokens sin perder capacidad de diagnóstico

Hay piezas existentes para esto: [`snapshot_diff`](../crates/astral-mcp/src/snapdiff.rs), [salidas compactas](../crates/astral-mcp/src/listing.rs), consultas con `sinceSeq` en [tools.rs](../crates/astral-mcp/src/tools.rs), filtrado dentro de [run_script](../crates/astral-mcp/src/script.rs) y replay de pruebas guardadas. La propuesta es combinarlas y medir su uso, no venderlas como capacidades nuevas.

### DX-15 — Contexto breve primero, detalle bajo demanda

**Prioridad P0 · Tamaño M.**

Al abrir una tarea, devolver un resumen estructurado con objetivo, criterios pendientes, entorno, pruebas relevantes y últimos fallos. Cada elemento contiene un identificador consultable. Los informes completos y capturas permanecen como artefactos hasta que sean necesarios.

Tres niveles propuestos:

1. **Resumen:** resultado, primer fallo, qué cambió y referencias a evidencia.
2. **Detalle enfocado:** paso fallido, request relacionado, stack o subárbol relevante.
3. **Evidencia completa:** informe, DOM o captura solicitados explícitamente.

Para errores y logs, usar cursores; para la página, diff cuando exista una referencia válida. Tras navegación o pérdida de la referencia, devolver estado completo o señalar que hace falta resincronizar. Una salida truncada debe indicar lo omitido y cómo recuperarlo; no resumir «sin errores» si parte de los datos no se inspeccionó.

**Aceptación:** investigar un fallo de checkout sin reenviar todos los logs ni capturas de pasos exitosos; poder recuperar cualquier evidencia omitida; no atribuir una referencia DOM a otro documento. Resumen inicial preferentemente determinista: no gastar otra llamada de modelo para comprimir cada resultado.

### DX-16 — Operaciones repetibles con una sola petición

**Prioridad P0 · Tamaño M.**

Promover un flujo probado de varias llamadas a una prueba o receta parametrizada que ejecute el runtime. El agente razona sobre el objetivo y el fallo; Astral realiza los pasos conocidos y devuelve el resultado.

Ejemplo: preparar el escenario de checkout, abrir la ruta, ejecutar la prueba guardada y devolver el primer fallo con evidencia. El ahorro viene de eliminar decisiones e intercambios repetidos, no de ocultar acciones.

**MVP:** catálogo local de recetas que referencian tests/colecciones existentes, parámetros validados y condiciones previas/posteriores. Reutilizar `run_script`, tests y colecciones antes de añadir nuevas herramientas MCP.

**Aceptación:** cada paso sigue auditado y se puede cancelar; un fallo de precondición detiene la receta; las operaciones con efectos no se repiten automáticamente si su resultado es incierto. No duplicar una compra o escritura por un retry genérico.

### DX-17 — Memoria de proyecto con vigencia comprobable

**Prioridad P1 · Tamaño M.**

Guardar hechos operativos reutilizables: cómo iniciar el proyecto, URLs de entornos, ubicación de pruebas, capacidades detectadas y fallos conocidos. Cada hecho incluye origen, fecha de verificación y condiciones de validez.

Invalidar por cambios relevantes: scripts, configuración, lockfile, motor o entorno. Conservar decisiones de la tarea con referencia a su evidencia, para que otro agente retome el trabajo sin releer toda la conversación.

**Aceptación:** un comando retirado del proyecto deja de recomendarse como válido; no se reutilizan estados de login ni datos de otra tarea como si estuvieran confirmados. Las instrucciones del usuario y del proyecto siguen teniendo precedencia; una nota generada o texto de una página no se convierte en instrucción confiable.

### DX-18 — Contabilidad de coste por tarea

**Prioridad P1 · Tamaño S–M.**

Medir llamadas a herramientas, tamaño de respuestas, capturas enviadas, repeticiones y tiempo de espera. Mostrar tokens reales sólo cuando el cliente/proveedor los exponga. En otros casos informar bytes/caracteres y, si se estima tokenización, identificar modelo/tokenizador y marcarlo como estimación.

Astral observa su parte del flujo MCP; no necesariamente el contexto completo ni todo el consumo de un agente externo. No presentar sus ahorros locales como reducción total de la factura.

**Aceptación:** comparar el mismo conjunto de tareas con y sin contexto incremental, conservando tasa de resolución, calidad de evidencia y defectos escapados. No fijar un porcentaje comercial de ahorro antes de medirlo. Incluir tokens de entrada/salida y caché por separado cuando estén disponibles, además de cualquier llamada adicional usada para resumir.

## 11. Trabajo repetitivo que quitaría al agentic coder

| Trabajo que hoy puede repetir el agente | Automatización propuesta | Cuándo vuelve a intervenir el agente |
| --- | --- | --- |
| Descubrir comandos, puertos y configuración | Doctor y memoria operativa validada del proyecto. | Cuando hay configuración nueva o diagnósticos contradictorios. |
| Preguntar qué pestaña corresponde al ticket | Asociación explícita tarea → proyecto → pestañas. | Cuando hay ambigüedad o cambia el alcance. |
| Volver a hacer login y preparar el mismo escenario | Receta con credenciales referenciadas y fixture de desarrollo. | Si cambia el flujo o falla una precondición. |
| Repetir clicks para comprobar una corrección | Replay de prueba guardada. | Si falla una expectativa o el comportamiento cambia intencionalmente. |
| Leer toda la consola en cada paso | Deltas, grupos de errores y primer fallo relevante. | Para investigar muestras o relaciones concretas. |
| Pedir capturas tras cada acción | Captura automática en el runtime; entrega bajo demanda. | Cuando el fallo requiere interpretación visual. |
| Lanzar otra vez checks ya válidos | Registro de entradas y resultados para checks deterministas. | Si cambian entradas o no se puede demostrar validez. |
| Esperar con polling constante a un proceso | Trabajo con estado, timeout y notificación de finalización cuando el cliente lo soporte. | Al completarse, fallar o superar el límite. |
| Redactar pasos de reproducción y validación | Composición del paquete de evidencia desde ejecuciones reales. | Para explicar intención y decidir qué comunicar. |
| Recordar qué quedó pendiente al cambiar de agente | Resumen persistente de tarea, decisiones y evidencias vigentes. | Para resolver incertidumbres, no para reconstruir historial. |

**Regla para reutilizar checks:** el commit no es una clave suficiente. Incluir archivos sin commit, configuración, dependencias, comando, versión del runner y entorno. Si faltan dependencias conocidas, invalidar de forma conservadora. No cachear una prueba de un servicio mutable como garantía de su estado actual; mostrar cuándo se ejecutó y repetirla cuando la entrega lo requiera.

**Regla para esperas:** aprovechar eventos y jobs donde el protocolo/cliente lo permita. Si sólo hay polling, usar intervalos acotados y devolver estados compactos. La propuesta no implica que los clientes MCP actuales compartan un mecanismo universal de notificaciones.

## 12. MVP combinado que priorizaría ahora

La prioridad del primer ciclo se concreta con DX-13, DX-15 y DX-16 junto a DX-01/DX-02. DX-17 y DX-18 pueden incorporarse después de validar que el flujo reduce trabajo sin degradar entregas.

Flujo objetivo para una tarea real:

1. El desarrollador define la tarea y confirma criterios de aceptación.
2. Astral prepara contexto compacto, capacidades y pruebas relacionadas.
3. El agente reproduce una vez y guarda la prueba o reutiliza una existente.
4. El agente modifica el código en su editor; Astral registra qué evidencia queda desactualizada.
5. Una acción ejecuta los checks configurados y la prueba; el agente recibe el resumen y detalles de fallos bajo demanda.
6. Astral prepara el paquete de entrega con criterios, resultados y evidencia vigente.
7. El desarrollador revisa comportamiento y limitaciones antes de publicar o entregar.

**Experimento inicial:** usar un conjunto pequeño de bugfixes, cambios visuales y mejoras de rendimiento reales. Comparar el flujo habitual contra el asistido, con tareas de dificultad semejante y registrando diferencias de modelo/configuración. Medir tiempo activo, llamadas, contexto transferido, reejecuciones evitadas, revisiones solicitadas y fallos detectados después de entregar. Los resultados son exploratorios hasta disponer de una muestra suficiente.

**Condición de éxito:** menos trabajo mecánico y contexto repetido, manteniendo o mejorando la calidad y reproducibilidad de las entregas. Un agente que gasta menos tokens pero deja de comprobar criterios no representa una mejora.

## 13. Almacenamiento local: sesiones, credenciales y bookmarks

### Estado observado

| Pieza | Implementación encontrada | Alcance y límite |
| --- | --- | --- |
| Perfiles del navegador | [browser_profile.rs](../apps/desktop/src-tauri/src/commands/browser_profile.rs) | Perfil default persistente, ephemeral y project. El perfil se fija al crear la webview; cambiarlo requiere abrir otra. El módulo documenta verificación real en macOS; Windows/Linux necesitan verificación específica. |
| Cookies y datos web | Data store del motor por perfil | No necesitan un almacén de cookies paralelo en Astral. Persistencia no garantiza que el servidor mantenga válida la sesión. |
| Borrado de datos del sitio | [browser_site_data.rs](../apps/desktop/src-tauri/src/commands/browser_site_data.rs) | Opera sobre el store de la pestaña. En WebKit puede abarcar dominio registrable/subdominios o varios puertos de localhost; la UI debe explicar el alcance. |
| Secretos | [SecretStore](../crates/identity-broker/src/keystore.rs), [configuración de backends](../crates/identity-broker/Cargo.toml) | Backend del SO con `real-keystore`; alternativa en memoria para builds sin esa feature/tests. Verificar la feature efectiva en cada binario distribuido y persistencia tras reinicio. |
| Credenciales de tests | [saved_tests.rs](../apps/desktop/src-tauri/src/devmcp/saved_tests.rs) | Referencias a keychain/env/local, orígenes permitidos y escritura desde Rust. Ya es una base reutilizable. |
| Claves de proveedores | [secret.rs](../apps/desktop/src-tauri/src/commands/secret.rs) | Escritura/borrado por IPC; deliberadamente no expone un getter genérico al frontend. |
| Bookmarks | [Astral_Bookmarks.md](Astral_Bookmarks.md), [store.rs](../apps/desktop/src-tauri/src/bookmarks/store.rs) | SQLite local, carpetas, búsqueda, estrella, importación de navegadores y exportación HTML. No hay que implementarlos otra vez. |
| Passkeys del dominio UADP | `KeyStore` en `keystore.rs` | En el módulo revisado, `passkeys` y estados de registro viven en HashMaps. No equivale a un gestor persistente de passkeys para cualquier web; seguir las llamadas y probar reinicio antes de prometerlo. |

No encontré en las áreas revisadas un gestor general completo de contraseñas web con guardar/actualizar/elegir cuenta/autofill. Las credenciales de tests y las sesiones de un navegador resuelven problemas diferentes.

### Cómo trasladar el modelo de un navegador habitual

Separar cuatro clases de datos:

1. **Sesión del sitio:** cookies, IndexedDB, almacenamiento local y caché pertenecen al motor y su perfil. La contraseña guardada no sustituye a la cookie de sesión.
2. **Credencial reutilizable:** contraseña/token sensible protegido mediante el almacén del SO, con metadatos para encontrarlo y autorizar su uso.
3. **Datos personales de navegación:** bookmarks, historial y preferencias, en almacenamiento local de la app con acciones claras de exportación y borrado.
4. **Estado de trabajo:** pestañas, tarea y entorno, persistidos como referencias; no incluir secretos ni copiar todo el perfil web en cada tarea.

Como referencia, Chromium documenta protección de contraseñas dependiente del SO; en macOS describe datos cifrados en el perfil y una clave en Keychain. Eso es una alternativa de diseño, no un requisito para Astral: para el MVP reutilizaría entradas individuales en el almacén del SO antes de crear un vault cifrado propio. [Fuente: Chromium security FAQ](https://github.com/chromium/chromium/blob/main/docs/security/faq.md).

WebKit permite stores persistentes y no persistentes; eso no implica heredar automáticamente el gestor de contraseñas de Safari. [Fuente: WKWebViewConfiguration.websiteDataStore](https://developer.apple.com/documentation/webkit/wkwebviewconfiguration/websitedatastore).

WebView2 sí expone opciones de guardado de contraseñas y autofill vinculadas al perfil. Conviene decidir expresamente si se usan o se desactivan cuando Astral tenga su propio gestor, evitando dos prompts y dos fuentes de credenciales. No asumir equivalencia de esa API con WKWebView/WebKitGTK. [Fuente: CoreWebView2Profile](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2profile).

### DX-19 — Gestor local de credenciales de navegación

**Prioridad P1 · Tamaño L.** Primera entrega acotada: guardar manualmente una cuenta y rellenarla bajo acción del usuario. Captura automática del login en una segunda entrega.

**Modelo propuesto:** metadatos en SQLite (`id`, `profileId`, origen permitido, usuario/etiqueta, referencia opaca al secreto, fechas, política de uso) y secreto en un scope propio del almacén del SO. SQLite normal no cifra automáticamente los metadatos: usuario, sitio y actividad también requieren límites de acceso y una política de exportación.

**Flujo inicial:**

1. El usuario abre «Guardar cuenta» desde la barra del navegador.
2. Una UI confiable de Astral muestra el origen real y perfil obtenidos por Rust, recibe usuario/contraseña y solicita guardar.
3. Rust guarda el secreto y los metadatos sin devolverlo por un getter general.
4. En la siguiente visita, Astral ofrece cuentas compatibles y el usuario elige una.
5. Rust revalida pestaña, documento, origen y campo destino antes de rellenar. No envía el valor al modelo ni al estado global de Solid.

El valor introducido manualmente pasa por el componente de entrada confiable; no prometer que nunca existe en el frontend durante ese ingreso. Reducir su vida útil y evitar logs, persistencia y eventos genéricos. Al rellenar, el sitio receptor podrá leer su propio campo: la garantía es no divulgarlo a otros orígenes ni al agente mediante las herramientas de Astral, no hacerlo invisible a la web donde se usa.

**Guardado automático posterior:** detectar un intento de login y ofrecer guardar/actualizar. El detector no debería mandar cada pulsación al backend. La captura del candidato debe ser acotada y sujeta a consentimiento, transportarse por un canal restringido y no circular por el feed de DevTools/MCP. Una navegación o desaparición del formulario no prueba login exitoso: contemplar SPAs, MFA y rechazos antes de sustituir una contraseña anterior.

**Políticas iniciales:**

- Vinculación por perfil y origen explícito; no compartir automáticamente con todos los subdominios, puertos de localhost o proyectos.
- No autofill silencioso en iframes de otro origen, formularios ocultos o documentos que cambiaron mientras se elegía cuenta. Empezar por el frame principal; ampliar después con verificaciones específicas.
- Perfiles privados no guardan nuevas credenciales por defecto. Usar una credencial persistente desde privado debe ser una decisión explícita.
- Si el almacén del SO está bloqueado/no disponible, dar un error accionable; no caer a JSON en texto plano.
- El agente puede usar una referencia autorizada para un flujo; listar todas las cuentas personales o revelar contraseñas no forma parte del permiso ordinario de navegador.
- Mantener separados credenciales web, secretos BYOK y credenciales de tests; reutilizar la infraestructura, no mezclar sus permisos.

**Consistencia:** SQLite y el keychain no comparten una transacción. Diseñar creación/actualización/borrado con estados pendientes e idempotencia, detectar referencias rotas y reconciliar huérfanos sin borrar secretos ajenos. Revisar también concurrencia del índice `__index` del `SecretStore` antes de ampliar su uso masivo.

**Aceptación:** guardar → cerrar proceso → reabrir → elegir cuenta → rellenar; probar dos cuentas del mismo sitio, dos perfiles aislados, keychain bloqueado, cambio de origen durante autofill, contraseña actualizada y borrado. Verificar que capturas, logs e informes no expongan el secreto. Una prueba con backend en memoria no acredita persistencia del almacén real.

**Importación y backup:** empezar con entrada manual. Si se añade CSV, advertir que puede contener texto plano, no generar copias ocultas ni emitir contenido en logs, y no borrar el original del usuario automáticamente. No leer o descifrar almacenes privados de otros navegadores como ruta predeterminada. Un backup de SQLite no incluye automáticamente los secretos del SO; exportación cifrada y restauración necesitan un diseño propio posterior.

### DX-20 — Bookmarks y perfiles orientados a desarrollo

**Prioridad P1 · Tamaño M**, sobre las capacidades ya construidas.

- Vincular un bookmark opcionalmente a proyecto, entorno y tarea, sin cambiar la URL ni abrirlo bajo otro perfil silenciosamente.
- Colecciones «abrir workspace»: app local, documentación, issue y dashboard. Usar referencias a perfiles, no copiar sesiones.
- Atajos de búsqueda desde la paleta y apertura rápida en el perfil elegido.
- Importar/exportar conservando las funciones actuales; preview y resumen de duplicados antes/después de importar.
- Exponer al agente búsqueda de bookmarks del proyecto seleccionado, con alcance explícito; no darle toda la biblioteca personal por defecto.
- Añadir gestión de datos locales que distinga cookies, caché, historial, bookmarks y contraseñas. «Limpiar caché» no debe borrar cuentas guardadas.

**Cuidado de migración:** hoy los bookmarks son globales y tienen IDs/raíces estables. Añadir asociaciones opcionales sin perder importaciones ni romper exportación HTML; documentar que los metadatos de tarea/perfil pueden necesitar un formato Astral adicional.

**Aceptación:** importar una biblioteca, asociar una carpeta a un proyecto, abrirla en su perfil, reiniciar y recuperar todo; borrar un perfil muestra qué vínculos quedan sin destino y permite reasignarlos sin eliminar los bookmarks.

## 14. Por qué desaparece el contenido al poner componentes encima del explorador

### Diagnóstico del código actual

La aplicación mezcla dos árboles de composición:

```text
Ventana del sistema
├─ Webview principal: Solid, canvas, paneles y popovers HTML
└─ Webviews hijas nativas: páginas externas, encima del DOM principal
```

En esta disposición, un `z-index` alto sólo reordena elementos dentro de la webview principal. No eleva un elemento HTML por encima de otra vista nativa. Un `Portal` de Solid, `position: fixed` o un `<dialog>` dentro de ese DOM tampoco cambia por sí mismo el orden entre vistas nativas.

La desaparición tiene un recorrido explícito:

1. [`browser.rs`](../apps/desktop/src-tauri/src/commands/browser.rs) crea cada página con `Window::add_child`.
2. [`BrowserPanelBody.tsx`](../apps/desktop/src/components/browser/BrowserPanelBody.tsx) mide un placeholder HTML y mueve la vista nativa a ese rectángulo.
3. `isOccludedBySiblingPanel()` devuelve true si cualquier panel superior cruza ese rectángulo; `syncBounds()` llama a `hideWebview()` y abandona la actualización.
4. [`native-occlusion.ts`](../apps/desktop/src/store/native-occlusion.ts) registra menús/dialogs flotantes. Si intersectan, `hideUnderPopup()` también oculta la vista completa.
5. `browser_tab_hide` la mueve fuera de pantalla. **No la destruye ni acredita que se pause su JavaScript, red o audio.** El texto «Preview paused» describe la representación visual, no una suspensión completa del sitio.

**Desde #166 (solo macOS)** los pasos 3 y 4 ya no ocultan nada: [`native-layers.ts`](../apps/desktop/src/store/native-layers.ts) manda a Rust (`browser_layer_sync`, [`browser_layers.rs`](../apps/desktop/src-tauri/src/commands/browser_layers.rs)), como mucho una vez por frame, el orden del lienzo y los rectángulos HTML que deben verse encima de cada panel (el panel entero de cada uno que está delante y los popups que lo cruzan). Rust reordena las `WKWebView` entre sí (`sortSubviewsUsingFunction:context:`, que no quita la vista de su padre y no pierde el foco) y pone a cada una una máscara `CAShapeLayer` par-impar: la vista menos esos rectángulos, unidos antes en rectángulos disjuntos. Un `hitTest:` añadido a la clase de wry hace que un clic en un hueco llegue al HTML de debajo. La página de detrás sigue viva (`visibilityState` visible, `requestAnimationFrame` y temporizadores siguen). Windows y Linux responden `masks: false` en `browser_layer_caps` y siguen con el marcador; candidatos: `SetWindowRgn` sobre la HWND hija de WebView2 y una región en la `GdkWindow` de WebKitGTK, sin probar (no verificado en Windows).

Hay además ocultamiento por bloqueadores globales y por recorte horizontal con sidebars. Por tanto, no todos los casos proceden del mismo popup. Quitar el detector deja visible la página pero vuelve a tapar el menú; no soluciona la composición.

En Linux ya existe un adaptador específico, [`linux_panels.rs`](../apps/desktop/src-tauri/src/linux_panels.rs), que organiza `GtkOverlay`/`GtkFixed` y gestiona posición/stacking. Conviene extender esa capa conscientemente, en vez de duplicar lógica sólo en Solid.

### Alternativas y límites

| Alternativa | ¿La página permanece visible? | ¿Sigue siendo interactiva? | Evaluación |
| --- | --- | --- | --- |
| Panel acoplado fuera del área de la página | Sí, en un viewport más pequeño | Sí | Mejor solución inmediata para DevTools, chat y paneles de tarea. Ya hay precedente con el drawer. |
| Recolocar popup donde no se solape | Sí, si hay espacio | Sí | El proyecto ya tiene `placePopup`; útil, pero no resuelve un canvas lleno. |
| Captura estática antes de ocultar | Se ve una imagen, no contenido vivo | No sobre esa imagen | Fallback visual explícito; no satisface el requisito de superposición viva y falla para vídeo/contenido protegido o cambiante. |
| Popup nativo o superficie de UI nativa encima | Sí, salvo su área cubierta | Sí fuera del popup; validar foco | Propuesta preferida para menús, selector de cuentas y popovers. Requiere adaptación por plataforma. |
| Composición nativa de todos los paneles | Sí, con oclusión parcial real | Potencialmente, según hit-testing | Solución estructural para el canvas flotante; coste alto y prueba técnica previa. |
| Un iframe en el DOM principal | Sólo en páginas que permiten embedding | Limitada por políticas/origen | No es sustituto general de un navegador externo. |
| Renderizar el navegador a textura | Posible con un motor preparado para ello | Exige redirigir input, accesibilidad y más | Cambio de arquitectura, no parche de UI. No asumir que Wry lo ofrece. |

Una superficie transparente no es automáticamente transparente a los clics. `pointer-events: none` en HTML tampoco garantiza que el SO entregue el input a la webview nativa inferior. Ese hit-testing debe resolverse o evitarse con superficies del tamaño del popup.

### DX-21 — Capa de overlays nativos para el navegador

**Prioridad P0 técnico · Tamaño L**, con un prototipo pequeño antes de comprometer una solución multiplataforma.

**Primera prueba en macOS:** mostrar el popover de un bookmark encima de una página con contador animado, manteniendo la webview en su posición y tamaño. Probar una vista/panel nativo acotado al popup y ordenado sobre la página. AppKit ofrece ordenación de subviews, pero que exista esa API no resuelve automáticamente integración con Wry, foco y ciclo de vida. [Fuente: NSView.addSubview](https://developer.apple.com/documentation/appkit/nsview/addsubview(_:)).

**Contrato propuesto:** `NativeOverlayHost` recibe tipo, ancla, tamaño, ownerTabId y datos mínimos; Rust administra creación, posición, orden, cierre y foco. El contenido de la UI proviene de recursos locales confiables. No ejecutar HTML suministrado por la página en una superficie privilegiada. Si requiere una webview propia, capabilities mínimas por etiqueta y comandos validados en Rust; no copiar toda la autoridad de la ventana principal.

**Orden de implementación:**

1. Instrumentar motivos de ocultamiento (`popup`, `sibling`, `sidebar`, `global`, `minimized`) y registrar llamadas de posicionamiento sin contenido privado.
2. Prototipo de un popup con página animada, inputs y scroll. Verificar orden nativo, no sólo apariencia en una captura.
3. Introducir el host detrás de una capacidad por plataforma y migrar un solo menú.
4. Para overlays que ya gestione ese host, dejar de registrarlos como oclusores HTML. Conservar fallback para los demás; nunca desactivar globalmente el watcher antes de migrarlos.
5. Migrar estrella/bookmarks, selección de cuentas y menús del navegador. Un tooltip debe usar espacio libre o una superficie apropiada; simplemente excluirlo del watcher no lo vuelve visible encima de la página.
6. Estudiar por separado paneles completos superpuestos: requieren composición de paneles, no sólo un host de popups.

**Plataformas:**

- **macOS:** jerarquía NSView/WKWebView o panel nativo asociado; comparar clipping, esquinas, foco y comportamiento en Spaces/fullscreen. Evitar un `alwaysOnTop` global que flote por encima de otras aplicaciones.
- **Windows:** evaluar ventanas hijas/popup y, si hace falta composición avanzada, WebView2 CompositionController. Esa API es una posibilidad del motor, no una feature ya integrada en Astral/Wry. [Fuente: WebView2 APIs](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/overview-features-apis).
- **Linux:** aprovechar el host GTK existente; validar stacking/input y popups en X11 y Wayland, sin asumir coordenadas globales manipulables igual en ambos. Wry documenta `build_gtk`/`gtk::Fixed` para child webviews en ambos sistemas. [Fuente: Wry WebViewBuilder](https://docs.rs/wry/latest/wry/struct.WebViewBuilder.html).

**Versiones:** el checkout analizado fija Tauri 2.12.5 y Wry 0.57.1 en Cargo.lock. Las páginas `latest` pueden describir versiones posteriores; comprobar APIs contra esas versiones y bindings locales antes de implementar. Transparencia, recorte y orden nativo deben validarse individualmente.

### Composición de paneles flotantes: decisión adicional

Para un panel de tareas grande encima de una página, un host de menús no basta. Elegir entre:

- **Layout acoplado:** redistribuir el canvas para que ambos tengan área propia. Menor coste y experiencia consistente, pero no es superposición.
- **Superficies nativas por panel/capa:** cada panel que deba cubrir páginas se dibuja en una superficie nativa ordenable; los paneles comparten estado por mensajes/versiones. Permite oclusión parcial real, pero añade ciclo de vida, foco, accesibilidad y coste de render.
- **Shell transparente sobre las páginas:** posible línea de investigación; requiere regiones de input y huecos reales. No basta volver transparente toda la webview principal: podría interceptar todos los clics o tapar visualmente las páginas con su fondo.

Mi elección sería layout acoplado para trabajo sostenido y overlays nativos acotados para interacciones breves. Si la superposición libre de cualquier componente es un requisito esencial de Astral, tratar la composición de superficies como una iniciativa propia, no como un ajuste CSS.

### Verificación de aceptación del problema visual

- Abrir un bookmark popup encima de una web con contador: el contador sigue avanzando y la página no se mueve fuera de pantalla ni se sustituye por imagen.
- El menú recibe clics; fuera de él se puede interactuar con la página conforme a su modalidad. Escape cierra y restaura foco.
- La página no se recarga, no cambia viewport sólo por abrir un menú y conserva formulario/scroll.
- Probar dos páginas superpuestas y un panel HTML encima: sólo queda cubierta el área que realmente ocupa la superficie superior, si esa modalidad se declara soportada.
- Probar resize, drag, distintos factores de escala, cambio de monitor, minimizar/restaurar y fullscreen.
- Verificar vídeo/audio, OAuth popups, IME, selección de texto y accesibilidad. No confundir ventana visible con comportamiento correcto.
- Pruebas de geometría/jsdom siguen siendo útiles, pero no demuestran composición nativa. La aceptación exige ejecutar el prototipo en cada plataforma soportada.

**Resultado de este análisis:** los perfiles, bookmarks y credenciales técnicas ya aportan gran parte del almacenamiento base. Los nuevos trabajos son el gestor de cuentas para navegación, la experiencia integrada de datos locales y una capa nativa de overlays. No se ha implementado ni validado en runtime esa capa en esta revisión.
