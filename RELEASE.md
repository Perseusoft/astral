# Astral — Release Guide

## How to cut a release

1. Make sure `CHANGELOG.md` → `## [Unreleased]` says, for users, what this
   release changes (`### Added` / `### Changed` / `### Fixed`). The bump refuses
   an empty `[Unreleased]`. These notes are what installed copies show — in
   Settings before updating (`latest.json` → `notes`) and in "What's new" after.
2. Check, then bump every version source in one go:

   ```bash
   cargo xtask preflight            # versions agree + gitleaks (staged + commits since last tag)
   cargo xtask bump 0.2.0 --check   # dry run: lists every file it would change
   cargo xtask bump 0.2.0           # Cargo.toml, tauri.conf.json, prism snapshots,
                                    # Cargo.lock, CHANGELOG [Unreleased] -> [0.2.0] - today
   ```

   Never edit the version by hand: the release workflow refuses a tag that does
   not match `tauri.conf.json` and `Cargo.toml`.
3. Commit the bump: `git commit -am "chore: 0.2.0 — <one line>"`
4. Tag and push: `git tag v0.2.0 && git push --tags`

`cargo xtask release-notes 0.2.0` prints that version's CHANGELOG section — the
same text the workflow puts in `latest.json`. gitleaks is required locally
(`brew install gitleaks`); its config is `.gitleaks.toml`, and historical false
positives are listed by fingerprint in `.gitleaksignore`.

The CI workflow (`.github/workflows/release.yml`) detects any `v*` tag, builds `.dmg` / `.msi` / `.AppImage` / `.deb` across macOS (arm64 + x86_64), Ubuntu 22.04, and Windows, and uploads them to Cloudflare R2 under `astral-releases/<version>/`, together with `latest.json` (the updater manifest) at that path and at `astral-releases/latest.json`. It also publishes `astral-test` to R2 under `astral-test/`. The workflow can also be triggered manually via `workflow_dispatch` for testing; it must be dispatched from a tag, not a branch.

The workflow does not create a GitHub Release: `tauri-action` runs without `tagName` or `releaseId`, and no other step publishes one. Downloads come from R2 (`downloads.astrallab.dev`). If a GitHub Release page is wanted, it is created by hand.

The workflow does not mark pre-releases. A tag with a hyphen (e.g. `v0.2.0-beta.1`) passes the tag check, but is built and uploaded the same way, and the unconditional upload step overwrites `astral-releases/latest.json`, which is the manifest the updater reads. Do not tag a pre-release unless you want it to become the advertised latest.

## The gateway ships before the desktop, and the release checks it

A desktop build calls the gateway by route name. The two halves ship through
different pipelines, and only one of them can be fixed afterwards: a gateway is
one redeploy, an installed build is on someone's machine until they update it.

So a build released against a gateway that does not yet have a route it calls
404s on that feature for every user, forever. `POST /v1/web/search` is the
case that happened: the BYOK web-mode change added it to both halves, the client
words a non-2xx from it as "nothing was searched", and a desktop build released
first would have been a browser that silently stopped searching the web with no
error naming the gateway anywhere.

The release now refuses to publish in that situation.

| Piece | Where |
|---|---|
| The gate | `.github/workflows/release.yml` — job `gateway-contract`, re-run in `upload` before the first R2 write |
| What must be served, and how it may be probed | `scripts/gateway-contract.mjs` |
| The routes the client actually calls | `scripts/gateway-client-routes.mjs` — scanned out of the client, not typed by hand |
| The pin that keeps those two in step | `scripts/gateway-contract.test.mjs` (runs in `pnpm test`) |

Run it yourself at any time — it reads production and costs nothing:

```bash
node scripts/check-gateway-contract.mjs                       # the real production gateway
node scripts/check-gateway-contract.mjs --base-url http://localhost:4030
node scripts/check-gateway-contract.mjs --drill               # watch the gate fail, on purpose
```

**When it fails, the fix is always the same order**: deploy the gateway
(`.github/workflows/deploy-gateway.yml`), confirm the route answers, re-run the
release. Never the other way round.

The deploy scripts (`deploy.sh` and the `deploy-gateway` workflow) fix the ownership of the `astral-gateway-metering` volume themselves, with the image they just built; there is no manual `chown` step.

### What this does not cover

- **An older installed build against a newer gateway.** The other direction of
  the same problem, and nothing protects it today: a user on v0.1.7 keeps
  calling whatever routes v0.1.7 was compiled with, so removing or renaming a
  gateway route breaks every copy already in the field. The rule that follows
  from that is a gateway one: routes are additive, and an old route stays
  mounted until nobody is running a build that calls it. A release gate cannot
  enforce it. A capability handshake — the gateway publishes what it serves, the
  client checks at startup and degrades with a sentence instead of a silence —
  would cover both directions, and is the larger change this gate was chosen
  over.
- **Whether a handler is correct.** Ten of the eleven probes prove only that
  something is mounted at the path (an empty POST body, refused by the route's
  own schema, reaching no provider). Proving more means paying for a model on
  every tag. `/v1/web/search` is the exception and is probed for real, because
  it is a search fetch and zero tokens.
