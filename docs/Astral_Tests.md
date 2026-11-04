# Pruebas reproducibles en Astral (#32)

Una **prueba guardada** es un script de `run_script` (con `astral.test` /
`astral.step` / `astral.expect`) más unos metadatos: nombre, ticket, entorno,
credenciales que usa, modo de grabación, autor y fechas. Cualquier agente la
puede repetir (`test_run`) y el dueño del ticket la puede **ver ejecutarse**:
el agente llama a `test_open_in_astral`, Astral abre el panel de Pruebas con la
prueba cargada y en pausa, y el usuario pulsa **▶ Play** (cámara lenta, pausa y
paso a paso). El agente nunca inicia esa ejecución: Play es también el control
de seguridad.

Código: `crates/astral-mcp/src/{project,saved,savedexec,prompts}.rs` (motor) y
`apps/desktop/src-tauri/src/devmcp/saved_tests.rs` (comandos Tauri, contrato TS).

## Dónde se guardan

| Tipo | Ruta | Vida |
|---|---|---|
| De proyecto | `<proyecto>/.astral/tests/<id>.astral.js` | Versionada con el repo |
| Temporal | `<data_dir>/astral/tests/<id>.astral.js` | Caduca (`ttlDays`, por defecto 7, máx. 90); se borra al arrancar Astral |

`<data_dir>` es `~/Library/Application Support` en macOS. El `id` es el slug del
nombre (`[a-z0-9-]`), único entre las pruebas del proyecto y las temporales.

El archivo es un script normal con los metadatos en un comentario inicial:

```js
/* astral-test {"version":1,"id":"login-demo","name":"Login demo","ticket":"Perseusoft/astral#31","env":"local","credentials":["devlab.demo"],"record":"actions","author":"agent","client":"claude-code","createdAt":1793800000000,"updatedAt":1793800000000,"temporary":false} */
return await astral.test('Login demo', async () => {
  await astral.step('Abrir', () => astral.navigate({url: astral.url('/login')}));
  await astral.step('Entrar', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Correo electrónico'}, credential: 'devlab.demo', field: 'username'});
    await astral.fill({locator: {role: 'textbox', name: 'Contraseña', exact: true}, credential: 'devlab.demo', field: 'password'});
    await astral.click({locator: {role: 'button', name: 'Iniciar sesión'}});
    await astral.expect.url('/account');
  });
}, {record: 'actions'});
```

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
    "staging": { "baseUrl": "https://staging.devlab.test" }
  },
  "defaultEnv": "local",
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
| `envs` | `{ "<nombre>": { "baseUrl": "http(s)://…" } }` | Sin usuario ni contraseña en la URL |
| `defaultEnv` | string | Debe existir en `envs`; si falta se usa el primero (orden alfabético) |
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

## Herramientas MCP (grupo `tests`)

| Herramienta | Qué hace |
|---|---|
| `test_save({name, script, ticket?, temporary?, ttlDays?, record?, env?, replace?, project?})` | Valida que el script compila y que sólo usa credenciales declaradas; guarda |
| `test_list({ticket?, project?})` | Pruebas del proyecto y temporales, con `lastRun` |
| `test_get({id, project?})` | Metadatos, código, pasos y últimas ejecuciones |
| `test_run({id, env?, record?, tabId?, slowMoMs?, timeoutMs?, project?})` | La ejecuta (abre pestaña en `baseUrl` si no se da `tabId`) y devuelve el resumen |
| `test_delete({id, confirm?, project?})` | Temporales directamente; de proyecto con `confirm: true` |
| `test_open_in_astral({id, env?, project?})` | Evento `tests:open`: la UI muestra la prueba en pausa; no la ejecuta |
| `astral_project_info({project?})` | Raíz, entornos, nombres de credenciales y si sus secretos están configurados |

Prompt MCP: `create-test-for-ticket` (`ticket`, `flow?`, `env?`). Ayuda:
`astral.help('tests')`. Las instrucciones del servidor piden a cualquier
agente que ofrezca guardar el flujo como prueba ligada al ticket, use
credenciales por nombre y ofrezca `test_open_in_astral`.

## Panel de Pruebas (comandos Tauri, ventana principal)

Contrato TypeScript completo en `apps/desktop/src-tauri/src/devmcp/saved_tests.rs`.

- `tests_list`, `tests_get`, `tests_run({id, env?, record?, slowMoMs? = 600, stepMode?, projectRoot?, tabId?}) → {runId, tabId}`
  — abre una pestaña visible en el `baseUrl` del entorno (como `open_tab`) y
  ejecuta en segundo plano. Requiere Desarrollador con scripts y pruebas activos.
- `tests_pause` (antes de la siguiente acción), `tests_step` (ejecuta un
  `astral.step` y se detiene antes del siguiente), `tests_resume` (sale del modo
  paso a paso), `tests_stop` (termina; el informe queda marcado como detenido).
- `tests_open_report({runId, reveal?, video?})`.
- Eventos: `tests:progress`, `tests:finished`, `tests:open` (también para las
  ejecuciones que lanza un agente con `test_run`).
- Proyectos y credenciales: `astral_projects_list/add/remove`,
  `astral_config_get(projectRoot)` (nombres y si cada secreto está puesto,
  nunca valores), `astral_secret_set({projectRoot, credential, field, value})`
  y `astral_secret_clear` (llavero o `secrets.local.json`; las referencias
  `env` se rechazan).

## Prueba de extremo a extremo

`apps/desktop/src-tauri/examples/saved_tests_e2e.rs` guarda una prueba con una
credencial `{ "local": … }` para `demo@devlab.test`, la ejecuta contra DevLab
con `test_run` y comprueba que la contraseña llega a la página y a ningún otro
sitio (respuestas MCP, carpeta del informe, log de auditoría).
