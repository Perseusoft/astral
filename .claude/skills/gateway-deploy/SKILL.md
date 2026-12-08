---
name: gateway-deploy
description: 'Environment variables, app-signature rollout, key rotation and the first-time checklist for deploying astral-gateway and astral-sentinel. Use when deploying or configuring the gateway or Sentinel, setting or explaining a GATEWAY_*, SENTINEL_*, JWT_* or LLM_* variable, rotating GATEWAY_API_KEYS or SENTINEL_APP_KEYS, or turning on GATEWAY_SIG_MODE / GATEWAY_INSTALL_MODE / GATEWAY_INSTALL_POP. Not for the desktop release (release skill).'
---

# Gateway and Sentinel deployment

> Moved here from `CLAUDE.md`. The always-on safety rules stay in `CLAUDE.md` → "Gateway and Sentinel deployment".

## Environment variables

The `packages/astral-gateway` server reads these env vars at boot. Set them on the
production host (systemd unit / container env / hosting panel), never commit them.

#### Required

> **NVIDIA NIM free tier is NOT permitted in production defaults** — it forbids serving real end-users. Add manually only if you have an NVIDIA AI Enterprise license.

| Variable | Notes |
|----------|-------|
| `JWT_SECRET` | Min 32 chars. Must match `astral-sentinel`. Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Rotate = log out all clients. |
| `LLM_PROVIDER_CHAIN` | Ordered, comma-separated. Default when unset: `groq,cerebras,gemini,ollama`. |
| `LLM_GEMINI_API_KEY` | Google AI Studio key (when `gemini` in chain). Free tier available. |
| `LLM_GROQ_API_KEY` | Groq key (when `groq` in chain). Free tier available at console.groq.com. |
| `LLM_CEREBRAS_API_KEY` | Cerebras key (when `cerebras` in chain). Free tier available at cloud.cerebras.ai. |
| `LLM_MISTRAL_API_KEY` | Mistral AI key (when `mistral` in chain). Paid key required. |
| `LLM_DEEPSEEK_API_KEY` | DeepSeek direct API key (when `deepseek-direct` in chain). Paid key required. |
| `LLM_XAI_API_KEY` | xAI Grok key (when `xai` in chain). Paid key required. |
| `LLM_OPENROUTER_API_KEY` | OpenRouter key (when `openrouter` in chain, grants access to 200+ models). Paid key required. |
| `LLM_NVIDIA_API_KEY` | NVIDIA NIM key. Enterprise license required for production use. |
| `NODE_ENV` | Set to `production` — unlocks fail-closed paths (refuses `dev-token` fallback). |

#### Recommended

| Variable | Default | Notes |
|----------|---------|-------|
| `GATEWAY_PORT` | `4030` | |
| `GATEWAY_ALLOWED_ORIGINS` | `http://localhost:1420` | Comma-separated. Add your deployed Tauri origin. Browsers cannot hold the app key, so there is no web origin to allow. |
| `UADP_BASE_URL` | `https://uadp.perseusoft.tech` | |
| `UADP_DEV_TOKEN` | — | Bearer sent to UADP services. In `production` it MUST be set or the gateway refuses to hit UADP. No more silent `dev-token`. |
| `GATEWAY_LLM_RATE_LIMIT` | `20` | `/v1/llm` per-IP requests per minute. |
| `GATEWAY_MAX_BODY_BYTES` | `6291456` | Server-wide request body cap (6 MiB, answered 413 before any hook runs). The largest legitimate body is `POST /v1/agent/readability` with client-fetched `html` (schema cap 1,000,000 characters; JSON spends at most 6 bytes per character, so the worst case is about 6.01 MB and the default covers it, see `packages/astral-gateway/src/limits.ts`). |
| `GATEWAY_MAX_UADP_BYTES` | `10485760` | 10 MB cap on UADP response bodies (DoS protection). |
| `GATEWAY_MAX_HISTORY` | `20` | Sliding window of user/assistant turns kept per agent call. |
| `GATEWAY_LLM_MAX_TOKENS` | `2000` | |
| `GATEWAY_API_KEYS` | unset | App keys for the `astral-gw/2` request signature, `kid:secret[,kid:secret…]`, each secret at least 32 chars. More than one kid = rotation overlap. Unset = the signature check is off. See "App signature and install proof" below. |
| `GATEWAY_SIG_MODE` | `required` when a `GATEWAY_API_KEYS` key is set | `required` refuses an unsigned request; `optional` lets an absent `X-Gateway-Sig` pass (a present one must verify). |
| `GATEWAY_INSTALL_MODE` | `optional` | `off`, `optional` or `required`. `required` demands the install credential on paid paths; see the posture below. |
| `GATEWAY_INSTALL_POP` | `optional` | `required`: enrolment needs a `public_key` and every paid call needs a valid `X-Astral-Install-Sig`. In `optional`, an install that enrolled a key must still prove it; installs enrolled without one pass. `GATEWAY_INSTALL_MODE=off` with `GATEWAY_INSTALL_POP=required` is refused at boot (no call could ever present a credential). Without `GATEWAY_SIG_MODE=required` it only proves a key, not an Astral build, and the gateway warns. |
| `GATEWAY_BROWSER_FALLBACK` | `true` | `false` disables the headless-browser fallback that renders caller-named pages inside the container. |
| `GATEWAY_LLM_TEMPERATURE` | `0.3` | |
| `GATEWAY_TRUSTED_USER_IDS` | empty | Comma-separated Sentinel user ids treated as paid/trusted. A valid Sentinel JWT alone does not lift the free-tier limits (registration is free); only listed ids do. |
| `GATEWAY_LLM_ALLOWED_MODELS` | empty | `provider:model,provider:model`. A caller-supplied model is honoured only if it is the provider's configured model or listed here; otherwise the configured model is used. |
| `JWT_ISSUER` | `astral-sentinel` | Expected `iss`. Must match `astral-sentinel`. |
| `JWT_AUDIENCE` | `astral` | Expected `aud`. Must match `astral-sentinel`. |
| `JWT_REQUIRE_ISS_AUD` | `false` | `true` rejects tokens without `iss`/`aud`. Off by default so tokens issued before the claims existed (1 h TTL) stay valid; set it once they have expired. Claims that are present are always checked. |