- **A route assembled from pieces.** The scanner reads a path written as a
  literal after the gateway base. `` `${base}/v1/${kind}/action` `` would be
  invisible to it, and the contract would have to name that route by hand.

## La clave de app del gateway

El gateway solo atiende a instalaciones de Astral. Cada petición del escritorio
lleva `X-Gateway-Sig` (HMAC con una **clave de app** compilada en el binario) y,
además, la prueba de la instalación (`X-Astral-Install-Sig`, Ed25519). Contrato:
`docs/Astral_Repo_Guide.md`, sección «Acceso del escritorio al gateway».

Un instalador sin la clave no puede firmar y el gateway lo rechazaría: quedaría
fuera. Por eso el release **falla** si falta.

| Pieza | Dónde |
|---|---|
| Secreto del repositorio | `ASTRAL_GATEWAY_APP_KEY` (>= 32 caracteres, sin espacios ni saltos de línea) |
| Variable del repositorio | `ASTRAL_GATEWAY_APP_KID` (`[A-Za-z0-9_-]{1,16}`): el id con el que el gateway conoce esa clave |
| Quién la lee | `apps/desktop/src-tauri/build.rs`, solo en el paso `Build Tauri app` de `release.yml` |
| Cómo se exige | ese paso fija `ASTRAL_GATEWAY_REQUIRE_KEY: "1"`; con el secreto o la variable vacíos, `build.rs` aborta con un mensaje claro |
| Caché y artefactos | el paso `Cache Cargo` del job `build` no guarda caché (`save-if: false`) y un paso `if: always()` borra `target/**/build/astral-desktop-*/out/gateway_app_key.rs` (la clave enmascarada y su máscara) después de compilar. Solo ese paso recibe el secreto; `ci.yml` y `release-dry-run.yml` no. Lo comprueba `tests/shipped_config.rs` |
| Quién no la exige | `release-dry-run.yml`, `ci.yml` y las compilaciones locales: no fijan nada y compilan sin clave (el cliente no envía `X-Gateway-Sig`) |

La clave queda en el binario enmascarada (XOR con una máscara aleatoria por
compilación), de modo que `strings` no la muestra. Es una barrera contra la
extracción casual, no una caja fuerte: quien ejecuta la app puede leerla de la
memoria. Nunca se imprime ni se registra, y se registra en `astral_mcp::redact`
para que no salga por MCP.

**Rotación (un `kid` nuevo por release que cambie la clave):**

1. Genera una clave nueva: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. En el gateway y en Sentinel, **añade** la clave nueva con un `kid` nuevo
   (`GATEWAY_API_KEYS=viejo:...,nuevo:...`, `SENTINEL_APP_KEYS` igual) y
   despliega. El servidor sigue aceptando el `kid` anterior.
3. En GitHub, actualiza el secreto `ASTRAL_GATEWAY_APP_KEY` y la variable
   `ASTRAL_GATEWAY_APP_KID` y publica el release.
4. Retira el `kid` anterior del servidor solo cuando las versiones antiguas ya se
   hayan actualizado (mira las versiones que siguen llamando). Retirarlo antes
   deja fuera a quien no haya actualizado.

El gateway se despliega antes que el escritorio, como siempre (sección anterior).

## Puesta en marcha del gate (0.2.2)

El orden importa: cada paso depende del anterior y tiene una comprobación antes
de pasar al siguiente. Los valores van en el host del gateway y de Sentinel,
nunca en el repositorio.

1. **Despliega el gateway y Sentinel nuevos sin variables nuevas.** Los clientes
   antiguos siguen igual. Va primero porque la lista CORS del gateway antiguo no
   incluye `x-astral-install-sig`: una 0.2.2 contra él falla en el preflight del
   webview. Comprobación: `/health` responde 200 y el preflight permite las tres
   cabeceras (`node scripts/check-gateway-contract.mjs` lo comprueba al publicar).
2. **Fija el secreto `ASTRAL_GATEWAY_APP_KEY` y la variable
   `ASTRAL_GATEWAY_APP_KID` en GitHub y publica la 0.2.2** (sección anterior).
   Sin ellos el release falla a propósito. Comprobación: el paso
   `Build Tauri app` termina y el contrato del gateway pasa.
3. **Fija `GATEWAY_API_KEYS` con ese `kid` JUNTO CON `GATEWAY_SIG_MODE=optional`.**
   Las claves solas significan `required` de inmediato y dejarían fuera a las
   0.2.1. Un `kid` que falte en la lista da `401 unknown_kid` a cada llamada de
   una 0.2.2, también bajo `optional`. Una `GATEWAY_API_KEY` heredada sin
   `GATEWAY_SIG_MODE` explícito hace que el gateway se niegue a arrancar.
   `NODE_ENV=production` y el par `SENTINEL_APP_KEYS`/`SENTINEL_SIG_MODE`
   pueden fijarse ya en este paso (el escritorio publicado aún no llama a las
   rutas de autenticación de Sentinel). Comprobación: una 0.2.2 chatea con el
   nivel gratuito y el log del gateway no muestra `bad_signature`.
