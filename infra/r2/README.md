# R2 bucket configuration

The `astral-storage` R2 bucket serves desktop release artifacts at
`downloads.astrallab.dev` (primary) and `downloads.perseusoft.tech` (legacy: the
updater endpoint of apps up to 0.2.11; keep it as a custom domain of the bucket
until the owner retires it). The landing page (`astrallab.dev`)
fetches `astral-releases/latest.json` from JS to render the dynamic
download CTA, which requires CORS headers that R2 does **not** send by
default.

## Apply CORS rules

You need: R2 access key + secret with permission on the bucket, and the
account ID. Run from the repo root:

```bash
export AWS_ACCESS_KEY_ID=<R2_ACCESS_KEY_ID>
export AWS_SECRET_ACCESS_KEY=<R2_SECRET_ACCESS_KEY>
export AWS_DEFAULT_REGION=auto
export R2_ACCOUNT_ID=<your-account-id>

aws s3api put-bucket-cors \
  --bucket astral-storage \
  --cors-configuration file://infra/r2/cors.json \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

# Verify
aws s3api get-bucket-cors \
  --bucket astral-storage \
  --endpoint-url "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
```

After applying, a quick browser-side test:

```bash
curl -sI -H "Origin: https://astrallab.dev" \
  https://downloads.astrallab.dev/astral-releases/latest.json \
  | grep -i access-control
```

You should see `access-control-allow-origin: https://astrallab.dev`.

## Allowed origins

| Origin | Why |
|--------|-----|
| `https://astrallab.dev` | Production landing |
| `https://astral.perseusoft.tech` | Previous landing domain (now redirects to `astrallab.dev`) |
| `https://www.astral.perseusoft.tech` | www variant |
| `https://perseusoft.tech` | Apex domain (in case CTA is embedded) |
| `http://localhost:4321` | Astro dev server |
| `http://localhost:1420` | Tauri dev server |

Add more if you deploy preview environments.

## Contador de descargas

Un Worker opcional delante de `astral-releases/*` cuenta descargas y actualizaciones por
sistema operativo, sin guardar IP ni identificadores: `infra/downloads-counter/README.md`.
Por eso `platforms.*.url` de `latest.json` lleva `?src=update` y la landing añade `?src=web`.

## Dominios personalizados

Los dos hosts son dominios personalizados de este único bucket, con rutas
idénticas (#154). Para añadir el host principal: panel de Cloudflare → R2 →
bucket `astral-storage` → Settings → Custom Domains → Add
`downloads.astrallab.dev`. La zona `astrallab.dev` debe estar en la misma cuenta
de Cloudflare. No quites `downloads.perseusoft.tech`: es el endpoint del
actualizador de las apps hasta la 0.2.11 y el respaldo de las posteriores. Las
reglas CORS de arriba pertenecen al bucket y valen para ambos hosts.
`scripts/ci/check-release-hosts.sh` comprueba que los dos responden, siguen
redirecciones y devuelven la misma versión. Ver "Download hosts (#154)" en
`RELEASE.md`.

### Inventario de Cloudflare (27 nov 2026, #154)

- El bucket `astral-storage` tiene tres dominios personalizados:
  `downloads.perseusoft.tech` (heredado), `downloads.astrallab.dev` (principal,
  añadido el 27 nov 2026) y `releases.astrallab.dev` (existía antes y el código
  no lo usa: candidato a eliminar). Los tres tienen TLS mínimo 1.0.
- La URL pública `r2.dev` está activada. Es una tercera puerta que esquiva los
  dominios personalizados y el futuro contador: se recomienda desactivarla.
- El CORS del bucket permite GET y HEAD desde `astral.perseusoft.tech`,
  `www.astral.perseusoft.tech`, `perseusoft.tech`, `astrallab.dev`,
  `www.astrallab.dev`, `staging.astrallab.dev`, `localhost:4321` y
  `localhost:1420`.
- No hay reglas de caché, WAF, redirección ni Worker en ninguno de los dos hosts
  de descargas.
- Browser Integrity Check está desactivado en `perseusoft.tech` y activado en
  `astrallab.dev`. Falta una Configuration Rule que lo desactive para
  `downloads.astrallab.dev` (pendiente, paso del propietario).