#### Sentinel (`packages/astral-sentinel`)

| Variable | Default | Notes |
|----------|---------|-------|
| `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_REQUIRE_ISS_AUD` | see above | Same values as the gateway. |
| `SENTINEL_ALLOWED_ORIGINS` | `http://localhost:1420` | CORS allowlist, comma-separated. `tauri://localhost` and `http(s)://tauri.localhost` are always allowed. |
| `SENTINEL_MAX_BODY_BYTES` | `1048576` | Server-wide request body cap (1 MB). |
| `SENTINEL_MAX_HISTORY_ROWS` | `5000` | Per-user cap on stored history rows; the oldest are pruned past it. |
| `SENTINEL_APP_KEYS` | unset | App keys for the same signature with the service label `astral-sentinel/2` (`kid:secret[,kid:secret…]`), checked with an empty install id on every state-changing route except the account-token routes listed in `OPEN_ROUTES` (profile, connectors, config, agents, shortcuts, history, logout). The gated routes are therefore, in practice, `POST /v1/auth/register`, `/challenge` and `/verify`, and those are the only ones the desktop signs. Unset = off. |
| `SENTINEL_SIG_MODE` | `required` when a key is set | Same semantics as `GATEWAY_SIG_MODE`. |
| `SENTINEL_STRICT_REGISTRATION` | `false` | `true` requires full WebAuthn attestation verification on `/auth/register`. |
| `SENTINEL_MAX_CHALLENGES_PER_CLIENT` | `5` | Pending login challenges per client; at the cap a client replaces its own oldest one, never another client's. |

#### App signature and install proof

What the gate is, and what it is not: a key compiled into a desktop binary can be extracted by someone who tries hard enough, so it is a gate and not secrecy. What it gives is that a bare gateway URL is useless, every install is metered, and the keys rotate per release. An operator can revoke an install, and a revoked install cannot re-enrol with the same key; a reinstall that generates a new key is a new install, bounded only by the enrolment caps (`GATEWAY_ENROLL_PER_IP_DAY`, `GATEWAY_ENROLL_GLOBAL_DAY`). The web playgrounds were removed because a browser can never hold such a key.

Every cost- or fetch-bearing route (`POST /v1/llm`, `/v1/chat`, `/v1/chat/simple`, `/v1/chat/stream`, `/v1/agent/*`, `/v1/uadp/translate`, `/v1/tts`, `/v1/prism/*`, `/v1/mark/resolve`, `/v1/web/search`, `GET /v1/llm/providers` and `/models`, and `POST /v1/install/enroll` and `/refresh`) needs `X-Gateway-Sig: v2.<kid>.<unix_ms>.<hex HMAC-SHA256>` over the canonical string `astral-gw/2 \n METHOD \n path+query \n unix_ms \n sha256(raw body) \n install id`. The first line of the canonical string is the service label: `astral-gw/2` for the gateway and `astral-sentinel/2` for Sentinel, so a signature made for one does not verify at the other. A new `POST` route is gated by default; only the operator-token routes (`/v1/install/revoke`, `/restore`) are exempt. `HEAD` is gated like `GET`. Under `GATEWAY_SIG_MODE=required` an unsigned request is refused without its body being read. Every gated `POST` except `/v1/install/enroll`, `/refresh` and the operator routes also needs the install credential and proof; `/v1/agent/readability`, `/v1/mark/resolve`, `/v1/web/search` and `/v1/prism/refract` spend no paid request but are rate-bounded per install. The open GETs (`/health`, `/v1/chat/providers`, `/v1/tts/voices`, `GET /v1/mark/<key>`, `/v1/quota`) need nothing. Clock tolerance is 120 s either way, and a refusal for it carries `server_time` so the client can retry once on a corrected clock.

