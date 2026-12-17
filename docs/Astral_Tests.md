# Pruebas reproducibles en Astral (#32)

> Visión general del modo Desarrollador (conectar un agente, permisos,
> DevTools, test runs, modo Browse del chat, plugins):
> [Astral_Developer.md](Astral_Developer.md).

Una **prueba guardada** es un script de `run_script` (con `astral.test` /
`astral.step` / `astral.expect`) más unos metadatos: nombre, ticket, entorno,
credenciales que usa, modo de grabación, autor y fechas. Cualquier agente la
puede repetir (`test_run`) y el dueño del ticket la puede **ver ejecutarse**:
el agente llama a `test_open_in_astral`, Astral abre el panel de Pruebas con la
prueba cargada y en pausa, y el usuario pulsa **▶ Play** (cámara lenta, pausa y
paso a paso). Por defecto el agente no inicia esa ejecución: Play es también el
control de seguridad.

**Excepción: Play iniciado por un agente.** Para demos, grabaciones y revisiones
en vivo, `test_open_in_astral({id, play: true, slowMoMs?})` (por defecto
`slowMoMs` 600) abre el panel y además arranca la ejecución exactamente como si
el usuario hubiera pulsado ▶ Play: pestaña visible, pasos en vivo, cámara lenta,
credenciales tecleadas de forma nativa desde el llavero e informe al final. No
amplía lo que un agente ya podía hacer —con el grupo Pruebas activo ya podía
ejecutar cualquier prueba guardada con `test_run`— y se limita así:

- exige el mismo permiso que `test_run` (Desarrollador con scripts y el grupo
  Pruebas activos);
- sólo para pruebas **guardadas en un proyecto conocido** (`.astral/tests/` de
  una raíz del cliente o de una carpeta añadida por el usuario), nunca
  temporales;
- no si esa prueba ya se está ejecutando;
- la ejecución pertenece a la sesión del agente: el log de auditoría registra
  `test_play` (con `via: test_open_in_astral:<runId>`) y cada acción con el
  nombre del cliente, el `report.json` lleva ese cliente, y el panel muestra
  «Iniciada por <cliente>». El usuario conserva Pausa, Paso y Detener.

Código: `crates/astral-mcp/src/{project,saved,savedexec,prompts}.rs` (motor) y
`apps/desktop/src-tauri/src/devmcp/saved_tests.rs` (comandos Tauri, contrato TS).

## Dónde se guardan

| Tipo | Ruta | Vida |
|---|---|---|
| De proyecto | `<proyecto>/.astral/tests/<id>.astral.js` | Versionada con el repo |
| Temporal | `<data_dir>/astral/tests/<id>.astral.js` | Caduca (`ttlDays`, por defecto 7, máx. 90); se borra al arrancar Astral |

`<data_dir>` es `~/Library/Application Support` en macOS, `%APPDATA%` en
Windows y `$XDG_DATA_HOME` (`~/.local/share`) en Linux. El `id` es el slug del
nombre (`[a-z0-9-]`), único entre las pruebas del proyecto y las temporales.

El archivo es un script normal con los metadatos en un comentario inicial:

```js
/* astral-test {"version":1,"id":"login-demo","name":"Login demo","ticket":"Perseusoft/astral#31","env":"local","credentials":["devlab.demo"],"record":"actions","author":"agent","client":"claude-code","createdAt":1793800000000,"updatedAt":1793800000000,"temporary":false} */
return await astral.test('Login demo', async () => {
  await astral.step('Open the login page', () => astral.navigate({url: astral.url('/login')}));
  await astral.step('Sign in', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Email'}, credential: 'devlab.demo', field: 'username'});
    await astral.fill({locator: {role: 'textbox', name: 'Password', exact: true}, credential: 'devlab.demo', field: 'password'});
    await astral.click({locator: {role: 'button', name: 'Sign in'}});
    await astral.expect.url('/account');
  });
}, {record: 'actions'});
```

**Idioma**: el nombre de la prueba, los pasos, las capturas y las
expectativas se escriben siempre en inglés, sea cual sea el idioma del usuario,
del ticket o de la página (sólo los localizadores conservan el texto de la
página, p. ej. `name: 'Iniciar sesión'`). Lo mismo vale para todo lo que genera
Astral sobre una ejecución: `report.html` (`lang="en"`), `report.json`, el
resumen en markdown, las leyendas de las acciones (`click «…»`), las notas, los
mensajes de progreso y las descripciones de las herramientas MCP y del prompt
`create-test-for-ticket`. Los nombres de las capturas son `NN-stepK-….png`
(`NN-test-….png` fuera de un paso). La interfaz de la app sigue en es/en.

Las temporales guardan además `expiresAt` y `projectRoot` (el proyecto cuyos
entornos y credenciales usan). Si el script no llama a `astral.test`, al
ejecutarlo se envuelve entero en una prueba con el nombre guardado.