4. **Cuando el actualizador haya movido a los usuarios, `GATEWAY_SIG_MODE=required`.**
   Una 0.2.1 pierde el nivel gratuito y muestra «gateway unreachable»; BYOK
   sigue funcionando. Comprobación: mira qué versiones siguen llamando antes de
   cambiarlo.
5. **`GATEWAY_INSTALL_MODE=required`.** Las rutas de pago exigen la credencial
   de instalación. Comprobación: el log de arranque lo muestra y una 0.2.2
   sigue chateando.
6. **`GATEWAY_INSTALL_POP=required`.** Las instalaciones sin clave (de 0.2.1)
   deben volver a inscribirse. Comprobación: sin `GATEWAY_SIG_MODE=required` el
   gateway avisa de que la prueba de posesión no demuestra que sea Astral.

Limitación conocida: con `GATEWAY_SIG_MODE=required` y
`GATEWAY_INSTALL_MODE=optional`, una 0.2.2 que no puede inscribirse (5
inscripciones por IP y día detrás de un NAT compartido, o arranque sin red)
conserva el chat, pero sus funciones de panel (lector, traducción, voz, edición
de gráficos) se rechazan hasta que se inscribe. BYOK no se ve afectado.

Revocar una instalación no es un candado: una instalación revocada no puede
volver a inscribirse con la misma clave (`401 install_invalid`, `revoked`), pero
una reinstalación que genera una clave nueva es una instalación nueva, acotada
solo por los topes de inscripción.

## Herramientas de desarrollo en las tres plataformas (0.2.1)

Desde 0.2.1 la release publica, además de los instaladores, las herramientas de
desarrollo y pruebas para macOS, Windows y Linux:

