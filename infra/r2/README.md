# R2 bucket configuration

The `astral-storage` R2 bucket serves desktop release artifacts at
`downloads.perseusoft.tech`. The landing page (`astrallab.dev`)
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
  https://downloads.perseusoft.tech/astral-releases/latest.json \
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