Cada ejecución deja su carpeta en `<data_dir>/astral/test-runs/<runId>/`
(como en #31) y su `report.json` lleva `testId`, `ticket`, `env` y `stopped`.

## Proyecto

Astral sólo lee carpetas de confianza:

1. Las **roots** del cliente MCP (`roots/list`, p. ej. el directorio de trabajo
   de Claude Code) que contienen `.astral/` o un repositorio git.
2. Las carpetas que el usuario añade en Astral (Ajustes → Desarrollador →
   Proyectos; se guardan en `<data_dir>/astral/projects.json`).

De un proyecto sólo se lee su carpeta `.astral/` (que debe ser una carpeta real,
nunca un enlace simbólico) y sus `.gitignore`. Una prueba temporal cuyo
proyecto ya no está en esa lista no se ejecuta.

## `.astral/config.json`

```json
{
  "project": "devlab",
  "envs": {
    "local":   { "baseUrl": "http://127.0.0.1:4555" },
    "staging": { "baseUrl": "https://staging.devlab.test" },
    "prod":    { "baseUrl": "https://devlab.test", "protected": true }
  },
  "defaultEnv": "local",
  "collections": {
    "smoke": { "name": "Smoke", "tests": ["login-demo", "home-loads"] }
  },
  "credentials": {
    "devlab.demo": {
      "username": "demo@devlab.test",
      "password": { "local": "devlab.demo.password" },
      "otpSecret": { "keychain": "devlab.demo.otp" },
      "fields": { "company": "ACME", "pin": { "env": "ASTRAL_TEST_DEVLAB_PIN" } }
    }
  }
}
```

| Clave | Tipo | Notas |
|---|---|---|
| `project` | string | Nombre visible (si falta, el de la carpeta) |
| `envs` | `{ "<nombre>": { "baseUrl": "http(s)://…", "protected"?: boolean } }` | Sin usuario ni contraseña en la URL. `protected` (por defecto `false`): sólo pruebas `readOnly` (ver «Colecciones y entornos protegidos») |
| `defaultEnv` | string | Debe existir en `envs`; si falta se usa el primero (orden alfabético) |
| `collections` | `{ "<id>": { "name": string, "tests": string[], "viewports"?: Viewport[], "layoutCheck"?: boolean } }` | Opcional. `tests` son ids de pruebas guardadas, en orden de ejecución; un id que no existe en `.astral/tests/` es un error. `viewports` y `layoutCheck`: ver «Viewports y validador de layout» |
| `tests` | `{ "<id de prueba>": { "viewports"?: Viewport[], "layoutCheck"?: boolean } }` | Opcional (#39). Ajustes por prueba sin tocar su cabecera; el id debe existir en `.astral/tests/` |
| `services` | `{ "<puerto>": { "health"?: "/ruta" } }` | Opcional (#172). Ruta que la comprobación HTTP de `services_list` y del panel «Servicios locales» pide en ese puerto en lugar de `/`. Empieza por una sola `/`, sin esquema ni host ni espacios, hasta 200 caracteres; si no, la entrada se descarta con un aviso (no impide cargar la configuración). Se leen las raíces de los agentes conectados y gana la primera que fija el puerto |
| `vars` | `{ "<nombre>": texto \| SecretRef }` | Opcional (#173). Variables `{{nombre}}` de las peticiones guardadas, para todo el proyecto. Nombres de 1 a 64 letras, dígitos, `.`, `_`, `-`. Un nombre que parece un secreto (`token`, `password`, `apiKey`, …) con un valor en texto plano es un error. `baseUrl`, `env` y los nombres con `$` son variables propias de la ejecución y no se pueden definir: Astral y los agentes se niegan a escribirlas, y un archivo que ya las tenga sigue cargando, pero esa variable se ignora y sale un aviso |
| `envs.<n>.vars` | igual que `vars` | Opcional (#173). Variables de un entorno; ganan a las del proyecto y pierden contra las `vars` de la propia ejecución |
| `layout` | `{ "ignore"?: string[], "thresholds"?: {…} }` | Opcional (#39). Selectores que el validador ignora y umbrales del proyecto |
| `credentials` | `{ "<nombre>": Credencial }` | Nombres: letras, dígitos, `.`, `_`, `-` |

**Credencial**: `username?: string`, `password?: SecretRef`,
`otpSecret?: SecretRef` (semilla TOTP en base32), `fields?: Record<string, string | SecretRef>`.

**SecretRef** (exactamente una clave):

| Forma | Dónde está el valor | Quién lo escribe |
|---|---|---|
| `{ "keychain": "<id>" }` | Llavero del sistema, ámbito `astral-test`, clave `<id de carpeta>:<id>` | Sólo la UI de Astral (`astral_secret_set`) |
| `{ "env": "ASTRAL_TEST_<NOMBRE>" }` | Variable de entorno del proceso de Astral | Quien arranca Astral |
| `{ "local": "<clave>" }` | `.astral/secrets.local.json` (`{"<clave>": "<valor>"}`), permisos 0600 | La UI de Astral o el desarrollador |

Reglas:

- **Un secreto en texto plano es un error**: `password` u `otpSecret` como
  string, un `fields` con nombre de secreto (password, token, pin, key, …) como
  string, o una clave desconocida dentro de una credencial (podría ser una
  contraseña mal escrita). El mensaje dice dónde ponerlo y nunca repite el valor.
- `env` sólo acepta variables que empiezan por `ASTRAL_TEST_`, para que un
  config no pueda apuntar a otras variables del usuario.
- `.astral/secrets.local.json` **debe estar en `.gitignore`**. Astral pregunta
  a git (`git check-ignore --no-index`, que incluye el excludes global) y, si git
  no puede responder, lee `.gitignore`, `.astral/.gitignore` y
  `.git/info/exclude`. Astral **se niega a crearlo** si no está ignorado y
  **avisa** (en la UI y en `astral_project_info`) si ya existe sin estarlo.
- Un secreto del llavero se guarda junto con los orígenes de los entornos del
  proyecto en ese momento y **sólo se escribe en esos orígenes**, aunque luego
  alguien edite `config.json`. Es la única fuente atada a lo que el usuario
  aprobó: `env` y `local` confían en el `config.json` del repo, que un agente
  puede editar (y `secrets.local.json` está en disco, a su alcance). Para
  credenciales sensibles, usa `keychain`.

## API del script

| Función | Devuelve |
|---|---|
| `astral.env()` | `{name, baseUrl}` del entorno de la ejecución |
| `astral.url(path)` | `baseUrl` + `path` (una URL absoluta se devuelve tal cual) |
| `astral.credential(nombre)` | `{name, username?, fields}` — nunca un secreto |
| `astral.fill({tabId?, locator \| ref, credential, field?})` | `{typed: true, masked: true, credential, field, …}` |
| `astral.fill({tabId?, locator \| ref, fromEval})` | `{typed: true, masked: true, …}`: escribe un valor calculado en la página, que no vuelve al script (#139) |
| `astral.fetch(url, init?)` | `{status, ok, headers, body, …}`: petición del mismo origen con la sesión de la pestaña, registrada en Network (#138) |
| `astral.request(id \| {from}, {env?, scenario?, vars?, repeat?, expect?})` | `{status, ok, ms, size, headers, body, expects, headline, runId, …}`: una petición guardada (o un curl, sin guardarla) enviada por Astral, sin cookies, siempre depurada (#173) |

`astral.type` acepta lo mismo. `field` por defecto es `"password"`; también
`"username"`, `"otp"` (el código TOTP actual, calculado de `otpSecret`) o una
clave de `fields`. La semilla `otpSecret` nunca se escribe.

Rust resuelve el valor y lo teclea con eventos nativos. El valor **nunca entra
en QuickJS** ni en los resultados MCP, el log de auditoría, los mensajes de
progreso, los eventos de la app o los informes (se muestra `••••••` y se
enmascara donde aparezca). Se rechaza:

- si la pestaña no está en el origen del entorno (se comprueba con la URL de
  WebKit antes de enfocar y otra vez justo antes de teclear);
- si el entorno no es uno de `config.json` (un `env` con URL suelta no sirve
  para secretos);
- un secreto del llavero en un origen distinto de los que se guardaron con él;
- un secreto en un campo que no es sensible (contraseña, `one-time-code`,
  `cc-*`), porque desde otro campo se podría leer después con `snapshot`.

El interruptor «campos de contraseña» de Desarrollador sigue impidiendo que un
agente escriba su propio texto en un campo de contraseña; no afecta a las
credenciales configuradas.

`run_script` acepta `project` y `env` para usar todo esto fuera de una prueba
guardada (por defecto: el primer proyecto y su `defaultEnv`).

`astral.fetch` y `fromEval` (reglas y límites en
[Astral_Developer.md](Astral_Developer.md#3c-peticiones-desde-la-página-y-valores-sin-pasar-por-el-modelo-138-139))
cuentan como acciones: en un entorno protegido `astral.fetch` sólo envía `GET` y
`HEAD` desde pruebas `readOnly` aprobadas, y `fromEval` sigue las mismas reglas que
`type`. Las credenciales **no** se pueden usar en cabeceras de `astral.fetch`
(no existe esa vía: se escriben en campos), y un valor de `fromEval` se trata como
un secreto en el informe (`••••••`).

## Peticiones guardadas: formato y evidencia (#173)

**Compatibilidad con Astral 0.2.13 (#212).** Una petición con `scenarios` o dentro de carpetas anidadas (hasta 3 niveles) solo la leen las versiones 0.2.14 o posteriores: la 0.2.13 rechaza un archivo con claves que no conoce. Astral nunca escribe `scenarios` cuando está vacío, así que las peticiones sin escenarios siguen siendo legibles por la 0.2.13. Si el repositorio lo comparten varias personas o un CI, todos necesitan la 0.2.14 antes de que alguien guarde escenarios o anide carpetas.

`astral.request` (grupos `script` y `requests`) envía una petición guardada en `.astral/requests/` desde una prueba o un `run_script`, y comprueba la respuesta con `expect` o con las aserciones del archivo. Toma por defecto la carpeta del proyecto y el entorno de la prueba, y **nunca pregunta**: una escritura en un entorno protegido, o a un puerto de loopback que ningún proyecto declara, se rechaza. Los secretos (`vars` con referencia `keychain`, `env` o `local`) se envían pero no entran en QuickJS, en el informe ni en la evidencia. `ok` es `true` si respondió, se cumplen todas las aserciones y no hubo fallos.

```js
const r = await astral.request('orders/create-order', {env: 'local', repeat: 5, expect: {status: 201, maxMs: 800}});
if (!r.ok) throw new Error(r.headline);
```

El formato del archivo, las variables y los secretos, los destinos permitidos, los entornos protegidos, los tiempos, la evidencia (`<proyecto>/.astral/exports/requests/<runId>/evidence.md`) y las herramientas `request_*` están en [Astral_Developer.md](Astral_Developer.md), sección 3i.

### Escenarios que mantiene un agente (#212)

Cualquier agente MCP, tenga o no acceso a archivos, puede leer una petición guardada entera y mantener sus escenarios sin reescribir el resto:

- `request_get({id, project?})` devuelve la petición completa (método, URL, `query`, cabeceras, cuerpo, `expect`, transporte, notas, ticket y cada escenario con todos sus campos) como datos dentro del bloque de contenido no fiable; el pie solo lleva recuentos. Un valor que parezca una credencial literal (solo puede estar si se editó el archivo a mano) se muestra como `[redacted]`. No se puede llamar desde `run_script`.
- `request_scenario({id, action: add | update | rename | delete, name, scenario?, newName?, project?})` lee el archivo, cambia solo el array `scenarios` y lo escribe de forma atómica. `update` fusiona los campos dados; un campo a `null` quita ese override y el escenario vuelve a heredar el de la petición. Valen los mismos límites y la misma negativa a credenciales literales que en `request_save` (nombre de 1 a 80 caracteres, 50 como máximo, nunca `Default`, sin duplicados ignorando mayúsculas). Si el archivo cambió desde que se leyó (lo editaste en el panel o a mano, o lo cambió otro agente), la llamada falla y no escribe nada: se vuelve a leer con `request_get` y se repite. `delete` pide tu aprobación en un diálogo nativo de Astral. No se puede llamar desde `run_script`.
- `request_save` con `replace: true` sobre un id que ya existe también pide aprobación en un diálogo nativo (el de un borrado, nombrando el id); si lo rechazas, se cierra o no hay respuesta en 60 s, no se escribe nada. Crear una petición nueva no abre ningún diálogo.

Un escenario es una variante de la misma petición (mismo método y URL): cuerpo válido, duplicado, campo obligatorio ausente que da 400, sin autenticación que da 401. Otro método u otro endpoint es una petición aparte, y un flujo de varias peticiones es una colección. Lo que el agente guarda se ve y se ejecuta a mano en el panel Requests.

Límite conocido: el panel Requests no vigila el disco. Un cambio hecho por un agente aparece cuando se vuelve a elegir el proyecto, tras una acción del propio panel o cuando la ventana recupera el foco: entonces relee la lista y la petición abierta, y conserva las ediciones sin guardar.

## Colecciones y entornos protegidos (#36)

Flujo al estilo Postman sobre las pruebas guardadas del repositorio.

### Reglas (compartidas por todos los ejecutores)

Viven en `crates/astral-mcp/src/project.rs` como funciones públicas, para que
el ejecutor sin interfaz (CLI, #37) use exactamente las mismas:

| Función | Qué hace |
|---|---|
| `parse_config` | Lee `collections` (ids `[A-Za-z0-9._-]`, `name` no vacío, `tests` ids de prueba sin repetir) y `envs.<n>.protected` (booleano) |
| `validate_collections(cfg, ids)` / `check_collections(cfg, root)` | Error si una colección nombra una prueba que no está en `.astral/tests/` |
| `load_config_checked(root)` | `load_config` + `check_collections` (la carga estricta) |
| `check_protected(cfg, env, testId, readOnly)` | En un entorno protegido sólo pasan las pruebas `readOnly`; si no, error en inglés que nombra la prueba y el entorno |
| `ProjectConfig::is_protected(env)` | Protegido por nombre **o por host**: una URL suelta en el mismo host que un entorno protegido también lo está, con cualquier esquema o puerto (#115) |
| `save_envs(root, envs, defaultEnv)` | Reescribe `envs` (ver «Editor de entornos») |

**Protección por host y Public Suffix List** (#115, #118): la protección es una
regla de denegación y se compara de forma **laxa**: el mismo *host* normalizado
(minúsculas, puntos finales quitados, IDN como punycode, IPv6 sin corchetes),
con **cualquier esquema y cualquier puerto**. Un entorno protegido
`https://app.example.com` cubre también `http://app.example.com` y
`https://app.example.com:8443`, pero **no** `https://staging.example.com`:
varios entornos en un mismo dominio son lo habitual y cada uno se protege por
separado. Las **credenciales siguen siendo estrictas**: un secreto sólo se
escribe en el origen exacto en que se guardó. Los datos de sitio y las
sesiones (`web_session.rs`, `browser_site_data.rs`) usan la comprobación de
sufijo público de la Public Suffix List (`is_public_suffix`): un sufijo público
(`co.uk`, `github.io`, sección privada incluida) nunca es «el padre» de un
dominio, así que `a.github.io` no recibe los datos de `github.io`. El dominio
registrable (`registrable_domain`, `same_site`) es interno y nunca decide
credenciales. El código está en `crates/astral-mcp/src/site.rs` (`same_host`,
`is_public_suffix`, y los internos `registrable_domain`, `same_site`).

*Licencias.* La lista la usa el crate `psl` (licencia MIT o Apache-2.0, a
elección) con la lista compilada dentro del binario: no se descarga nada en
ejecución, y se actualiza subiendo la versión del crate (que lo publica con la
lista al día). Los datos de la lista son de [publicsuffix.org](https://publicsuffix.org/)
bajo licencia **MPL-2.0**; Astral no modifica la lista. Si la lista cambia
después de publicar una versión, la app sigue con la anterior hasta la
siguiente.

**Cómo se compara el origen** (#97, #98): el origen es `esquema://host[:puerto]`
con el host en minúsculas, un punto final del host quitado
(`https://app.example.com./` es `https://app.example.com`) y el puerto por
defecto (443 en https, 80 en http) igual a ningún puerto. Una dirección IP
**no** se trata como el mismo origen que el nombre de host del mismo servidor:
para proteger un servidor, configura en `envs` el origen con el que se accede a
él. Además, un `test_run` (o una prueba de una colección) con `tabId` lee la URL
actual de esa pestaña al empezar y aplica a su origen las mismas reglas que a un
entorno: una prueba que no sea `readOnly` se rechaza si la pestaña está en un
origen protegido, aunque el entorno elegido no lo sea, y una prueba con
traducciones `names` (`--lang`) también se rechaza aunque sea `readOnly`. El
origen se calcula con la URL ya analizada (se ignoran usuario, ruta y el
envoltorio `blob:`). Falla cerrado: si la URL de la pestaña no se puede analizar
o su origen es opaco (`data:`, `file:`, vacía), una prueba que no sea `readOnly`
(o con `names`) se rechaza; sólo `about:blank` pasa. La comprobación se hace al
empezar la ejecución **y se repite durante ella** (#115 F4). Qué se garantiza:

- **Antes** de cada acción sobre la página (`navigate`, `click`, `type`, `select`,
  `press_key`, `evaluate`, `wait_for`, `batch`, etc.), justo antes de enviarla a
  la página, se lee la URL de la pestaña y se le aplican las reglas de arriba.
  En un `batch` se comprueba **antes de cada paso**, no sólo del lote: un lote
  que navega a un host protegido y actúa allí se detiene antes de la navegación.
- Un `navigate` u `open_tab` se comprueba **por su destino** antes de cargarlo
  (un host sin esquema, `prod.example.com`, se normaliza como lo hace la
  herramienta, con `https://`).
- **Después** de cada acción, tenga éxito o falle (un `navigate` que da error
  tras mover la pestaña cuenta), se vuelve a leer la URL (de la pestaña nueva en
  `open_tab`) y también la `url` que devuelve el resultado si la hay; así una
  redirección, el `astral.navigate` de la propia prueba o una navegación
  concurrente detienen la ejecución antes de cualquier otra acción, y también si
  ocurre en la última llamada de la prueba. Al terminar la prueba se lee una vez
  más, por si la última llamada se agotó el tiempo.
- Una prueba `readOnly` aprobada no se ve afectada, salvo por la regla de `names`.
  Falla cerrado: un origen opaco, desconocido o una pestaña cuya URL no se puede
  leer a mitad de la ejecución detiene una prueba que no sea `readOnly`.
- El primer rechazo se recuerda: si el script captura el error, las acciones
  siguientes se rechazan igual y la prueba, **todas las ejecuciones del script** y
  el propio script terminan como fallidos, con el motivo del rechazo, aunque el
  script devuelva con normalidad.
- Coste: una lectura de la lista de pestañas por acción, sin llamadas extra a la
  página.

Qué **no** se garantiza: la guarda comprueba **en qué página está la pestaña**,
no lo que la página hace. Las peticiones que una página o un `evaluate` hacen a un
host protegido (`fetch`, el envío de un formulario `POST`, una imagen) no se
comprueban. La URL que lee la lista de pestañas puede ir por detrás durante una
navegación aún no confirmada: una redirección se ve en la siguiente lectura, y
queda una ventana de aproximadamente un viaje de IPC entre la comprobación previa
y la acción (una navegación concurrente en ese intervalo no se detiene hasta la
comprobación posterior). Una pestaña que `open_tab` abre en un host protegido
queda abierta aunque la ejecución se detenga. En
una colección se repite antes de cada prueba, porque cada una empieza donde
terminó la anterior; si se rechaza, esa prueba falla y no se abre una pestaña
nueva (sólo una pestaña cerrada se sustituye por otra).

`load_config` sigue siendo tolerante (una prueba suelta se puede ejecutar
aunque una colección esté rota); `astral_project_info` y el panel muestran el
error de la colección.

### `readOnly`

La cabecera de la prueba gana `"readOnly": true|false` (por defecto `false`):
la prueba no cambia nada en el servidor (no registra, no compra, no edita) y
por eso puede ejecutarse en producción. Se marca con
`test_save({…, readOnly: true})`.

La marca de la cabecera es sólo una **declaración**: no basta para pasar un
entorno protegido. `SavedTest` (`tests_list`) trae `readOnlyDeclared` (la
cabecera la declara), `readOnlyApproved` (una persona aprobó esta versión) y
`readOnly`, que es verdadero sólo si ambas se cumplen y es lo que Rust
comprueba al ejecutar.

**Dónde vive la aprobación.** En la app y por MCP, la aprobación no está en la
cabecera: es una huella (SHA-256) del script y de la cabecera de la prueba,
guardada en un archivo privado de la carpeta de datos de Astral
(`readonly-approvals.json`), fuera del proyecto, ligada al proyecto y al id de
la prueba. Si el script o la cabecera cambian después de aprobar, o un agente
vuelve a guardar la prueba, deja de estar aprobada hasta que una persona la
apruebe otra vez. Escribir `readOnlyApproved: true` o `author: "human"` en la
cabecera no desbloquea nada en la app ni por MCP. El diálogo de aprobación
vuelve a comprobar la prueba cuando la persona responde y se niega si cambió
mientras tanto.

**`astral-test` es distinto**: el ejecutor sin interfaz sigue confiando en la
cabecera (`readOnly` con `readOnlyApproved` o `author: human`), porque en CI el
repositorio es la fuente de verdad y no hay carpeta de datos de la app. Por eso
un cambio bajo `.astral/` necesita revisión de código.

**Cambio incompatible**: una prueba escrita a mano con `readOnly: true` deja de
correr en un entorno protegido desde la app o por MCP hasta que se apruebe en el
panel de Pruebas, y otra vez tras cada edición. Esto incluye las que en 0.2.1
corrían ahí con `author: "human"` o `readOnlyApproved`; `astral-test` no
cambia.

**Límite conocido**: el archivo de aprobaciones vive en la carpeta de datos del
usuario y cualquier programa que corra como ese usuario puede escribirlo. Protege
frente a un agente confinado al proyecto, no frente a uno con acceso a toda la
carpeta personal.

La aprobación es sobre lo que viste: la fila envía su `contentHash` como
`seenHash` a `tests_approve_read_only`, y Rust se niega si el archivo cambió
desde que se abrió la fila («the test changed since you opened it»). El panel
muestra un aviso en línea y recarga esa prueba.

En el panel de Pruebas, una prueba que declara `readOnly` sin aprobar ofrece
**Aprobar como solo lectura** (`tests_approve_read_only`: Rust muestra un
diálogo nativo con el nombre de la prueba; cancelar no cambia nada y no
muestra error). Una aprobada muestra «Aprobada como solo lectura» y **Quitar
aprobación** (`tests_revoke_read_only`, sin diálogo porque sólo quita un
permiso). La fila se actualiza con el `SavedTest` que devuelve el comando.
Un agente por MCP no puede aprobar.

El chat de la app (modo Browse) pide confirmación al usuario antes de:

- enviar un formulario nativo (clic en un control de envío, o Intro en un campo
  de un formulario);
- pulsar un botón, enlace, elemento de menú, elemento `role=button` o elemento
  con un manejador de clic cuya etiqueta tiene una palabra de enviar, pagar,
  comprar, pedir, borrar, eliminar, confirmar, transferir, publicar, firmar,
  aceptar o darse de baja entre sus primeras palabras, en inglés o español
  (send, submit, pay, buy, order, checkout, delete, remove, confirm, transfer,
  publish, post, sign, accept, unsubscribe). La etiqueta se normaliza (se
  ignoran los caracteres invisibles y los símbolos iniciales) y una etiqueta
  se resuelve a su control;
- pulsar Intro (también Ctrl/Cmd+Intro) en cualquier área de texto o región
  editable, dentro de un formulario o fuera de él.

**No cubre**: las peticiones que hace el propio script de la página, un
`select` que envía al cambiar, la navegación a una URL que ejecuta una acción
ni los botones con otras etiquetas. Tampoco Intro en un campo de una sola línea
fuera de un formulario (cuadros de búsqueda), y como se compara la etiqueta
visible, un control sin etiqueta o con una etiqueta rara puede pasar. Una llamada con varios pasos así pregunta
una vez por paso, como máximo 3 veces, y rechazar un paso posterior no deshace
los anteriores. Sólo vale para el chat de la app: no para clientes MCP externos
ni para pruebas guardadas. Mecánica: evento `chat:confirm-request`, aviso en línea con el resumen
como texto plano (nunca HTML), el sitio y **Rechazar** (enfocado por defecto) y
**Permitir** (`chat_confirm_respond`). `chat:confirm-resolved` lo cierra y deja
«Permitida», «Rechazada» o «Tiempo agotado»; si el id ya caducó, «Caducada».
Rust rechaza por su cuenta a los 120 s y admite 8 pendientes como máximo.

### Entorno protegido

- **Agentes (MCP) y ejecutores sin interfaz**: `test_run` (y cualquier
  reproducción, incluida ▶ Play y `test_open_in_astral({play: true})`) se
  niega con un error claro si la prueba no es `readOnly`.
- **Interfaz**: antes de ejecutar nada en un entorno protegido pide
  confirmación (nombra el entorno y su URL); las pruebas que no son
  `readOnly` quedan bloqueadas (Play desactivado, «se omitirá» en una
  colección).
- **Colecciones**: las pruebas que no son `readOnly` se **omiten**
  (`skipped`, con el motivo); si no queda ninguna ejecutable, la colección no
  arranca.

### Ejecutar una colección

`collection_run` (MCP) y ▶ Play de una colección en el panel ejecutan sus
pruebas **en orden**, contra un único entorno (el pedido o `defaultEnv`), en
**una pestaña visible**: se abre en el `baseUrl` para la primera prueba y se
reutiliza (si el usuario la cierra, se abre otra). Detener la colección para
la prueba en curso y omite el resto.

Código: `crates/astral-mcp/src/collections.rs`. Cada ejecución deja
`<data_dir>/astral/collection-runs/<id>/report.json` y `report.html` (en
inglés, autocontenido) con el resumen (aprobadas / fallidas / omitidas,
duración, entorno, si es protegido) y un enlace al informe de cada prueba
(`../../test-runs/<runId>/report.html`). Se guardan las 50 más recientes.

Resultado (`collection_run`, evento `tests:collection`, `report.json`):
`{collectionRunId, reportId, collectionId, name, env, protected, status
(running|passed|failed|stopped|skipped), passed, failed, skipped,
perTest: [{id, name, readOnly, status, runId, replayId, reportPath,
durationMs, reason?}], reportHtml, …}`. `runId` es la carpeta del informe
(para `test_run_get`); `replayId`, el id de la reproducción (eventos
`tests:progress` / `tests:finished` y controles).

### Historial de ejecuciones

Cada reproducción de una prueba guardada (`test_run`, `collection_run`,
▶ Play) añade una línea a `<data_dir>/astral/test-history.jsonl` (JSON por
línea, 0600, **sólo en esta máquina**, nunca en el repo): `testId`, `env`,
`projectRoot`, `status` (passed / failed / stopped), `runId`, `reportId`,
`at`, `durationMs`, `collectionRunId`. Sobrevive a la poda de las carpetas de
ejecución; al pasar de 2 MB se compacta a las 5000 más recientes. Código:
`crates/astral-mcp/src/history.rs`.

El panel muestra las últimas ejecuciones de cada prueba en el entorno
elegido como puntos verde / rojo; los agentes usan `test_history`.

### Editor de entornos

Desde el panel de Pruebas: añadir, editar y quitar entornos (`baseUrl`,
`protected`, entorno por defecto). `astral_envs_save` reescribe sólo `envs`
(y `defaultEnv` si se pide): conserva el resto de claves del archivo y las
claves desconocidas de cada entorno que se mantiene, valida el resultado
entero antes de escribir y escribe de forma atómica (archivo temporal +
renombrado, con los permisos del original). Un `config.json` que no es un
objeto JSON no se toca: hay que arreglarlo a mano. El orden de las claves del
archivo pasa a ser alfabético.

Recuerda: un secreto del llavero sólo se teclea en los orígenes que tenía el
proyecto al guardarlo; tras añadir un entorno nuevo, vuelve a guardar el
secreto en Astral para permitirlo allí.

## Herramientas MCP (grupo `tests`)

| Herramienta | Qué hace |
|---|---|
| `test_save({name, script, ticket?, temporary?, ttlDays?, record?, env?, replace?, readOnly?, viewports?, layoutCheck?, project?})` | Valida que el script compila y que sólo usa credenciales declaradas; guarda. `readOnly: true` la permite en entornos protegidos; `viewports` y `layoutCheck` van a la cabecera (#39) |
| `test_list({ticket?, project?})` | Pruebas del proyecto y temporales, con `lastRun` |
| `test_get({id, project?})` | Metadatos, código, pasos y últimas ejecuciones |
| `test_run({id, env?, record?, tabId?, slowMoMs?, timeoutMs?, viewport?, project?})` | La ejecuta (abre pestaña en `baseUrl` si no se da `tabId`) y devuelve el resumen. `viewport`: una sola ejecución a ese tamaño; sin él, el primero de los `viewports` de la prueba si los declara |
| `test_delete({id, confirm?, project?})` | Temporales directamente; de proyecto con `confirm: true` |
| `test_open_in_astral({id, env?, project?, play?, slowMoMs?})` | Evento `tests:open`: la UI muestra la prueba en pausa; no la ejecuta. Con `play: true` (prueba de proyecto, grupo Pruebas) la arranca como ▶ Play y devuelve `playing: {runId, tabId, slowMoMs}` |
| `astral_project_info({project?})` | Raíz, entornos (y cuáles son protegidos), colecciones, nombres de credenciales y si sus secretos están configurados |
| `collections_list({project?})` | Colecciones con sus pruebas en orden (`[readOnly]`, `[missing]`) y los entornos |
| `collection_run({id, env?, project?, slowMoMs?, record?})` | Ejecuta la colección en orden en una pestaña visible y espera; devuelve el resumen en JSON (`perTest` con `runId` y `reportPath`) y escribe el informe de la colección |
| `test_history({id, env?, limit?, project?})` | Historial local de la prueba, más reciente primero |
| `guide_export({runIds, format, outDir?, wikiPath?, title?, overwrite?})` | Exporta ejecuciones en modo guía como carpeta de una wiki de Azure DevOps, un documento Word o una página HTML para pegar en Loop, Notion o Confluence ([ver abajo](#exportar-una-guía-a-azure-devops-wiki)); sólo herramienta |

| `test_run_export({id, project?})` | Copia la evidencia de una ejecución (`report.html` y las capturas, ya redactadas) a `<proyecto>/.astral/exports/<run-id>/` ([ver abajo](#exportar-la-evidencia-de-una-ejecución-137)) |

`test_run`, `collection_run` y `guide_export` no se pueden llamar desde `run_script`.

Prompt MCP: `create-test-for-ticket` (`ticket`, `flow?`, `env?`). El prompt
`write-guide` (`task`, `lang?`, `url?`, `audience?`) acepta `audience`:
`end-user` (por defecto: lenguaje llano, sin jerga interna, selectores ni ids) o
`internal` (puede nombrar componentes, entornos e ids de pruebas). Documentar
también es revisar: el prompt y la skill `astral-testing` ("Document a flow
(guide mode)") piden al agente una lista "Findings" en su respuesta final, fuera
del texto de la guía, con los problemas que encuentre por el camino: errores
de la ejecución (paso, run id, errores de consola o red), defectos visuales
(elementos solapados, cortados o desalineados, imágenes rotas, contraste),
problemas de idioma (erratas, textos sin traducir o mezclados, términos
incoherentes) y de diseño adaptable (`layout_check` con `mobile` y `tablet`).
Cada hallazgo lleva página o paso, tipo, lo visto, la ruta de la evidencia y,
si es obvio, el arreglo; se escribe en inglés y cita el texto de la página tal
cual. Con una sesión de tarea, el agente añade un resumen a sus `notes`. Ayuda:
`astral.help('tests')`. Las instrucciones del servidor piden a cualquier
agente que ofrezca guardar el flujo como prueba ligada al ticket, use
credenciales por nombre y ofrezca `test_open_in_astral`.

## Sesiones de tarea (#58)

Una sesión de tarea es un registro local que une el trabajo en un ticket con
un proyecto, un entorno, criterios de aceptación, pruebas guardadas y
ejecuciones, para poder responder «qué está verificado y si esa evidencia
sigue siendo del código actual». Vive en
`<data_dir>/astral/tasks/<id>.json` (`"schema": 1`, escritura atómica, 0600,
nunca un symlink, como máximo 500 tareas de 256 KiB), fuera del repo. No guarda
contenido de páginas, archivos ni secretos: los textos pasan por el redactor y
se tratan siempre como datos, nunca como instrucciones.

| Herramienta (grupo `tests`) | Qué hace |
|---|---|
| `task_create({title, ticket?, env?, criteria?, project?})` | Crea la tarea (el proyecto debe ser conocido; `env` debe existir en `.astral/config.json`) y guarda el commit actual como `baseCommit`. Los criterios (`c1`, `c2`, …) nacen `unverified` |
| `task_list({status?, project?})` | Filas compactas: id, título, estado, criterios aprobados/total, `updatedAt` |
| `task_get({id})` | Resumen compacto y determinista: criterios con su evidencia, `missing`, ejecuciones enlazadas y el estado de git ahora |
| `task_update({id, status?, title?, ticket?, env?, notes?, addCriteria?, setCriterion?, linkTests?, linkRuns?, addLinks?, unlink?})` | Cambia la tarea. `setCriterion: {id, state, reason?, evidence?: [runId]}` |
| `task_delete({id})` | Borra sólo el archivo de la tarea, nunca ejecuciones ni pruebas |

Estados de la tarea: `pending`, `investigating`, `validating`,
`ready_for_review`, `done`. Estados de un criterio: `unverified`, `passed`,
`failed`, `not_run`, `unsupported`, `accepted_exception`.

- `passed` exige al menos una ejecución en `evidence` que haya pasado, que
  sea de este proyecto (`projectRootId` del informe) y de una prueba enlazada a
  la tarea con `linkTests` (que debe estar guardada en ese mismo proyecto): no
  se puede marcar verificado sólo con texto. Citar más de 10 ejecuciones por
  criterio es un error. Los ids de criterio son `c1`…`c999`. `accepted_exception`
  exige un `reason` (quién lo aceptó y por qué). `unlink` de ejecuciones o
  pruebas vuelve a comprobar la evidencia restante con la misma regla: un
  criterio `passed` sin ninguna ejecución que lo respalde vuelve a `unverified`.
- `task_create`, `task_update` y `task_delete` no se pueden llamar desde
  `run_script` (para que una prueba guardada que se reproduce no edite
  tareas); `task_list` y `task_get` sí. En `astral-test` (el ejecutor sin
  interfaz) las herramientas de tareas no están disponibles: no hay carpeta de
  datos propia, y no se crea nada junto a `--out`.
- Una tarea de un proyecto que la sesión no puede usar da el mismo error
  «no task» que una que no existe, sin revelar la ruta.
- `addLinks` guarda URLs explícitas (sólo http/https, sin credenciales ni
  parámetros sensibles en la consulta ni en el fragmento), por ejemplo la pestaña de la app.

### Git en cada ejecución

Cada ejecución de un proyecto guarda en `report.json` el campo opcional
`git: {head, dirty, changed}`: el commit (`HEAD`) y cuántas rutas tenía sin
confirmar el árbol al empezar. Nunca nombres de archivo ni contenido (si hay
demasiadas rutas para contarlas, `dirty` es true y no hay `changed`). El informe
guarda además `projectRootId`, para no comparar nunca commits de repositorios
distintos. Se obtiene con `git config --get-regexp` (sobre las claves de riesgo),
`git status --porcelain=v1` y `git rev-parse HEAD`, sin shell y con límite de
tiempo. Qué se garantiza y qué no: `git status` puede ejecutar programas que el
propio repositorio nombra (filtros `filter.<driver>.clean`, el hook de
fsmonitor, una descarga perezosa en clones parciales que abre un transporte
como `ext::`). Por eso no se ejecuta nada si `<raíz>/.git` no existe (no se
sube a un repositorio padre), se eliminan las variables `GIT_*` que redirigen
git, se desactivan fsmonitor y la descarga perezosa, se ponen
`GIT_ALLOW_PROTOCOL=none` (la variable pesa más que cualquier
`protocol.<nombre>.allow` del repositorio y la heredan los procesos hijos) y
`GIT_NO_LAZY_FETCH=1` (sólo existe desde git 2.45), se ignoran los submódulos,
y si fuera de la configuración de sistema y global hay claves `filter.*`,
`protocol.*`, `extensions.partialclone`, `remote.*.promisor`,
`remote.*.uploadpack`, `core.sshcommand` o `include.*`/`includeif.*` (un
fichero incluido puede definir cualquiera de ellas), el estado es
«desconocido» sin llegar a ejecutar `status`; también si el listado es más
grande de lo que se lee. Los filtros globales, como git-lfs, se permiten. La
comprobación y el `status` son dos procesos: un repositorio reescrito entre
ambos por algo que ya puede escribir en la carpeta del proyecto no queda
cubierto (aceptado). Es una mitigación de lo que un repositorio hostil puede
provocar, no un sandbox. Si git falla, no hay `.git` o hay una clave de
riesgo, el campo no aparece. En Windows no se mata el árbol de procesos hijos
del git que se pasa de tiempo (no hecho, no verificado). Los
informes anteriores siguen leyéndose. `report.html` muestra una línea
(«Commit abc1234, 2 uncommitted changes» o «Commit unknown») y
`test-history.jsonl` añade `gitHead` y `gitDirty`.

### Evidencia: actual o no

`task_get` marca cada ejecución con `evidence`, comparando su `git` con el
estado del repositorio ahora:

| Valor | Significa |
|---|---|
| `current` | Mismo commit y ni la ejecución ni el repositorio tienen cambios sin confirmar |
| `uncommitted` | Mismo commit, pero la ejecución o el repositorio tienen cambios sin confirmar |
| `stale` | La ejecución es de otro commit |
| `unknown` | Sin datos de git en la ejecución o en el repositorio ahora |
| `deleted` | La carpeta de la ejecución se podó (se conservan las 50 más recientes) |

Una ejecución de otro proyecto o sin `projectRootId` (informes antiguos) es
siempre `unknown`. Cada criterio lleva además `verified`: `current` (una
ejecución que lo respalda es `current`), `outdated` (lo respaldan ejecuciones,
ninguna actual) o `none`. Un criterio `passed` sin evidencia `current` aparece
en `missing` con el motivo «evidence not current», y el recuento de
`task_list` sólo cuenta los `passed` con evidencia actual.

Ojo: guardar una prueba (`test_save`) deja el árbol con cambios sin confirmar,
así que hay que hacer commit **antes** de ejecutarla para que la evidencia sea
`current`. Una tarea sólo debería darse por verificada con evidencia `current`;
si no, se vuelven a ejecutar las pruebas. Las herramientas respetan el alcance de
proyectos de la sesión: una tarea de un proyecto que el cliente no puede usar
no se lista ni se abre.

## Guías en varios idiomas (#96)

Una prueba guardada en modo guía (`astral.test(nombre, fn, {guide: {lang, title,
intro}})`) produce una guía y, con `record: 'video'`, una grabación. Con un
archivo de textos junto a la prueba, **esa misma prueba** da la guía y el vídeo
en varios idiomas (hoy `en`, `es` y `pl`), repitiendo el recorrido **sin modelo
y sin tokens**: lo único que cambia entre idiomas son textos.

### Cómo se escribe cada texto hoy

- **Títulos de paso**: son el nombre del paso tal como lo escribe el script
  (`astral.step('Open the sign-in page', …)`). El nombre sigue siendo la clave
  del paso; el script no cambia entre idiomas.
- **Instrucciones y rótulos** (`Haz clic en «Entrar»`, `Resultado`, `Aviso.`…):
  no son texto libre, salen de una **tabla por idioma** en `guide.rs`
  (`Lang`/`Strings`) con las plantillas de cada verbo. Un idioma nuevo es una
  tabla nueva, no código nuevo. Lo que va entre «…» es el nombre del
  localizador tal como lo escribe el script (o el nombre del elemento cuando el
  script usa una `ref`), y **no se traduce**.
- **Título y presentación** de la guía: del `guide: {title, intro}` del script, o
  del archivo de textos cuando se pide un idioma.

### El archivo `<id>.guide.json`

Junto a la prueba: `.astral/tests/<id>.astral.js` →
`.astral/tests/<id>.guide.json`.

```json
{
  "version": 1,
  "langs": ["en", "pl"],
  "title": { "en": "Sign in to DevLab", "pl": "Logowanie do DevLab" },
  "intro": {
    "en": "How to sign in to the demo app.",
    "pl": "Jak zalogować się do aplikacji demonstracyjnej."
  },
  "steps": {
    "Open the sign-in page": { "en": "Open the sign-in page", "pl": "Otwórz stronę logowania" },
    "Sign in":               { "en": "Sign in with your account", "pl": "Zaloguj się na swoje konto" },
    "Sign out":              { "en": "Sign out", "pl": "Wyloguj się" }
  },
  "names": {
    "Sign in":  { "pl": "Zaloguj" },
    "Sign out": { "pl": "Wyloguj" }
  },
  "pace": { "minMs": 1200, "perCharMs": 55, "maxMs": 8000 }
}
```

`names` y `pace` son opcionales (más abajo).

Reglas (todas comprobadas **antes** de abrir el navegador, en `astral-test`, y
antes de la primera réplica en `test_run`/`collection_run`):

- Tipos estrictos y campos desconocidos rechazados. En el **archivo**, los
  códigos de idioma son exactamente `en`, `es` o `pl` (en minúsculas, sin
  región: `PL` y `pl-PL` se rechazan). En `--lang` y `lang` se aceptan
  mayúsculas y región (`PL`, `pl-PL` → `pl`), pero un código desconocido (`xx`,
  `english`) se rechaza: una errata nunca es inglés.
- Límites: el archivo, 256 KiB; `title`, 120 caracteres; `intro`, 4000 (admite
  saltos de línea); cada título de paso, 300; claves de paso, 120; 200 pasos
  como máximo.
- `title` es obligatorio. `intro` es opcional, pero si el script da una
  `intro` a la guía (se detecta en el código, `guide: {…, intro: …}`, como los
  pasos) el archivo debe tenerla en cada idioma pedido, y se avisa con las demás
  claves que faltan antes de ejecutar.
- **Nunca hay respaldo silencioso a otro idioma.** Si a un idioma pedido le
  falta un texto, el error **lista todas las claves que faltan** (todos los
  idiomas y todas las pruebas a la vez) y no se ejecuta nada:

  ```text
  error: the guide texts are not ready for --lang en,pl; nothing was run:
    signin-guide.guide.json: pl: intro.pl has no text
    signin-guide.guide.json: pl: steps["Sign out"].pl has no text
  ```

  Los pasos del script que son literales (`astral.step('…', …)`, **todos**, no
  sólo los primeros) se buscan en el código y se normalizan como al ejecutar (se
  quitan caracteres de control, 120 caracteres); una captura que no puede ser
  una clave real (comillas escapadas, plantillas `${…}`) no se exige. Un paso con
  nombre calculado se comprueba al ejecutarlo y, si no está en el archivo, esa
  ejecución falla con la clave que falta. Las claves de `steps` se limpian igual
  (un nombre de más de 120 caracteres se trunca al ejecutar: usa la forma
  truncada). Una prueba en modo
  guía sin archivo de textos falla con `<id>.guide.json not found`; una prueba
  que no es de guía (sin una opción `guide:` en `astral.test`) no lo necesita
  (`--lang` también la repite una vez por idioma: sirve para probar la app en
  cada idioma).

### Apps localizadas: `names`

Si la app bajo prueba se muestra en polaco, el botón se llama «Zaloguj» y el
localizador del script `button "Sign in"` ya no casa. `names` traduce **nombres
accesibles**: en una réplica en el idioma X, un localizador cuyo nombre
(`locator.name`, o el `name` de `astral.expect.visible`/`find`) tenga entrada
para X usa el nombre traducido **para buscar el elemento y para el subtítulo**
(`Kliknij «Zaloguj»`). Un nombre sin entrada para ese idioma se queda como está
escrito: una app puede dejar etiquetas sin traducir, y no es un error. Se
aplica donde se resuelven los localizadores (`script_call_in_test`), así que
vale para `astral-test` y para las réplicas MCP. Validación estricta como en
`steps` (idiomas desconocidos o no listados, textos vacíos o no textuales,
hasta 500 entradas de 120 caracteres). El `name` de `expect.visible`/`find` se
traduce aunque no lleve `role`. Sólo se traduce el **nombre**: ni `text`
ni los `expect.text`. La alternativa más robusta, que no depende del idioma:
localizar por `data-testid` o ids estables en la app. Las descripciones de las
aserciones del informe siguen con el texto del script.

**Seguridad: `names` no se aplica en entornos protegidos.** `names` cambia qué
elemento encuentra un localizador (`Cancel` → `Delete account`), algo que la
aprobación de `readOnly` (huella del script y la cabecera, sin cambios) no
cubre. Por eso, en **todos** los modos de confianza (MCP, Play, `collection_run`,
`astral-test`), una réplica con idioma cuyo `names` tenga entradas para ese
idioma **se rechaza** en un entorno protegido, con un mensaje que lo explica;
no se ignora la traducción en silencio (se pulsarían los nombres en inglés). La
protección es la de `ProjectConfig::is_protected`: por nombre de entorno
`protected` **o por origen** (una URL suelta del mismo origen que un entorno
protegido también cuenta). Un idioma sin entradas para ese nombre, o un
`names` vacío, no se rechaza. En esos entornos localiza por `data-testid` o ids
estables. El archivo se lee y se interpreta **una sola vez** en `prepare`, antes
de las comprobaciones de protección y confianza; la decisión y el plan de la
réplica salen de ese mismo valor (un archivo cambiado después no se usa). El
archivo debe ser un archivo regular, sin enlaces simbólicos (se abre con
`O_NOFOLLOW`/`O_NONBLOCK` y se comprueba el manejador abierto: una FIFO o un
enlace dan un error inmediato). Los controles de secretos (campo de contraseña,
código, PIN; también las palabras polacas `hasł`, `kod`…) miran el nombre
traducido **y** el que escribió el script.

### Ritmo de lectura: `pace`

Una réplica es rápida (unos 2,5 s en DevLab), demasiado para un tutorial. Al
montar `guide.mp4` y los subtítulos **no se ralentiza la ejecución**: el vídeo
mantiene el fotograma de cada acción con texto, al menos
`max(su duración grabada, tiempo de lectura)` con
`tiempo de lectura = minMs + perCharMs × caracteres del subtítulo`, tope
`maxMs` (por defecto 1200 ms + 55 ms por carácter, máximo 8000 ms); el primer
fotograma de cada paso se mantiene unos 0,8 s. Los subtítulos de `.vtt`/`.srt`
siguen **la misma línea de tiempo con ritmo**, así que quedan sincronizados con
el mp4. `pace` es opcional y estricto (`minMs` 0–10000, `perCharMs` 0–500,
`maxMs` 0–30000, `minMs` ≤ `maxMs`, sin otros campos); con `minMs` y
`perCharMs` a 0 se desactiva y el vídeo conserva el tiempo de la ejecución.
Sin `ffmpeg` no hay vídeo con ritmo y los subtítulos conservan el tiempo de la
grabación (`recording.png`). Ejemplo medido (DevLab, guía en pl de 3 pasos): 2,5 s
sin ritmo, 16,5 s con el ritmo por defecto.

### Pedir idiomas

- `astral-test run --lang en,pl` (repetible o separado por comas). Cada prueba
  se ejecuta una vez por idioma. Con **más de un** idioma, cada uno va a su
  carpeta: `<out>/<idioma>/<id-de-la-prueba>/` y `--guide-export-dir DIR` pasa a
  `DIR/<idioma>/`. Con **uno** solo la disposición es la de siempre (sin
  carpeta de idioma). Sin `--lang` nada cambia: salida idéntica a la de antes.
- MCP `test_run` y `collection_run`: `lang` opcional, una cadena (`"pl"`,
  `"en,pl"`) o una lista. Con varios idiomas hay **una réplica por idioma**,
  cada una con su carpeta de ejecución y su `runId` (las carpetas se consultan
  por id con `test_run_get`, así que no se anidan); el resultado trae
  `languages: [{lang, …}]`. Dentro del script no cambia nada: los nombres de
  paso siguen siendo las claves.
- Varios idiomas multiplican el trabajo: en MCP son N réplicas seguidas, cada
  una con su `timeoutMs` (N × el límite en el peor caso), y en `astral-test` N
  veces el tiempo de cada prueba. Con varios idiomas, un id de prueba `en`,
  `es` o `pl` se rechaza (chocaría con la carpeta del idioma). La ruta de la wiki
  (`--guide-wiki-path`) es la misma en cada `DIR/<idioma>/`. Cada exportación
  por idioma es independiente: si falla la segunda, la primera queda escrita.
  `index`/`total` de los eventos cuentan celdas prueba × viewport × idioma, y
  `test_start`, `test_end`, `step_start` y `step_end` llevan `lang`.
- **Idioma del navegador**: cada réplica pide el idioma al navegador para que la
  app bajo prueba se muestre en él si lo admite. En el motor `cdp` de
  `astral-test` se aplica `Emulation.setLocaleOverride` (Intl) y
  `Emulation.setUserAgentOverride {acceptLanguage}` (`navigator.language` y la
  cabecera `Accept-Language`), conservando el user agent de la pestaña. Un
  motor que no puede (Lightpanda; la app de escritorio, que no ofrece un idioma
  por pestaña en WKWebView, WebView2 ni WebKitGTK) **no falla**: el informe
  lleva la nota `locale not applied on this engine` y sólo cambian los textos de
  la guía. Cuidado: los localizadores del script (`name: 'Sign in'`) siguen
  siendo los mismos; si la app traducida cambia ese texto, el localizador ya no
  casa: tradúcelos con `names` (arriba) o localiza por `data-testid`.

### Vídeo y subtítulos

Tras una réplica de guía **con idioma** y `record: 'video'` (`--record video`),
junto al informe, por idioma:

| Archivo | Qué es |
|---|---|
| `subtitles.vtt`, `subtitles.srt` | Un subtítulo por acción, desde la marca de tiempo de cada paso y acción del informe sellado (los secretos ya están enmascarados). |
| `guide.mp4` | Sólo si `ffmpeg` está en el `PATH`: H.264, `yuv420p`, dimensiones pares, con los fotogramas grabados (cada uno con su duración grabada más el ritmo de lectura, ver arriba) y los subtítulos como pista suave `mov_text`. **Nunca** se queman en la imagen. |

- **Tiempos**: ver «Ritmo de lectura» arriba; los de abajo son los de la
  grabación, que se desplazan por el ritmo.
- **Qué dice cada subtítulo**: la instrucción de la acción, la misma que muestra
  el marcador en pantalla y la guía (`Kliknij «Zaloguj»`), no el título del paso:
  es lo que se ve. Un paso sin acciones con texto (sólo `expect`) tiene un
  subtítulo con el título traducido del paso. El tiempo corre desde el primer
  fotograma; un subtítulo empieza 0,5 s antes de su acción y dura hasta el
  siguiente, el final del paso o 6 s. Una réplica sin ralentizar es rápida, así
  que los subtítulos pueden ser breves.
- **Cuándo se montan**: después de escribir y sellar `report.json`, **fuera**
  del límite de tiempo del script (un vídeo lento nunca cuesta el informe); el
  informe y las guías se reescriben con los enlaces y los avisos. La codificación
  tiene un único plazo de unos 180 s para todos los intentos y **para todas las
  guías de una misma ejecución del script** (sin reintento tras un plazo
  agotado) y un run detenido mata `ffmpeg`.
- **Dónde se busca `ffmpeg`**: sólo en entradas **absolutas** del `PATH` (una
  entrada relativa, `.` o vacía se ignora), y además en `/opt/homebrew/bin` y
  `/usr/local/bin` (la app de escritorio abierta desde Finder tiene un `PATH`
  mínimo); debe ser un archivo regular ejecutable y se ejecuta su ruta canónica.
  `ASTRAL_FFMPEG=/ruta/absoluta/ffmpeg` fija el programa y
  `ASTRAL_GUIDE_ENCODE_TIMEOUT_MS` (100 a 180000) el plazo.
- **`ffmpeg` es opcional.** Si falta, se escriben los subtítulos y hay un aviso
  en el informe (`report.json`, `notes`) y en la consola
  (`guide.mp4 was not written: ffmpeg was not found on PATH …`); el código de
  salida no cambia. Un fallo de codificación es otro aviso, nunca un error.
- Se enlazan desde `guide.md` y `guide.html` (`Obejrzyj film`, `Napisy`). La
  exportación a **wiki de Azure DevOps** copia los subtítulos como adjuntos y los
  enlaza, y también `guide.mp4` salvo que algún paso tecleara un valor
  enmascarado, en un paso **o fuera de cualquier paso** (el informe lleva
  `secretTyped` si se tecleó alguno; como las capturas de esos pasos, el vídeo
  muestra el formulario con lo escrito) o que pese más de 100 MiB. La carpeta de la ejecución es
  evidencia local, como `report.html`, y conserva todos los enlaces. `html` y `docx` son archivos únicos y autocontenidos
  (el HTML no admite cargar medios desde fuera): sólo llevan una **mención**
  con los nombres de los archivos, que quedan en la carpeta de la ejecución.
- Todo se escribe dentro de la carpeta de la ejecución o de la exportación.

### Flujo sin tokens

```bash
# 1. Una vez, con un agente: grabar la prueba en modo guía (record: 'video').
# 2. Una vez: escribir o traducir .astral/tests/<id>.guide.json (a mano o con un modelo).
# 3. Cuando quieras, sin modelo:
ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='…' \
astral-test run --engine cdp --lang en,pl --record video \
  --guide-export html --guide-export-dir out
# out/en/<título>.html, out/pl/<título>.html y, por idioma,
# astral-test-results/<idioma>/<id>/{guide.md,guide.html,subtitles.vtt,subtitles.srt,guide.mp4}
```

### Sin verificar

Un vídeo con un secreto tecleado en un paso anterior al exportado no se puede
reconocer: revisa el vídeo antes de publicarlo. El idioma del navegador de la app de escritorio (WKWebView, WebView2,
WebKitGTK) no se aplica; no se probó en Windows (el código de `ffmpeg` se
compila y se prueba en CI); el `.docx` no se abrió en Word (sólo lleva la
mención); no se comprobó el subtitulado en reproductores concretos más allá de
`ffprobe`.

## Exportar la evidencia de una ejecución (#137)

Para cerrar el ciclo con el ticket (Asana, Jira, GitHub) sin copiar archivos a
mano, `test_run_export({id, project?})` (grupo `tests`) copia a una carpeta el
`report.html` de la ejecución y sus capturas (`NN-*.png`, y los `NN-*.dom.txt`
que el informe enlaza). Devuelve `{dir, reportHtml, files, bytes, warnings}`.

- **Destino**: `<proyecto>/.astral/exports/<run-id>/`. Sin proyecto conocido,
  la carpeta de exportaciones de Astral (`<data_dir>/astral/exports/<run-id>/`,
  la misma de `guide_export`). **El agente no pasa ninguna ruta**: sólo el id.
- **Qué se valida** antes de escribir nada: el id tiene forma de id de
  ejecución (sin `/` ni `..`); la carpeta de exportación, con los enlaces
  simbólicos resueltos, queda dentro del proyecto (o de la carpeta de datos de
  Astral), así que un `.astral` o un `exports` que apunte fuera se rechaza;
  el destino no es un enlace simbólico (en macOS y Linux se abre una sola vez con
  `O_DIRECTORY|O_NOFOLLOW` y cada archivo se crea relativo a ese descriptor, así que
  cambiar la carpeta por un enlace durante la escritura no redirige nada; en Windows
  la ruta se vuelve a comprobar antes de cada archivo y queda una ventana mínima,
  no verificado); sólo se leen archivos regulares (un
  enlace simbólico dentro de la carpeta de la ejecución se ignora). Repetir la
  exportación reemplaza los archivos.
- **Lo exportado ya va redactado**: es lo mismo que hay en la carpeta de la
  ejecución (los secretos de las pruebas y las cabeceras y tokens ya se
  enmascararon al escribir el informe). Las capturas son imágenes: si en la
  ejecución se escribió un valor enmascarado (una contraseña, un código), el
  resultado lo avisa en `warnings` para que se miren antes de compartirlas.
  No se exportan `report.json`, vídeos ni guías.
- **Astral no sube nada**: subir a Asana exigiría guardar el token de un
  servicio externo. El agente adjunta la carpeta con su propio conector.
- **No hay (aún) una carpeta elegida en Ajustes**: sólo la ruta del proyecto
  (o la de exportaciones de Astral). Elegir una carpeta propia una vez en
  Ajustes queda pendiente.
- **`astral-test`** ya deja `<out>/<testId>/report.html` y las capturas en la
  carpeta que se da con `--out`, así que no necesita un indicador nuevo.
- Verificado: pruebas en `crates/astral-mcp/src/evidence_export.rs` y
  `tests/test_runs.rs`, y `test_runs_e2e` en macOS (proyecto, carpeta de Astral,
  ids con `..`, `exports` como enlace simbólico hacia fuera). Windows: no
  verificado (sólo CI).

## Exportar una guía a Azure DevOps Wiki

Una ejecución en modo guía (`astral.test(nombre, fn, {guide: {lang, title, intro}})`)
deja `guide.md` y capturas en su carpeta. `guide_export` (grupo `tests`) las
convierte en el árbol de archivos de una **wiki de Azure DevOps respaldada por git**
(`<proyecto>.wiki`), para que una empresa lo suba con `git`. Es sólo una
herramienta: no se puede llamar desde `run_script` (como `test_run`).

```text
guide_export({
  runIds: ["20261104-153012-sign-in", …],   // 1 a 50; su orden es el de las páginas
  format: "azure-devops-wiki",              // o "docx" o "html" (ver "Word y HTML" más abajo)
  wikiPath: "Guías/Alta",                   // opcional: páginas padre, separadas por /
  outDir: "/ruta/absoluta/al/checkout/de/la/wiki", // opcional, ver abajo
  overwrite: false                          // por defecto no pisa nada
})
```

Resultado en `outDir`:

```text
Guías/Alta/Cómo-iniciar-sesión.md   una página por ejecución (título = el de la guía, o el nombre de la prueba)
Guías/Alta/.order                   nombres de página sin `.md`, uno por línea, en el orden dado
.attachments/<página>-<hash8>-<archivo>.png   capturas, en la raíz de la wiki
```

- Las páginas se regeneran desde `report.json` (secretos ya enmascarados), no
  desde un `guide.md` editado a mano. Sin el encabezado `# Título` (Azure DevOps
  muestra el título del nombre de archivo), sin el enlace a la grabación ni a
  `report.html`. Cada imagen enlaza a `/.attachments/<nombre>` (absoluto desde la
  raíz de la wiki); `<hash8>` son 8 caracteres del hash del id de la ejecución,
  así que dos guías con capturas del mismo nombre no chocan.
- **Capturas y secretos**: un paso en el que se tecleó un valor enmascarado
  (contraseña, código, credencial) se exporta **sin capturas**: las tomadas
  después de teclear muestran el formulario con lo escrito. Sólo se conocen los
  pasos que teclearon el secreto; uno tecleado en un paso anterior puede verse
  en una captura posterior. Revisa las imágenes antes de publicar. (`guide.md`
  junto al informe no cambia.)
- Nombres de página: espacios → `-`, `-` → `%2D`, `%` → `%25`, `:` → `%3A`,
  `<` → `%3C`, `>` → `%3E`, `*` → `%2A`, `?` → `%3F`, `|` → `%7C`, `"` → `%22`.
  `/`, `\` y `#` pasan a `-` antes de codificar; se recortan los `.` y espacios
  de los extremos; los nombres reservados de Windows (`CON`, `NUL`, `COM1`…)
  llevan un `-` al final; el nombre se acorta si pasa de 235 caracteres o 240
  bytes. Igual para cada carpeta de `wikiPath`. Dos guías con el mismo título
  (sin distinguir mayúsculas) en la misma carpeta son un error. Se rechazan
  títulos que den `README`, `CLAUDE`, `AGENTS`, `GEMINI`, `SECURITY`,
  `CONTRIBUTING`, `CHANGELOG`, `LICENSE`, `copilot-instructions` o que acaben en
  `.instructions` / `.prompt`.
- No se crea el `.md` de las páginas padre de `wikiPath`. Si `.order` ya existe,
  se añaden los nombres que falten sin tocar el resto (los fines de línea pasan
  a `\n`).
- **Seguridad de la escritura**: todo se comprueba antes de escribir. Una página
  o adjunto existente es un error salvo `overwrite: true`, que sólo reemplaza
  archivos regulares. Nunca se escribe a través de un enlace simbólico (ni
  colgante) en carpetas, `.attachments`, `.order` o archivos de destino. Cada
  archivo se escribe a un temporal y se renombra. Si una escritura falla, se
  borran los archivos y carpetas que esta llamada creó (un archivo ya
  reemplazado por `overwrite` no se restaura). La llamada queda en el registro de
  auditoría con `outDir`, `overwrite` y los archivos creados y reemplazados.
- `outDir` debe ser absoluto, sin `..`, y quedar dentro de la raíz de un proyecto
  conocido o de la carpeta de exportaciones de Astral (los enlaces simbólicos que
  salgan se rechazan), sin carpetas que empiecen por `.` (`.git`, `.github`,
  `.claude`…) entre esa raíz y `outDir`. Dentro de un proyecto debe ser una
  carpeta nueva o vacía, o una wiki ya existente (con `.order` o `.attachments`).
  Cada carpeta de `wikiPath` que ya exista debe estar vacía, tener `.order` o
  `.attachments`, o contener sólo páginas `.md` y carpetas.
  Por defecto: `<data_dir>/astral/exports/<AAAAMMDD-HHMMSS>-azure-devops-wiki/`
  (con sufijo `-2`, `-3`… si ya existe).

Desde `astral-test` (tras ejecutar todas las pruebas, exporta las que produjeron
guía, en el orden de ejecución; no hay carpeta de exportaciones: la carpeta es la
que das con `--guide-export-dir`, sin las restricciones de `outDir` pero con las
mismas comprobaciones de escritura):

```bash
astral-test run --engine cdp --test guide-login \
  --guide-export azure-devops-wiki --guide-export-dir ./wiki-out \
  --guide-wiki-path "Guías/Alta" [--guide-export-overwrite]
```

Cómo publicarla. Lo mejor es que `outDir` (o `--guide-export-dir`) sea el
**checkout del repo de la wiki** (`git clone
https://dev.azure.com/<org>/<proyecto>/_git/<proyecto>.wiki`), añadido a Astral
como proyecto: así `.order` se fusiona con el que ya hay y `.attachments/`
queda en la raíz. Luego revisa los cambios y `git add -A && git commit && git
push`. **No copies una exportación nueva encima de la raíz de la wiki**: su
`.order` reemplazaría al existente y perderías el orden de las demás páginas;
fusiónalos a mano en ese caso. También puede subirse con un MCP de Azure
DevOps. Sin verificar contra una wiki real de Azure DevOps: la estructura sigue
su formato documentado y se probó en local.

### Word (`docx`) y HTML para pegar (`html`)

Los mismos `runIds`, en el mismo orden, pero **un solo archivo** en `outDir`:

```text
guide_export({ runIds: [...], format: "docx", title: "Alta de usuarios" })
  → <outDir>/Alta-de-usuarios.docx
guide_export({ runIds: [...], format: "html" })
  → <outDir>/Guides.html           (dos o más guías y sin `title`)
```

```bash
astral-test run --engine cdp --guide-export docx --guide-export-dir ./out \
  --guide-export-title "Alta de usuarios" [--guide-export-overwrite]
```

- **Título y nombre del archivo**: el parámetro `title` (`--guide-export-title`),
  si no el título de la guía cuando se exporta una sola ejecución, si no
  `Guides`; el título se recorta a 200 caracteres. El nombre se codifica con las mismas reglas que los títulos de
  página de la wiki (arriba), más `.docx` o `.html`. Los nombres reservados
  (`README`, `CLAUDE`, `AGENTS`…) se rechazan sobre el nombre sin extensión.
  `wikiPath` no aplica a estos formatos (es un error); `title` no aplica a la
  wiki. No se escriben `.order` ni `.attachments`.
- **docx**: por cada ejecución, en orden, un Título 1 con el título de la guía,
  la introducción, un Título 2 por paso (`N. nombre`) con sus instrucciones
  numeradas y sus capturas incrustadas (PNG, escaladas al ancho útil de la
  página A4 manteniendo la proporción y sin pasar de una página de alto), la
  sección «Resultado» y un salto de página antes de la siguiente ejecución. Una
  ejecución fallida conserva el aviso de «no publicar». El `.docx` se escribe a
  mano (partes OOXML dentro de un ZIP sin compresión, sin dependencias nuevas);
  todo el texto va escapado como XML. Una captura que se repite en una misma
  ejecución se incrusta una sola vez.
- **html**: una página autocontenida (`<meta charset="utf-8">`, `lang` de la
  guía, CSS en línea, imágenes como `data:image/png;base64,…`, ninguna petición
  externa) con un botón **Copy for Loop / Notion / Confluence** que copia el
  artículo como `text/html` (y `text/plain` de respaldo) con la API del
  portapapeles. El único script es estático (no contiene nada de la guía) y la
  CSP de la página (`default-src 'none'; img-src data:; style-src
  'unsafe-inline'; script-src 'sha256-…'`) sólo admite ese script por su hash.
  Todo el texto va escapado como HTML. Si el navegador no deja copiar, el
  botón selecciona el artículo para copiarlo con Ctrl+C.
- **Capturas y secretos**: igual que en la wiki; los pasos que teclearon un valor
  enmascarado salen sin capturas. Una captura debe ser un PNG legible: si no,
  la exportación se rechaza antes de escribir. Tope: 25 MiB por captura y
  200 MiB por documento (se suma el tamaño de los archivos antes de leerlos; en
  HTML cada aparición cuenta con el aumento del base64).
- **Seguridad de la escritura**: la de la wiki (todo se comprueba antes, sin
  pisar sin `overwrite`, sin enlaces simbólicos, temporal + renombrado, se
  deshace lo creado si falla, mismo registro de auditoría, que además anota
  `format` y `title`). Las capturas se leen sin seguir enlaces simbólicos.
  `outDir` sigue las mismas reglas.
- **Archivos marcados**: cada exportación lleva una marca (`<meta
  name="generator" content="Astral guide_export">` en el HTML; `Application` en
  `docProps/app.xml` del docx). Dentro de un proyecto, `outDir` debe ser nueva,
  vacía o contener sólo exportaciones **marcadas** (`.docx` y `.html`; los
  restos de un gestor de archivos `.DS_Store`, `Thumbs.db`, `desktop.ini` y
  `.~lock.*#` se ignoran, cualquier otro archivo, como `.env`, no), y
  `overwrite` sólo reemplaza un archivo marcado: un `index.html` o un
  `Requirements.docx` tuyos nunca se pisan, ni con `overwrite`. Lo mismo en
  `astral-test --guide-export-dir`. La marca se lee con lecturas acotadas (4 KiB
  del HTML; el directorio central del ZIP y una parte pequeña) sin seguir
  enlaces. En la carpeta de exportaciones de Astral se pisa cualquier archivo
  regular con `overwrite`, como antes. Un docx guardado de nuevo desde Word
  pierde la marca. Por defecto:
  `<data_dir>/astral/exports/<AAAAMMDD-HHMMSS>-docx/` (o `-html`).
- **Resultado**: `{outDir, file, title, pages, steps, images, media, bytes,
  created, replaced, warnings, next}`; `file` es el nombre dentro de `outDir`,
  `images` son las imágenes mostradas y `media` las distintas.
- **Cómo publicarlo**: `docx`, súbelo a una biblioteca de documentos de
  SharePoint, a OneDrive o a los archivos de un equipo de Teams (Word en línea lo
  abre desde ahí). `html`, ábrelo en un navegador, pulsa Copy y pega en la
  página de Loop (o Notion/Confluence); si las imágenes no llegan, insértalas a
  mano desde las capturas de la ejecución.
- **Sin verificar**: no se abrió el `.docx` en Word (ni en Windows): se validó su
  estructura (partes, relaciones, XML bien formado) y LibreOffice (macOS) lo
  convirtió a PDF (cada guía empieza en una página nueva). El botón Copy no se probó pulsándolo
  en un navegador. No se subió a SharePoint real. Cómo
  trata Microsoft Loop (u otra herramienta) las imágenes `data:` pegadas **no
  está verificado**; puede descartarlas.

## Panel de Pruebas (comandos Tauri, ventana principal)

Contrato TypeScript completo en `apps/desktop/src-tauri/src/devmcp/saved_tests.rs`.

- `tests_list`, `tests_get`, `tests_run({id, env?, record?, slowMoMs? = 600, stepMode?, projectRoot?, tabId?}) → {runId, tabId}`
  — abre una pestaña visible en el `baseUrl` del entorno (como `open_tab`) y
  ejecuta en segundo plano. Requiere Desarrollador con scripts y pruebas activos.
- `tests_pause` (antes de la siguiente acción), `tests_step` (ejecuta un
  `astral.step` y se detiene antes del siguiente), `tests_resume` (sale del modo
  paso a paso), `tests_stop` (termina; el informe queda marcado como detenido).
- `tests_open_report({runId, reveal?, video?})`.
- Eventos: `tests:progress`, `tests:finished` (también para las ejecuciones
  que lanza un agente con `test_run`) y `tests:open`; con
  `play: {runId, tabId, slowMoMs, startedBy}` la ejecución ya está en marcha
  (la arrancó Rust para el agente) y el panel la sigue como una de ▶ Play.
- Colecciones (#36): `tests_collection_run({projectRoot, collectionId, env?,
  record?, slowMoMs? = 600}) → {collectionRunId}`, `tests_collection_stop`,
  `tests_open_collection_report({reportId, reveal?})` y el evento
  `tests:collection` (el estado completo en cada cambio; también para el
  `collection_run` de un agente).
- Historial: `tests_history({id, env?, projectRoot?, limit?})` y
  `tests_history_recent({env?, projectRoot?, perTest?})` (los puntos del panel).
- Entornos: `astral_envs_save({projectRoot, envs, defaultEnv?})` (ausente =
  mantener, `''` = quitar) devuelve la misma vista que `astral_config_get`,
  que ahora incluye `collections` y `protected` en cada entorno.
- Proyectos y credenciales: `astral_projects_list/add/remove`,
  `astral_config_get(projectRoot)` (nombres y si cada secreto está puesto,
  nunca valores), `astral_secret_set({projectRoot, credential, field, value})`
  y `astral_secret_clear` (llavero o `secrets.local.json`; las referencias
  `env` se rechazan).

## Rendimiento de las páginas (#33)

Astral mide la carga y el renderizado de **cada documento** que muestra una
pestaña capturada (la que vigila el cajón de DevTools o la que un agente puede
alcanzar; con el modo desarrollador apagado basta con que el cajón la vigile).
Lo mismo lo ven el usuario (pestaña Rendimiento del cajón), los agentes
(`page_performance`) y los informes de pruebas.

Código: `crates/astral-mcp/js/agent.js` (recolector, mundo aislado: la página
no lo ve ni lo puede falsear), `crates/astral-mcp/src/perf.rs` (validación,
umbrales, historial), `feed.rs` (cajón) y
`apps/desktop/src-tauri/src/devmcp/mod.rs` (comandos y contrato TS).

### Qué se mide

| Métrica | Origen | WebKit (macOS 27, medido) |
|---|---|---|
| DNS, conexión, TLS, espera, TTFB, descarga, `domInteractive`, `DOMContentLoaded`, `load`, bytes | Navigation Timing L2 | Sí |
| FCP | `paint` | Sí (sin entrada `first-paint`: FP no disponible) |
| LCP y su elemento | `largest-contentful-paint` | Sí |
| INP | `event` + `first-input` (p98, aproximación de web-vitals) | Sí; «pendiente» hasta la primera interacción |
| CLS | `layout-shift` (ventanas de sesión) | **No** |
| Tareas largas y tiempo de bloqueo | `longtask` | **No** |
| Recursos por tipo (número y bytes) | Resource Timing | Sí; los de otro origen sin `Timing-Allow-Origin` cuentan como «restringidos» (tamaños en 0) |
| Memoria JS | `performance.memory` | **No** |

Todo se detecta en tiempo de ejecución (`PerformanceObserver.supportedEntryTypes`).
Lo que el motor no puede medir se marca `unsupported` (en la UI: «no
disponible»), lo que puede pero aún no ocurrió, `pending`; nunca 0.

Calificaciones con los umbrales de web-vitals (bueno ≤ primero, malo >
segundo): TTFB 0,8/1,8 s · FCP 1,8/3 s · LCP 2,5/4 s · CLS 0,1/0,25 · INP
200/500 ms.

### Cuándo se informa

El recolector envía una instantánea con cada vaciado de recursos sólo si algo
cambió: durante la carga, al terminar `load`, a medida que evolucionan LCP e
INP, y marcada `final` en `pagehide` o al ocultarse la página. Lo último que
Rust vacía antes de que el documento se vaya es la cifra final (el cajón vacía
cada 250 ms y al empezar cada navegación). Una navegación SPA no crea un
registro nuevo: el registro es del documento.

### Dónde queda

- **Por pestaña**: hasta 50 documentos, actualizados en su sitio (nuevo `seq`
  en cada cambio), enlazados a la marca de navegación de su documento
  (`navId`). Sobreviven a recargas; se van con la pestaña.
- **Historial por página** (origen + ruta, sin query): las últimas 20 cargas
  de las 200 páginas cargadas más recientemente, de cualquier pestaña, para
  comparar si una página mejoró o empeoró. **Sólo en memoria**: sobrevive a
  cerrar la pestaña, no a cerrar Astral. Decisión: los datos del cajón (red,
  consola) tampoco se persisten, y los números que importan conservar ya
  quedan en disco en los informes de pruebas.
- **Agentes**: una copia aparte, sólo de pestañas que pueden alcanzar (lo
  capturado sólo para el cajón nunca les llega).

### Herramienta MCP `page_performance` (grupo `network`)

`page_performance({tabId, navId?, url?, history? = 5})`: el documento más
reciente de la pestaña (o el de `navId`, o la última carga de `url`), con
métricas calificadas, fases de navegación, recursos, tareas largas y memoria;
y las `history` cargas anteriores de la misma página con la comparación de
cada métrica contra su mediana (`better` / `same` / `worse`). Desde
`run_script`: `astral.pagePerformance({...})`.

### En los informes de pruebas (#31)

`report.json` incluye `performance`: el registro de la página en la que
empezó la prueba y el de cada navegación durante la ejecución.
`report.html` muestra una tabla «Performance» (con colores good / needs
improvement / poor y el detalle de cada navegación) y el resumen en markdown
añade la tabla «Performance per navigation» (`n/a`: WebKit no la mide).

### Cajón de DevTools (comandos Tauri, ventana principal)

- `devtools_perf_list({tabId, sinceSeq?}) → {records, lastSeq}`
- `devtools_perf_history({url, limit? = 10}) → PerfSample[]` (máx. 20)
- `devtools:activity` trae `perf?: PerfRecord[]` (quedarse con la fila más
  nueva por `id`).
- `devtools_activity_clear({tabId, what: 'perf'})` vacía la lista de la
  pestaña (no el historial).
- Las peticiones de la pestaña Red ganan `timing.queueMs` y
  `timing.restricted` (fases retenidas por el navegador).

Tipos completos en el contrato TS de `devmcp/mod.rs`.

### Herramienta MCP `devtools_show` (grupo `read`)

Para demos, grabaciones y revisiones en vivo dirigidas por un agente:
`devtools_show({tabId, view: 'issues'|'network'|'console'|'performance',
requestId?, close?})` abre el cajón de DevTools de esa pestaña en la ventana
de Astral (trae el panel al frente) y muestra la vista pedida; `close: true`
lo cierra. Con `requestId` (el `id` de la petición o su `seq`, como los da
`network_requests`) selecciona esa petición en Red y abre su pestaña Tiempos.
Con `detail: 'timing'|'response'|'preview'` (junto a `requestId`) abre esa
pestaña del detalle; `preview` es la misma pestaña Response, que ya muestra el
JSON con sangría (#134). No hay forma de abrir Headers. Sigue la regla de
pestañas alcanzables (compartida con IA o dentro del
ámbito), sólo pestañas de navegador. No lee nada nuevo: devuelve lo que se
muestra (`{tabId, drawer, view, request?}`; método, URL y estado de la
petición sólo si el grupo `network` está activo). Rust emite
`devmcp:devtools-show` a la ventana principal y
`store/devtools-activity.ts` (`applyDevtoolsShow`) lo aplica.

### Pestaña Rendimiento del cajón

`apps/desktop/src/components/dev/devtools/PerfView.tsx` (reglas puras en
`lib/devtools-perf.ts`, estado en `store/devtools-activity.ts`):

- **Página actual**: TTFB, FCP, LCP, INP y CLS en fichas verde / ámbar / rojo
  con unidades; «No soportado por WebKit» o «Esperando…» en vez de un 0; el
  elemento LCP en palabras («la imagen hero.png»); fase cargando / cargada /
  final. La insignia de la pestaña cuenta las métricas malas.
- **Pistas** breves («LCP lento: la imagen hero.png tarda 3,2 s en
  aparecer.»), sólo con lo medido.
- **Cronología de la carga**: redirección, DNS, conexión, TLS, espera y
  descarga, con marcas de DOM interactivo, DOMContentLoaded, load, FCP y LCP.
- **Peso** por tipo de recurso (lo más pesado primero) y la nota de recursos
  sin `Timing-Allow-Origin`.
- **Últimas cargas de esta página** (`devtools_perf_history`): ↑ / ↓ frente a
  la carga anterior y la mediana; se vuelve a pedir cuando llega un documento
  nuevo de la página o cambia de fase.
- **Documentos de esta pestaña**: elegir uno lo muestra arriba.
- «Preguntar a la IA» y el resumen de la pestaña («Compartir con IA») llevan
  una sección de rendimiento y, si un agente alcanza la pestaña,
  `page_performance({tabId})`.

En la pestaña Red, el detalle de una petición dibuja sus fases (cola, DNS,
conexión, TLS, espera, descarga) en una barra apilada, igual que la barra de
su fila; si es de otro origen sin `Timing-Allow-Origin`, lo dice.

> **Señales de acción (#112).** El puntero, el destello y el anillo que ve quien
> mira una pestaña compartida no existen en `astral-test`: el runner headless no
> los dibuja ni espera por ellos, y los tiempos de las acciones no cambian. Ver
> [Astral_Developer.md](Astral_Developer.md) §3b.

## Plataformas (#34)

| | macOS | Windows | Linux |
|---|---|---|---|
| Canal MCP (puente `astral-mcp` ↔ app) | socket Unix (`LOCAL_PEERCRED`) | *named pipe* | socket Unix (`SO_PEERCRED`) |
| Motor de página (`devmcp/engine/`) | WebKit (`mac.rs`) | WebView2 por CDP (`cdp.rs`) | WebKitGTK (`gtk.rs`), ≥ 2.40 |
| Herramientas MCP, feed de DevTools, Error Inbox | Sí | Sí | Sí |
| Pruebas guardadas, ▶ Play, colecciones, entornos protegidos | Sí | Sí | Sí |
| Capturas (`screenshot`, informes) | Sí | Sí | Sí |
| Entrada de confianza (`isTrusted`) | `NSEvent` a la vista | `Input.dispatch*Event` | `GdkEvent` a la vista |
| Credenciales del llavero | Llavero de macOS | Administrador de credenciales | Secret Service (GNOME Keyring, KWallet) |
| Limpiar datos del sitio | Por dominio registrable | Por origen + cookies del host | Por dominio registrable |
| Rendimiento (`page_performance`) | Sin CLS, tareas largas ni memoria | Completo | Sin CLS, tareas largas ni memoria |
| Paneles ocultos fuera de pantalla | Sí | Sí | **No** (ver abajo) |
| Vídeo de las pruebas | MP4 (AVFoundation) | PNG animado | PNG animado |

Windows: compilado y con pruebas unitarias en CI; la verificación en una
máquina real sigue pendiente (#34). macOS y Linux: verificados de extremo a
extremo (ver «Verificación en Linux»). En Linux, verificado en X11 (Xvfb);
Wayland no verificado.

**Canal en Windows.** El pipe se llama `\\.\pipe\astral-dev-mcp-<hash>`,
derivado de la carpeta `dev` (la misma que guarda el token), así que el
puente lo encuentra igual que el socket: `--dir`, `ASTRAL_DEV_DIR` o la
carpeta de datos por defecto. Las comprobaciones son las del socket Unix:

1. La carpeta debe ser nuestra y no un enlace ni un *junction*; recibe una
   DACL protegida que solo da acceso a nuestro SID (el archivo del token la
   hereda). El pipe se crea con una DACL protegida igual,
   `PIPE_REJECT_REMOTE_CLIENTS` y `FILE_FLAG_FIRST_PIPE_INSTANCE`: si otro
   proceso ya tiene el nombre, Astral se niega en vez de unirse.
2. El proceso cliente (`GetNamedPipeClientProcessId`) debe correr con nuestro
   SID de usuario. El puente comprueba lo mismo del servidor **antes** de
   enviar el token, porque los nombres de pipe son globales a la máquina.
3. El token, como en el socket.

**Motor CDP.** WebView2 expone el protocolo de DevTools en la propia vista
(`CallDevToolsProtocolMethod`), sin abrir puertos. La lógica del protocolo
vive en `astral_mcp::cdp` (independiente de la plataforma, con tests) para
reutilizarla con un Chrome externo (fase 4):

- Mundo aislado `astral-devmcp`: `agent.js` se instala con
  `Page.addScriptToEvaluateOnNewDocument { worldName }` y las llamadas van a
  `Page.createIsolatedWorld` (el mismo mundo, por nombre) +
  `Runtime.callFunctionOn` con los argumentos por valor.
- Captura en el mundo de la página: `Runtime.evaluate`; los dos argumentos
  van como literales JSON de `serde_json`.
- Entrada de confianza (`isTrusted`): `Input.dispatchMouseEvent`,
  `Input.dispatchKeyEvent` e `Input.insertText`, sin necesidad de foco ni de
  ventana visible; así funciona escribir credenciales.
- Capturas con `Page.captureScreenshot`, recarga forzada con
  `Page.reload { ignoreCache }`.
- **Limpiar datos del sitio** es por *origen* (`Storage.clearDataForOrigin`)
  más las cookies que el navegador enviaría al host, no por dominio
  registrable como en WebKit. Cada perfil de pestaña es su propia carpeta de
  datos de WebView2, así que nunca toca otro perfil.

**Motor WebKitGTK (Linux, #34 fase 5).** El mismo motor que WebKit en
macOS, a través de la API nativa de webkit2gtk-4.1 que wry expone
(`with_webview` → `webkit2gtk::WebView`), así que casi todo es uno a uno con
`mac.rs`:

- Mundo aislado `astral-devmcp`: `agent.js` se instala como
  `WebKitUserScript` de ese mundo (`webkit_user_script_new_for_world`) en el
  `WebKitUserContentManager` de la vista, y las llamadas usan
  `webkit_web_view_call_async_javascript_function` con el nombre del mundo y
  los argumentos por valor (`a{sv}`), que espera las promesas como
  `callAsyncJavaScript`. La captura de red y consola va en el mundo de la
  página, igual que en macOS. `WebKitUserContentManager` no lista sus
  scripts, así que Astral guarda los suyos y los quita uno a uno
  (`remove_script`), sin tocar los de wry y Tauri.
- Esa llamada es de WebKitGTK **2.40**. Se resuelve en tiempo de ejecución
  (`dlsym`) en lugar de enlazarse, así que Astral arranca con un WebKitGTK
  más viejo y el modo Desarrollador dice qué falta (`platformSupported` es
  falso y la tarjeta lo explica). Ubuntu 22.04 y Debian 12 reciben WebKitGTK
  ≥ 2.40 con sus actualizaciones de seguridad.
- Entrada de confianza: `GdkEventButton`/`GdkEventKey` reales entregados a la
  vista con `gtk_widget_event` (el equivalente de `-[WKWebView mouseDown:]`),
  sin activar la ventana. Los caracteres van por su *keysym* y los pasa el
  método de entrada de GTK, así que funciona cualquier escritura (é, 日, 😀);
  los textos largos usan el comando de edición `InsertText` de WebKit.
- Capturas con `webkit_web_view_get_snapshot` (superficie cairo → PNG);
  recarga forzada con `webkit_web_view_reload_bypass_cache`.
- **Limpiar datos del sitio** con el `WebKitWebsiteDataManager` de la propia
  vista: los registros son los de WebKit, por dominio registrable, igual que
  en macOS. Un perfil de proyecto tiene su carpeta de datos, así que nunca
  toca otro perfil.
- Rendimiento: el mismo recolector de `agent.js`; WebKitGTK mide lo mismo que
  WebKit en macOS (TTFB, FCP, LCP, INP, Navigation y Resource Timing; no CLS,
  tareas largas ni memoria).
- Credenciales `{ "keychain": … }`: `keyring` con Secret Service
  (`linux-native-sync-persistent`). Hace falta un servicio de secretos
  desbloqueado (GNOME Keyring o KWallet, lo normal en un escritorio); sin él,
  `secrets.local.json` o `env` siguen funcionando.

**Paneles en Linux (`src/linux_panels.rs`).** Con `tauri-runtime-wry` 2.12,
un webview hijo en Linux se mete en la `GtkBox` de la ventana
(`WebviewKind::WindowChild` → `build_gtk(default_vbox)`), y ahí
`set_position`/`set_size` no hacen nada: los paneles se apilaban bajo la vista
principal y «ocultar» no los sacaba de la pantalla. Astral lo corrige en la
app: al crear el primer panel, la vista principal pasa a un `GtkOverlay` (en
el mismo hueco de la caja) con un `GtkFixed` encima marcado *pass-through*, y
cada panel se mueve de la caja a ese `Fixed`. Desde ahí `browser_tab_open`,
`browser_tab_set_bounds` y `browser_tab_hide` lo colocan con
`gtk_fixed_move` y lo dimensionan con `set_size_request`; ocultar lo aparca en
(-100000, -100000), como en macOS y Windows, así que sigue vivo para el
agente y el informe de entrada dice `onScreen: false`. Donde no hay panel, los
clics llegan a la vista principal. macOS y Windows no pasan por ese código.
`examples/linux_panels_probe.rs` lo comprueba bajo Xvfb: abre dos paneles,
mueve y redimensiona uno, oculta y vuelve a mostrar el otro, compara los
límites pedidos con los que GTK asignó, y hace clics X reales con `xdotool`
sobre la vista principal y sobre un panel.

### Verificación en Linux

Verificado en X11 (bajo Xvfb). Wayland no verificado.

Contenedor `rust:1-trixie` (WebKitGTK 2.54, Chromium 156) con los paquetes
del job de CI más `xvfb`, `dbus-x11` y `gnome-keyring`; los ejemplos de
`apps/desktop/src-tauri/examples/` corren con pestañas WebKitGTK reales bajo
`xvfb-run`, por el puente `astral-mcp` y su socket:

| Ejemplo | Cubre | Resultado |
|---|---|---|
| `devmcp_e2e` | Herramientas MCP, mundo aislado, red, consola, capturas, entrada de confianza (también no ASCII y en un panel oculto, fuera de pantalla), CSP estricta, navegación, Error Inbox | 77/77 |
| `devtools_feed_e2e` | Feed de DevTools a través de recargas | 8/8 |
| `saved_tests_e2e` | Prueba guardada con credencial de `secrets.local.json` | 13/13 |
| `collections_e2e` | Colecciones, entorno protegido (rechazo), historial | 19/19 |
| `test_runs_e2e` | Informes con capturas, vídeo (PNG animado), fallos con evidencia | 34/34 |
| `engine_e2e` | `open_tab`, `page_performance`, recarga forzada, limpiar datos, `screenshot`, credencial del llavero (Secret Service), ▶ Play iniciado por un agente | 26/26 |
| `linux_panels_probe` | Paneles colocados, redimensionados, ocultos y mostrados de nuevo; clics que atraviesan la capa de paneles | 9/9 |

`astral-test --engine cdp` corre en el mismo contenedor con el `chromium` de
apt (`doctor --probe` completo; colección `smoke` de
`crates/astral-test/fixtures/devlab-ci` 4/4).

## Viewports y validador de layout (#39)

Casi nunca se prueba en tamaño móvil, y los fallos típicos (elementos que se
montan, títulos que desbordan, texto ilegible, botones diminutos) llegan a
producción. Una prueba o una colección puede pedir uno o varios **viewports**,
y un **validador de layout** revisa la página tal como se ve en cada uno.

### Viewports

| Preset | Tamaño CSS | DPR | Táctil | User agent |
|---|---|---|---|---|
| `mobile` | 390×844 | 3 | sí | Safari de iPhone |
| `tablet` | 820×1180 | 2 | sí | el del motor |
| `desktop` | 1440×900 | 1 | no | el del motor |

Custom: `{ "width": 360, "height": 640, "dpr"?: 2, "touch"?: true, "userAgent"?: "…", "name"?: "phone-s" }`
(lados de 200 a 4096 px; DPR de 0,5 a 4; nombre por defecto `<ancho>x<alto>`).
Una lista tiene de 1 a 8 viewports con nombres distintos.

Dónde se declaran, de mayor a menor prioridad: `viewports` de la colección que
se ejecuta, `tests.<id>.viewports` de `config.json`, y `viewports` de la
cabecera de la prueba. Si no hay ninguno, todo funciona como antes: una
ejecución al tamaño propio del motor o del panel.

Los ejecutores expanden la **matriz prueba × viewport**: cada prueba en cada
uno de sus viewports antes de pasar a la siguiente. En `astral-test` cada celda
es un `test_start`/`test_end` con `viewport`, un `<testcase>` JUnit con sufijo
`[mobile]` y una carpeta `<out>/<id>@<viewport>/`; en una colección dentro de
Astral, cada celda es una fila de `perTest` con `viewport`. `test_run` hace una
sola ejecución (el `viewport` que se le pase, o el primero que declare la
prueba). El informe (`report.json`) guarda `viewport` con cómo se aplicó.

Cómo se aplica, por motor, sin esconder lo que no se emula:

| Motor | Tamaño | DPR | Táctil | User agent |
|---|---|---|---|---|
| `astral-test --engine cdp` (Chrome) | `emulated` (`Emulation.setDeviceMetricsOverride`) | `emulated` | `emulated` (`Emulation.setTouchEmulationEnabled`) | `emulated` (`Emulation.setUserAgentOverride`) |
| App (WKWebView, WebView2, WebKitGTK) | `resized`: el panel se redimensiona al tamaño CSS y recupera el suyo al terminar | `notEmulated` | `notEmulated` | `notEmulated` |
| `astral-test --engine lite` (Lightpanda) | lo que el motor acepte; lo que no, `notEmulated` | idem | idem | idem |

Además `emulation.measured` dice qué `innerWidth`×`innerHeight` y
`devicePixelRatio` vio la última página de la prueba (una página sin
`<meta name="viewport">` en `mobile` se maqueta más ancha, como en un móvil
real). En la app, mientras una ejecución tiene un panel redimensionado, el
cambio de tamaño de la ventana no lo deshace.

### El validador

Un único script (`crates/astral-mcp/js/layout.js`), el mismo en todos los
motores, mide la página como está renderizada y devuelve hallazgos:

| Regla | Qué detecta | Severidad |
|---|---|---|
| `horizontal-overflow` | La página es más ancha que el viewport; nombra el elemento que se sale (su caja o una palabra que no parte) | error |
| `overlap` | Texto o controles visibles que se tapan más de 1 px en ambos ejes (nunca ancestro/descendiente; respeta `layout.ignore`) | error |
| `text-clipped` | Texto cortado por `overflow: hidden/clip` (`scrollWidth > clientWidth`), o una palabra larga que desborda su caja. `text-overflow: ellipsis` y los contenedores con scroll no cuentan | error |
| `offscreen` | Un control interactivo parcial o totalmente fuera del viewport horizontal (no cuentan los que están dentro de un carrusel con scroll ni los «skip links» posicionados a la izquierda) | error |
| `tap-target` | Un objetivo táctil menor de 24×24 px (WCAG 2.2 AA) es error; menor de 44×44, aviso. Sólo en viewports táctiles; los enlaces dentro de una frase no cuentan; una casilla cuenta con su `<label>` | error / aviso |
| `small-text` | Texto con `font-size` calculado menor de 12 px, en pantallas de hasta 600 px de ancho | error |

Cada hallazgo trae `rule`, `severity`, `selector`, `rect` (px CSS, en
coordenadas del documento), `viewport`, un `message` corto en inglés y un
`fix` sugerido (`overflow-wrap: anywhere`, `hyphens: auto` con `lang` en
`<html>`, `min-width: 0` en el hijo flex/grid, `max-width: 100%`,
`font-size: clamp(…)`, `min-width/min-height: 44px`…). Los avisos no hacen
fallar. Con un motor que no maqueta (Lightpanda) el chequeo queda `skipped`
con su motivo, **nunca** `passed`.

Si el motor puede capturar, se guarda una captura de página completa con cada
hallazgo recuadrado (rojo los errores, ámbar los avisos) y la regla encima.

Tres formas de usarlo:

- **Paso de prueba**: `await astral.expect.layout({rules?, ignore?, maxFindings?})`
  (alias `astral.assertLayout`). Falla el paso con los errores; añade la
  captura recuadrada al paso y el chequeo a `report.layout`. Devuelve
  `{status, findings, errors, warnings, …}`; con `skipped` no lanza.
- **`layoutCheck: true`** en la cabecera, en `tests.<id>` o en la colección:
  al terminar la prueba con todos sus pasos en verde se añade un paso
  `Layout check [<viewport>]`, en cada viewport. Una prueba que ya falló no se
  revisa.
- **Herramienta MCP `layout_check({tabId, viewport?, rules?, ignore?, screenshot?, maxFindings?, project?})`**
  (grupo `read`; la captura necesita el grupo `screenshot`): para que un agente
  detecte el problema, arregle el CSS y vuelva a comprobar. Con `viewport`, el
  panel se dimensiona para el chequeo y después recupera su tamaño; el
  resultado dice qué se emuló.

`config.json`:

```json
{
  "collections": { "rwd": { "name": "Responsive", "tests": ["home", "checkout"], "viewports": ["mobile", "tablet", "desktop"], "layoutCheck": true } },
  "tests": { "pricing": { "viewports": ["mobile", { "name": "fold", "width": 280, "height": 653, "touch": true }] } },
  "layout": {
    "ignore": [".chat-widget", "#cookie-banner"],
    "thresholds": { "overlapPx": 1, "tapTargetMinPx": 24, "tapTargetWarnPx": 44, "minFontPx": 12 }
  }
}
```

Fixture: `tools/devlab/public/layout/broken.html` (titular que desborda, una
insignia sobre el botón, un botón de 16 px y texto de 10 px) y su gemelo
`clean.html`, que pasa en los tres presets; las pruebas `layout-clean` y
`layout-broken` y la colección `layout` de
`crates/astral-test/fixtures/devlab-ci`.

Fuera de alcance por ahora: comparación visual píxel a píxel contra una
referencia.

## Fuera de la app: `astral-test` (#37)

Las mismas pruebas se ejecutan sin Astral, en CI o en el bucle de un agente,
con `astral-test run` (Lightpanda o un Chrome ya instalado, nunca descargado;
NDJSON, JUnit, `report.json`/`report.html` por prueba). Las credenciales del
llavero no están disponibles fuera de la app: en CI se usan referencias `env`
(`ASTRAL_TEST_*`) o `local`. Detalles en [Astral_Test_Runner.md](Astral_Test_Runner.md).

## Prueba de extremo a extremo

`apps/desktop/src-tauri/examples/saved_tests_e2e.rs` guarda una prueba con una
credencial `{ "local": … }` para `demo@devlab.test`, la ejecuta contra DevLab
con `test_run` y comprueba que la contraseña llega a la página y a ningún otro
sitio (respuestas MCP, carpeta del informe, log de auditoría).

`apps/desktop/src-tauri/examples/collections_e2e.rs` (#36) comprueba sobre
DevLab, por MCP: el orden de una colección y su pestaña compartida, el
informe de la colección y sus enlaces, que en un entorno protegido se omite
la prueba que no es `readOnly` y se rechaza su `test_run` (también con una
URL suelta en el origen protegido), y `test_history` por entorno.
`apps/desktop/src-tauri/examples/engine_e2e.rs` comprueba además (#39) que
`layout_check` con `viewport: "mobile"` redimensiona el panel, informa DPR,
táctil y user agent como `notEmulated`, encuentra los fallos de
`/layout/broken.html`, devuelve el panel a su tamaño y que `clean.html` pasa en
los tres presets. Se lanza
igual que el anterior (con `HOME` y `ASTRAL_DEV_DIR` temporales; la ruta del
socket debe ser corta).