`X-Astral-Install-Sig` (Ed25519 over the same canonical string with the install id) proves the caller holds the private key whose public half the install enrolled; see `GATEWAY_INSTALL_POP`.

Rollout order, short version (the reasons and the check before each step are in `RELEASE.md`, "Puesta en marcha del gate"): (1) deploy the new gateway and Sentinel with no new variables; (2) set the GitHub secret `ASTRAL_GATEWAY_APP_KEY` and variable `ASTRAL_GATEWAY_APP_KID` and release 0.2.2; (3) set `GATEWAY_API_KEYS` (with that kid) together with `GATEWAY_SIG_MODE=optional`, never the keys alone, which mean `required` at once; (4) once the updater has moved users, `GATEWAY_SIG_MODE=required` (0.2.1 loses the free tier; BYOK keeps working); (5) `GATEWAY_INSTALL_MODE=required`; (6) `GATEWAY_INSTALL_POP=required`. A leftover legacy `GATEWAY_API_KEY` without an explicit `GATEWAY_SIG_MODE` makes the gateway refuse to boot. Known limitation: under `GATEWAY_SIG_MODE=required` with `GATEWAY_INSTALL_MODE=optional`, a 0.2.2 install that cannot enrol (5 enrolments per address per day behind a shared NAT, or an offline start) keeps chat but its panel features (reader, translate, speech, chart edit) are refused until it enrols; BYOK is unaffected.

Target production posture: `GATEWAY_API_KEYS` set, `GATEWAY_SIG_MODE=required`, `GATEWAY_INSTALL_MODE=required`, `GATEWAY_INSTALL_POP=required`, `NODE_ENV=production`, and `SENTINEL_APP_KEYS` set. With none of the new variables set, behaviour is unchanged; in production the gateway and Sentinel print a boot warning for each weaker setting.

#### Rotation procedure (`GATEWAY_API_KEYS`, `SENTINEL_APP_KEYS`)

Keys rotate per release: a build carries one kid, the server accepts several at once.

```bash
# 1. Generate the new secret (never commit it)
NEW=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")

# 2. Add it as a second kid on the server, keeping the old one, and restart:
#    GATEWAY_API_KEYS=k1:<old>,k2:$NEW        (same for SENTINEL_APP_KEYS)
# 3. Build the next release with the new kid and secret
#    (ASTRAL_GATEWAY_APP_KID=k2, ASTRAL_GATEWAY_APP_KEY=$NEW, CI secrets).
# 4. When the releases that carry k1 are no longer in use, drop k1 from the
#    variable and restart. Those builds then get 401 bad_signature "unknown_kid".
```

#### First-time deployment checklist

1. Provision `JWT_SECRET` on the gateway AND `astral-sentinel` — same value.
2. Provision LLM provider keys.
3. Set `NODE_ENV=production` and `UADP_DEV_TOKEN=<real-uadp-bearer>` — production code refuses the `dev-token` fallback.
4. Recommended production posture: `GATEWAY_API_KEYS`, `GATEWAY_SIG_MODE=required`, `GATEWAY_INSTALL_MODE=required` and `GATEWAY_INSTALL_POP=required` (each new variable only after the desktop build that signs has shipped and is in use), and `JWT_REQUIRE_ISS_AUD=true` once both services set `JWT_ISSUER` and `JWT_AUDIENCE`. These are recommendations: the defaults stay permissive so installed desktops keep working, and in production the gateway only prints a boot warning for each open one (also `GATEWAY_BROWSER_FALLBACK` on); it does not refuse to boot. Sentinel warns the same way for `SENTINEL_APP_KEYS` unset, `SENTINEL_SIG_MODE` not `required`, `JWT_REQUIRE_ISS_AUD` and `SENTINEL_STRICT_REGISTRATION`. The gateway ships before the desktop (`RELEASE.md`): an old desktop does not sign, so turning on `required` before the new build is in circulation locks it out.
5. Add the client origins (the desktop Tauri origin) to `GATEWAY_ALLOWED_ORIGINS`.
6. The metering volume `astral-gateway-metering` must be writable by uid 10001. `deploy.sh` and `deploy-gateway.yml` set that before they replace the container; if a manual `docker run` leaves it unwritable, run `docker run --rm -v astral-gateway-metering:/v alpine chown -R 10001:10001 /v` as a fallback.
7. Confirm `/health` returns 200 and `/v1/chat/providers` lists the configured providers.
8. `cargo build --release` works without extra feature flags — `identity-broker` now uses the `keyring` crate (v3) for real OS keychain storage and no longer requires `--features identity-broker/stub`.