| Pieza | Cómo se publica | Dónde |
|---|---|---|
| `astral-mcp` (puente MCP) | Dentro de cada instalador, como `externalBin` de Tauri (`tauri.sidecar.conf.json`, sólo en el job `build`) | `Astral.app/Contents/MacOS/astral-mcp`, junto a `astral.exe` (MSI y NSIS), `/usr/bin/astral-mcp` (.deb y AppImage) |
| `astrald` (servicio en segundo plano, #160) | Segundo `externalBin` en el mismo `tauri.sidecar.conf.json`, mismo job `build` | Junto a `astral-mcp`: `Astral.app/Contents/MacOS/astrald`, junto a `astral.exe` (MSI y NSIS), `/usr/bin/astrald` (.deb y AppImage) |
| `astral-test` (ejecutor headless) | Descarga propia, jobs `build-astral-test` + `upload-astral-test` | `astral-test/` en el mismo bucket (abajo) |

El job `build` comprueba que el puente está dentro de **todos** los
instaladores antes de subir nada: firmado en el `.app` (macOS), en el `.deb` y
en el AppImage (`--appimage-extract`, Linux), y en el MSI (instalación
administrativa `msiexec /a`) y el NSIS (`7z l`) en Windows; donde el runner
puede ejecutarlo, también `astral-mcp --version`. Lo mismo vale para `astrald`:
presente y firmado en el `.app` (más `astrald --version`), en el `.deb` y el
AppImage (`scripts/ci/check-linux-bundles.sh`), y en el MSI y el NSIS.

**Actualizar con el servicio instalado.** La app registra `astrald` como
LaunchAgent (macOS), unidad systemd de usuario (Linux) o tarea programada
(Windows, no verificado en una máquina real, #34). En los tres sistemas el
servicio sale solo tras 5 minutos sin conexiones (idle exit). Según el sistema:

- **macOS y Linux:** al actualizar, un servicio en marcha **sigue ejecutándose**
  con el binario antiguo (el archivo se reemplaza, el proceso conserva el
  suyo) hasta su salida por inactividad; no se mata. La siguiente conexión hace
  que launchd o systemd lancen el binario nuevo. Si la unidad apunta a la copia
  privada (`~/.local/lib/astral/astrald` en un AppImage, o una app fuera de un
  sitio fiable), la app la rehace al arrancar cuando sus bytes cambian.
- **Windows:** un `astrald.exe` en marcha no se puede reemplazar. El
  actualizador de la app (que instala el MSI) ejecuta antes `schtasks /End /TN
  \Astral\astrald` (`Supervisor::stop_for_update`, errores ignorados), y el
  instalador NSIS hace lo mismo en su gancho (`installer-hooks.nsh`). Un MSI
  lanzado a mano, fuera de la app, no tiene ese paso y depende de la salida
  por inactividad. El puente vuelve a arrancar la tarea con `schtasks /Run`
  cuando la necesita. No verificado en Windows (#34): sólo se compila y se
  prueba la orden en CI.

Por eso `astrald` y `astral-mcp` se versionan juntos con la app (`cargo xtask
bump` no tiene nada extra que tocar: ambos usan la versión del workspace).

### Texto «What's new» del MCP (#167)

`crates/astral-mcp/whats-new.md` se escribe **a mano** en cada release: ninguna
herramienta lo reescribe. Su primera línea es `New in X.Y.Z`. Paso de release:
antes de `cargo xtask bump X.Y.Z`, reescribe ese archivo con lo que ganan los
agentes en X.Y.Z (en inglés, es lo que ve el cliente MCP). `cargo xtask bump
X.Y.Z --check` imprime un `WARNING: manual edit needed` si la primera línea no
nombra X.Y.Z, y `cargo xtask preflight` (también en el job `preflight` de la
release) falla si el archivo nombra una versión **anterior** a la del árbol: un
release no puede salir con el texto de la anterior. Un texto escrito por
adelantado (versión posterior a la del árbol) pasa.

### astral-test en R2

`build-astral-test` compila `astral-test` (`--release --locked`) para
`aarch64-apple-darwin`, `x86_64-apple-darwin` (cruzado en el runner arm64),
`x86_64-unknown-linux-gnu` (en ubuntu-22.04: glibc ≥ 2.35) y
`x86_64-pc-windows-msvc`, y lo empaqueta con
`scripts/ci/package-astral-test.sh`: un `.tar.gz` (un `.zip` en Windows) con
el binario en la raíz, más su `.sha256`.

**Windows es opcional** hasta que se verifique (#34): la pata Windows de
`build-astral-test` lleva `continue-on-error`, y si no deja su `.zip` el
manifiesto se publica sin `windows_x64` (con un aviso en el log) y se borra
`astral-test/latest/astral-test-x86_64-pc-windows-msvc.zip` para que el nombre
estable no sirva un binario de otra versión. macOS y Linux siguen siendo
obligatorios. El instalador de escritorio de Windows (job `build`) no cambia:
se publica desde v0.1.x.

`upload-astral-test` (depende sólo de `preflight` y de ese build: un fallo de
astral-test no frena los instaladores, ni al revés) comprueba cada archivo
contra la suma calculada en su runner, escribe y valida el manifiesto con
`scripts/ci/astral-test-manifest.sh` (jq escribe, python juzga) y sube, con los
mismos secretos `R2_*` y el mismo bucket que `upload`:

```text
astral-test/<version>/astral-test-<version>-<triple>.{tar.gz,zip}   inmutable (max-age 1 año)
astral-test/<version>/SHA256SUMS
astral-test/<version>/latest.json                                  manifiesto de esa versión
astral-test/latest/astral-test-<triple>.{tar.gz,zip}               nombre estable (max-age 300)
astral-test/latest/SHA256SUMS
astral-test/latest.json                                            el manifiesto; se sube el ÚLTIMO
```

`astral-releases/` (instaladores y manifiesto del updater) no se toca desde
estos jobs.

**Formato del manifiesto** (`schema: 1`, ejemplo completo en
`.github/astral-test-manifest.example.json`, comprobado por
`apps/landing/src/data/downloads.test.ts`):

```json
{
  "schema": 1,
  "name": "astral-test",
  "version": "v0.2.0",
  "date": "2026-11-09T12:00:00Z",
  "base_url": "https://downloads.astrallab.dev/astral-test/v0.2.0",
  "latest_url": "https://downloads.astrallab.dev/astral-test/latest",
  "checksums": "SHA256SUMS",
  "assets": {
    "macos_arm":   { "target": "aarch64-apple-darwin", "file": "astral-test-v0.2.0-aarch64-apple-darwin.tar.gz",
                     "latest": "astral-test-aarch64-apple-darwin.tar.gz", "sha256": "<hex>", "size": 5242880 },
    "macos_intel": { "target": "x86_64-apple-darwin", "…": "…" },
    "linux_x64":   { "target": "x86_64-unknown-linux-gnu", "…": "…" },
    "windows_x64": { "target": "x86_64-pc-windows-msvc", "file": "astral-test-v0.2.0-x86_64-pc-windows-msvc.zip", "…": "…" }  // opcional
  }
}
```

- URL de una versión: `${base_url}/${assets[k].file}`; la más reciente:
  `${latest_url}/${assets[k].latest}`. `file` y `latest` son nombres sin `/`.
- `schema` sube si se renombra o quita un campo; añadir campos no lo cambia.
- `macos_arm`, `macos_intel` y `linux_x64` siempre están; `windows_x64` puede
  faltar. Un lector debe tratar una clave ausente como «no disponible en esta
  versión». Las pruebas del script están en
  `scripts/ci/astral-test-manifest.test.mjs` (corren en `pnpm test`).
- La landing enlaza el nombre estable (`ASTRAL_TEST_LATEST_BASE` en
  `apps/landing/src/data/downloads.ts`), así que no necesita leer el
  manifiesto. CORS: la regla de `infra/r2/cors.json` es de todo el bucket, así
  que `astral-test/latest.json` también se puede leer desde la landing sin
  cambiar nada.

**Tras publicar v0.2.1**, comprobar y activar las descargas:

```bash
curl -fsS https://downloads.astrallab.dev/astral-test/latest.json | jq .version
curl -fsSI https://downloads.astrallab.dev/astral-test/latest/astral-test-x86_64-unknown-linux-gnu.tar.gz | head -1
```

y poner en `ASTRAL_TEST_PUBLISHED` (`apps/landing/src/data/downloads.ts`) las
claves que tenga `assets` en ese manifiesto: sin `windows_x64` si faltó, y la
fila de Windows sigue como «Coming soon». Las filas son HTML estático, así que
no pueden leer el manifiesto en tiempo de ejecución; esta lista es su copia.

### Lo que CI comprueba en cada PR

| Job (`ci.yml`) | SO | Qué demuestra |
|---|---|---|
| `test-rust` | ubuntu | clippy + `cargo test --all` |
| `check-rust (…)` | windows, macos | `cargo check --all-targets`, clippy, `cargo test -p astral-mcp -p astral-test`, `cargo test -p astral-desktop` |
| `e2e-runner (…)` | ubuntu, windows, macos | `astral-test` en release + DevLab + el Chrome del runner: `doctor --probe` y la colección `smoke` del fixture (4/4); sube `junit.xml` y los informes |
| `desktop-e2e (…)` | windows, macos, ubuntu | `collections_e2e`: la app Tauri real con pestañas WebView2/WKWebView/WebKitGTK, MCP por el puente, contra DevLab. Ubuntu bajo `xvfb-run` hasta que llegue el motor de Linux (`feat/linux-gtk-engine`) |

Además, el workflow `release-dry-run.yml` hace en la rama ubuntu lo mismo que la
release (sidecar, `tauri build --config …/tauri.sidecar.conf.json`, comprobación
del puente en `.deb` y AppImage, `latest.json` y su validador con
`--partial linux`) sin secretos de firma ni subidas: usa una clave de firma
desechable generada en el job. Corre en los PR que tocan `Cargo.toml`,
`Cargo.lock`, `**/package.json`, `pnpm-lock.yaml`, `tauri*.conf.json`,
`CHANGELOG.md` o `release.yml`, y en cada push a `main`. Los pasos compartidos
viven en `scripts/ci/` (`build-sidecar.sh`, `check-linux-bundles.sh`,
`release-platforms.sh`, `build-release-manifest.sh`,
`validate-release-manifest.py`) y los llaman los dos workflows, para que no se
desvíen.

`cargo xtask preflight` (y el job `preflight` de la release, con
`--checks-only`) comprueba antes de cualquier build: versiones, notas del
CHANGELOG (sin `## ` dentro, tope de tamaño), mismo major.minor entre los crates
`tauri*` de `Cargo.lock` y los `@tauri-apps/*` de `pnpm-lock.yaml`, y que los
workflows instalen el Rust que fija `rust-toolchain.toml`, y que
`crates/astral-mcp/whats-new.md` no sea más antiguo que la versión del árbol.

Las pruebas del gateway (`packages/astral-gateway`) usan `bun test` y corren en
el job `test-gateway`; no están en los scripts de pnpm. `pnpm test:all` ejecuta
vitest y las pruebas de componentes Solid.

**Windows es informativo** hasta que se verifique (#34): no hay entorno Windows
antes de 0.2.0, así que los tres jobs de Windows (`check-rust`, `e2e-runner`,
`desktop-e2e`) llevan `continue-on-error`. Se ejecutan y dan señal real, pero
no bloquean `main` ni la release. Lo mismo para `desktop-e2e (ubuntu)`.

Los dos e2e son scripts que se ejecutan igual en local:

```bash
cargo build --release -p astral-test
ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' scripts/ci/astral-test-e2e.sh target/release/astral-test
scripts/ci/desktop-e2e.sh collections_e2e          # Linux: xvfb-run -a scripts/ci/desktop-e2e.sh
```

`Demo1234!` es la contraseña de la cuenta demo que DevLab siembra
(`tools/devlab/server.mjs`): un valor público del fixture, no un secreto; por
eso va en el `env:` del workflow y no en `secrets`.

## Unsigned builds — user bypass instructions

Builds are currently unsigned. Users need a one-time bypass:

**macOS** — Gatekeeper blocks the first open:
1. Right-click `Astral.dmg` in Finder, choose **Open**.
2. Click **Open** in the warning dialog.
3. The app is now trusted and opens normally from then on.

**Windows** — SmartScreen shows "Windows protected your PC":
1. Click **More info**.
2. Click **Run anyway**.

**Linux** — No prompt. Mark the AppImage executable first: `chmod +x Astral_*.AppImage`.

## Future signing

### Apple Developer certificate (macOS notarization)

Once an Apple Developer account ($99/year) is available, generate a Developer ID Application certificate, export it as a `.p12`, and store it in GitHub Secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`). Fill in `signingIdentity` and `providerShortName` in the `bundle.macOS` section of `tauri.conf.json`. The Tauri action picks them up automatically. See https://tauri.app/distribute/sign/macos/ for the full procedure.

### SignPath.io Foundation (Windows code signing)

SignPath.io offers free code signing for open-source projects through their Foundation program (https://signpath.io/code-signing-for-open-source/). After approval, configure the GitHub Actions integration and set `certificateThumbprint` in `bundle.windows` of `tauri.conf.json`. This removes the SmartScreen warning for end-users.

## In-app updates

Astral checks for updates by itself and installs them. The user sees a dot on
the settings button and a **Version** card at the top of Settings → General
that always says which build is running and whether a newer one exists.

### Download hosts (#154)

Releases are served from `downloads.astrallab.dev`, the primary host. The old
host, `downloads.perseusoft.tech`, must stay as a second custom domain of the
same R2 bucket (`astral-storage`, same paths) until the owner retires it, which
is a matter of months: every installed app up to 0.2.11 has it baked in as its
only updater endpoint, and those apps cannot learn a new one before they update.
From the version that ships this change on, `plugins.updater.endpoints` lists
the new host first and the old one second, as a fallback (Tauri tries them in
order).

One-time Cloudflare step for the owner, before the next release: R2 → bucket
`astral-storage` → Settings → Custom Domains → Add `downloads.astrallab.dev`
(the `astrallab.dev` zone must be on the same account). Bucket CORS rules apply
to both hosts, so `infra/r2/README.md` needs no second run.

The `preflight` job runs `scripts/ci/check-release-hosts.sh` first: it fails the
release if either host does not serve `astral-releases/latest.json`, so a missing
custom domain stops a release before any build starts. The scripts read the
hosts from `scripts/ci/release-host.sh`; the landing has its own constant
(`apps/landing/src/data/downloads.ts`), and `shipped_config.rs` keeps the
updater endpoints in step with it.

**What the fallback covers.** The old host is a fallback for the update check
only. Installers (`platforms.*.url` in `latest.json`) are fetched from the
primary host, so both hosts must stay up: the legacy one for apps up to 0.2.11
and as the second endpoint, the primary one for every download.

**Do not merge until the new host answers.** `deploy-landing.yml` runs
`scripts/ci/check-release-hosts.sh` before it deploys, so a push to `main` that
touches `apps/landing/**` fails while `downloads.astrallab.dev` does not serve
`astral-releases/latest.json`. Add the custom domain first, then merge. The
check also fails if the two hosts report different `version` values (the wrong
bucket or a stale manifest). It follows redirects (https only, at most three) and
logs a redirected host as such.

**No interstitials.** Keep the `astrallab.dev` zone security settings (Bot Fight
Mode, Under Attack Mode, challenge rules, WAF) from serving a 200 interstitial or
challenge page on the downloads host. The updater stops at a 200 response whose
body is not JSON and does not try the fallback endpoint; a challenge page would
silently stop updates. Exempt `downloads.astrallab.dev` if needed.

**Later, optional: retire the old host as a redirect.** Once most installs have
moved past 0.2.11, the owner may turn `downloads.perseusoft.tech` into a redirect
to the new host. Use a 302 first (not a 301, which clients cache for good), keep
the path and the query string (`?src=update`, `?src=web`; the counter reads it),
and test it with an installed 0.2.11 doing a real update check before relying on
it. Only then consider a 301. `check-release-hosts.sh` already passes a redirected
legacy host.

### How the pieces fit

```
tauri.conf.json  plugins.updater.endpoints  ──►  https://downloads.astrallab.dev/astral-releases/latest.json
                 (second, fallback)         ──►  https://downloads.perseusoft.tech/astral-releases/latest.json  (same bucket)
                 plugins.updater.pubkey          (the one manifest, shared with the download page)
                        │                                   │
                        │                        platforms["darwin-aarch64"].url ──► Astral_vX.Y.Z_aarch64.app.tar.gz
                        └──── verifies ──────────────────────┘ .signature
```

| Piece | Where |
|---|---|
| Plugin registration | `apps/desktop/src-tauri/src/main.rs` — `tauri_plugin_updater::Builder` |
| Check / install commands | `apps/desktop/src-tauri/src/commands/update.rs` |
| UI state | `apps/desktop/src/store/updates.ts` |
| UI | `apps/desktop/src/components/settings/UpdateRow.tsx` |
| Manifest built | `.github/workflows/release.yml` → *Build the release manifest* |
| Manifest shape | `.github/release-manifest.example.json` (parsed by tests on both sides) |

### One manifest, two consumers

`latest.json` answers two questions from one document:

- the **download page** (`apps/landing/src/components/Download.tsx`, and
  `packages/uadp-renderer/src/lib/release-manifest.ts` for in-app download
  rows) reads `version`, `date`, `notes`, `base_url`, `assets`;
- the **updater** reads `version`, `pub_date`, `notes`, `platforms`.

Neither parser minds the other's keys. A second file for the updater was
rejected: two documents describing one release can disagree about it silently,
and the failure mode of that disagreement is an update offer pointing at an
artifact that was never uploaded. Three things keep the single file honest:

1. `the_updater_reads_the_same_manifest_the_download_page_does`
   (`apps/desktop/src-tauri/tests/shipped_config.rs`) fails if the endpoint is
   ever repointed away from the URL the download page reads — so the two-file
   world cannot be entered one file at a time.
2. The *Verify the release manifest parses* CI step fails the release if
   `platforms` is missing, incomplete, unsigned, or pointing outside the
   release folder — and still fails it for everything `assets` could get wrong.
3. `apps/desktop/src-tauri/tests/release_manifest.rs` parses the example
   manifest through `tauri_plugin_updater::RemoteRelease` — the plugin's own
   type — and `release-manifest.test.ts` parses the same file through the
   download page's parser.

### What `createUpdaterArtifacts: true` actually produces

**Tauri 2 signs the installers where they are.** It does not repackage them.
The only new file is the macOS `.app.tar.gz`; everywhere else the updater's
download *is* the installer, with a `.sig` next to it:

```
macOS    Astral.app.tar.gz          + .sig    ← the one archive
Linux    Astral_X_amd64.AppImage    + .sig
         Astral_X_amd64.deb         + .sig
         Astral-X.x86_64.rpm        + .sig    ← signed, not distributed
Windows  Astral_X_x64_en-US.msi     + .sig
         Astral_X_x64-setup.exe     + .sig
```

The `.tar.gz`/`.zip` shapes described in `tauri-bundler`'s
`updater_bundle.rs` — `*.AppImage.tar.gz`, `*.msi.zip`, `*-setup.nsis.zip` —
are the **`"v1Compatible"`** output. That mode exists to migrate off Tauri 1 and
this project has never been on it. v0.1.6 was written against those names, found
nothing to match, and the validator refused to publish the manifest.

We use the native shapes rather than switching to `"v1Compatible"`, because the
plugin treats them as first-class: it chooses how to install by **sniffing the
bytes**, not by reading the name. `Update::extract` on Windows tries
`infer::archive::is_zip`, then `is_exe`/`is_msi`; `install_appimage` on Linux
tries `infer::archive::is_gz` and otherwise writes the bytes straight over the
running AppImage. The archive branches are the compatibility path. Switching
would also *lose* the `.deb` update path, which only exists because Tauri 2
signs the `.deb` itself.

### Which platforms can update in place

| Target key | Artifact | How it installs |
|---|---|---|
| `darwin-aarch64`, `darwin-x86_64` | `Astral_vX.Y.Z_<arch>.app.tar.gz` | Bundle swapped in place, app restarts itself |
| `windows-x86_64`, `windows-x86_64-msi` | `Astral_vX.Y.Z_windows.msi` | `msiexec /passive`, relaunches |
| `windows-x86_64-nsis` | `Astral_vX.Y.Z_windows-setup.exe` | NSIS `/P /UPDATE /R`. Optional — we ship the MSI |
| `linux-x86_64-appimage` | `Astral_vX.Y.Z_linux.AppImage` | Written over the running AppImage |
| `linux-x86_64-deb` | `Astral_vX.Y.Z_linux.deb` | `dpkg -i` via `pkexec` — **asks for a password** |
| `.rpm` installs | *(not published)* | We build and sign one, but never upload it |

A `.deb` install updates itself. `bundle_type()` reads a string the bundler
patches into each package's *own* copy of the executable — the Linux leg logs
three `Patching … with bundle type information` lines, one per package — so a
`.deb` really does report `deb` and resolve its own key. Telling those users
their package manager would handle it was false: nobody packaged Astral for apt,
they downloaded a `.deb` from this site, and nothing would ever have updated it.
Settings warns about the password prompt before the button is pressed
(`UpdateStatus.requires_privileges`). On a machine with no polkit agent the
plugin falls back to a terminal `sudo` a windowed app cannot show, and the
install will appear to hang — the one rough edge on this path.

There is still **no bare `linux-x86_64` key**. Every Linux install we ship now
resolves its own specific key, so the fallback is only ever reached by something
we did not publish — an RPM, an unknown architecture. Whatever it named would be
written over the executable path, which for a package install is a root-owned
`/usr/bin/astral`. Its absence turns that into a failure before anything is
downloaded. The CI validator rejects a manifest that adds it.

Because `platforms` now points at installers rather than at per-platform
archives, two entries can be swapped and still look plausible — and the plugin
would install the wrong package type rather than fail. The validator and
`release_manifest.rs` both pin the artifact extension each target must name.

### macOS: notarization and the in-app update

The macOS bundle is **not notarized** and is ad-hoc signed
(`bundle.macOS.signingIdentity: "-"` — see `src-tauri/SIGNING.md`). Two
consequences, and they point in opposite directions:

- **The in-app update is not blocked by it.** Gatekeeper's notarization check
  runs on files carrying `com.apple.quarantine`, which a *browser* sets on a
  download. The updater fetches the tarball with its own HTTP client and
  replaces the bundle with `std::fs::rename`
  (`tauri-plugin-updater/src/updater.rs`, macOS `install_inner`) — no
  quarantine attribute, no assessment, no prompt. So an update installs cleanly
  on a Mac where the original `.dmg` needed a right-click → Open.
- **Which is also the trap.** Users who cannot get *past* Gatekeeper on the
  first download never reach the updater at all. Notarization is still the
  thing that matters most for macOS adoption; the updater does not substitute
  for it.
- A third, smaller one: replacing the bundle changes its ad-hoc code signature,
  and macOS binds keychain ACLs to the signature. Expect BYOK keys to re-prompt
  after an in-app update until a real Developer ID is in use.

### `requireSignedVersion` is off, and why

The plugin can refuse an update whose signature was not made for the version
the manifest announces — the only defence against a tampered manifest pairing a
new version number with an older, genuinely signed artifact. It reads that
version from the signature's trusted comment, and the Tauri CLI we build with
(2.10.1) writes only `timestamp:<unix>\tfile:<name>`
(`tauri-cli/src/helpers/updater_signature.rs`). Turning the flag on today makes
**every** update fail with `MissingSignedVersion`.

Check whether a newer CLI records it, against any release artifact:

```bash
base64 -d < Astral_vX.Y.Z_aarch64.app.tar.gz.sig | sed -n 3p
# trusted comment: timestamp:1791403830	file:Astral.app.tar.gz
#                                                              ^ no `version:` yet
```

When that line gains a `version:` field, add `"requireSignedVersion": true` to
`plugins.updater` and re-sign every release users can still update from.

### The signing key

`TAURI_SIGNING_PRIVATE_KEY` is the highest-stakes secret in this project.
The matching public key is compiled into every binary already in users' hands,
and the signature is the only thing between a user and arbitrary code running
as them. It is strictly more dangerous than the gateway secret or the R2
credentials.

- It lives in GitHub Secrets and nowhere else. Never in the repo, never in a
  `run:` body, never in a log.
- `the_release_workflow_never_echoes_the_signing_key`
  (`tests/shipped_config.rs`) fails if its name appears anywhere in
  `release.yml` but an `env:` binding.
- `the_updater_public_key_is_a_minisign_public_key` fails if what is committed
  as `pubkey` is a *secret* key.
- Rotating it strands every installed copy: they verify against the old public
  key and will refuse anything signed with the new one. A rotation means a new
  `pubkey` in `tauri.conf.json`, a new release built with it, and every user
  re-downloading by hand. Treat it as unrotatable in practice and protect it
  accordingly.

A key/pubkey mismatch does not fail the build — the CLI only warns:

```
Warn The updater secret key from `TAURI_SIGNING_PRIVATE_KEY` does not match the
     public key from `plugins > updater > pubkey`.
```

**Read the release log for that line.** If it is there, the release is
unusable as an update and the only symptom on a user's machine is a failed
verification after a full download.

### Verifying a release end to end

Only two releases can prove an updater, because an updater can only be proven
by updating. Say `v0.1.6` then `v0.1.7`:

1. **Before tagging**, confirm `latest.json` is live and well-formed, on the
   primary host and on the legacy one (`scripts/ci/check-release-hosts.sh` does
   both reads):
   `curl -s https://downloads.astrallab.dev/astral-releases/latest.json | jq 'keys, (.platforms | keys)'`
   — expect `assets` *and* `platforms`, the latter with six or seven targets.
2. Tag `v0.1.6`. In the **build** matrix logs, check *List produced bundles*:
   the "Updater artifacts and signatures" section must be non-empty on all four
   legs, and *Finished N updater signature(s)* must appear with no key-mismatch
   warning.
3. In the **upload** job, *Upload updater artifacts to R2* must list six
   uploads (`.app.tar.gz` ×2, `.msi`, `-setup.exe`, `.AppImage`, `.deb`), one
   `Skipping … .rpm` line, and *Verify the release manifest parses* must print
   the manifest with seven `platforms` entries.
4. Install `v0.1.6` on each platform from the download page. Open Settings →
   General: it must say "You are running Astral 0.1.6. This is the latest
   version."
5. Tag `v0.1.7` (any trivial change; bump `tauri.conf.json` *and* the workspace
   `Cargo.toml`).
6. With `v0.1.6` still running, reopen Settings → General. Within a minute of
   pressing **Check for updates** it must say "Astral 0.1.7 is available."
   The dot appears on the settings button after the automatic check, 8 s after
   launch.
7. Press **Update now**. Watch the progress line, then the restart. Reopen
   Settings: "You are running Astral 0.1.7."
8. On the `.deb` install, step 7 must show the password-prompt warning, then a
   polkit dialog, then the new version. On an **RPM** or an unpublished
   architecture, step 6 must instead read "This copy of Astral is updated by
   whatever installed it" — not an error.

If step 6 says nothing is available, read `~/.local/share/astral/astral.log`
(`~/Library/Application Support/astral/astral.log` on macOS) — the check logs
its outcome and the reason, which is the difference between "no newer version"
and "the endpoint could not be parsed".
