# @astral/uadp-anime-guide

Un canal UADP de anime: catálogo por temporada, calendario de emisión, lista de episodios, arte y sinopsis, con una acción de *ver* que **enlaza al servicio con licencia** (Crunchyroll, Netflix, Hulu, Prime Video…). No reproduce nada, no incrusta nada, no publica ninguna URL de stream.

Es la primera implementación real de `uadp:channel` (`docs/UADP_Channel.md`) y la forma honesta de "empezar por Crunchyroll": Crunchyroll no tiene API pública ni reproductor incrustable, así que lo que Astral puede hacer legítimamente es una **guía de TV** — navegar aquí, ver donde están los derechos (`docs/Astral_Streaming_DRM.md`).

## Fuente de datos: AniList

Evaluado el 2026-10-12 frente a Jikan (API no oficial de MyAnimeList). Se eligió AniList porque:

| | AniList (`graphql.anilist.co`) | Jikan (`api.jikan.moe/v4`) |
|---|---|---|
| Disponibilidad medida | Respondió todas las sondas en < 1 s | DNS resolvió; el TCP connect no completó en 4 intentos de 25 s |
| Una temporada + calendario + enlaces de distribución | 1 petición GraphQL | 3–4 peticiones REST por título |
| Enlaces a distribuidores | `externalLinks[type=STREAMING]`, curados por moderadores; `streamingEpisodes` con página y miniatura por episodio (Crunchyroll) | `/anime/{id}/streaming` |
| Límite de peticiones | **30/min** medido en la cabecera `x-ratelimit-limit` (documentado: 90/min nominal, "degradado a 30"); 429 + `Retry-After` + 1 min de bloqueo al excederlo | 3/s, 60/min (documentado; no se pudo medir) |
| Términos (docs.anilist.co/guide/terms-of-use) | Gratis para uso no comercial y comercial < 150 USD/mes; prohibido usarla como almacenamiento o acumular datos; una app con "AniList" en el nombre debe decir que es no oficial | MIT; los datos son de MAL y aplican sus términos |
| CORS | `access-control-allow-origin: *` | — |

Cómo se respetan los términos: caché en memoria de 10 minutos para coalescer peticiones idénticas (`TTL_MS`), nada en disco, ningún recorrido masivo; cada objeto lleva `derived.by: "service"` y `derived.from: <página de AniList>`, y las `ai_hints` ordenan acreditar a AniList. El servicio se llama *Anime Guide*, no lleva "AniList" en el nombre.

**Ninguna de las dos APIs devuelve streams.** Los agregadores que sí lo hacen (envoltorios de gogoanime/zoro, Consumet) quedan fuera por diseño; véase `src/licensed.ts`.

## La restricción absoluta: sin fuentes sin licencia

- El único lugar que construye un enlace de *ver* es `licensedWatchOn()` en `src/licensed.ts`, y solo lo hace para un host de `LICENSED_DISTRIBUTORS` (titulares de derechos y sus distribuidores con licencia).
- Todo `playback` que emite el servicio es `mode: "origin"`, `reason: "licensing"`. Los campos `url` y `embed_url` nunca se rellenan; no hay ruta de código que pueda llevar un stream.
- `tests/map.test.ts` barre cada cadena de cada objeto producido a partir de las grabaciones reales y falla si aparece un contenedor de vídeo, un host de agregador, o cualquier host que no sea AniList o un distribuidor de la lista.
- Un enlace `STREAMING` que llegue a los datos de AniList apuntando a un host fuera de la lista se descarta en silencio (hay un test que lo inyecta y lo comprueba).

## Qué publica

| Ruta | Devuelve | Nodo |
|---|---|---|
| `/.well-known/uadp.json` | Manifest (`UadpManifestSchema` válido, navegación lintada en CI) | — |
| `/uadp/v1/channel` | 1 × `uadp:channel` con 4 *rails*: hoy, esta temporada, la próxima, buscar | `channel` |
| `/uadp/v1/schedule?day=YYYY-MM-DD` | `uadp:schedule_entry[]` del día UTC (hoy si falta) | `schedule` |
| `/uadp/v1/season?season=2026-fall` | `uadp:media_item[]` de tipo `series`, por popularidad (temporada actual si falta) | `season` |
| `/uadp/v1/series/:id` | 1 × `uadp:media_item` tipo `series` | — |
| `/uadp/v1/series/:id/episodes` | `uadp:media_item[]` tipo `episode`, solo los que tienen página con licencia | — |
| `/uadp/v1/search?q=` | `uadp:media_item[]` | — |
| `/uadp/v1/auth/challenge` | Un nonce. Ningún endpoint exige token; el reto existe para que un cliente que siempre firma tenga qué firmar | — |

Paginación por cursor opaco (`{ "p": n }` en base64url). Un 429 de AniList se responde como **503 con el mismo `Retry-After`**, y no se vuelve a llamar a AniList hasta que pase.

## Ejecutar

```bash
bun packages/uadp-anime-guide/src/server.ts        # http://127.0.0.1:4015
ANIME_GUIDE_PORT=4015 ANIME_GUIDE_HOST=0.0.0.0 bun src/server.ts
```

Bun, como los servicios de referencia y el gateway: Node no carga los imports TypeScript sin extensión del workspace.

## Tests

```bash
pnpm vitest run packages/uadp-anime-guide
```

Los tests no tocan la red: leen `tests/fixtures/*.json`, respuestas reales de AniList grabadas con `bun scripts/record-fixtures.ts` (la fecha está dentro de cada archivo). Regrábalas cuando cambien las consultas y confirma el resultado.

## Por qué un servicio UADP y no un adaptador YAML en `adapters/`

`adapters/` no existe en el repositorio: `crates/uadp-client/src/scraping.rs` lo describe como un *placeholder* de M4 sin ningún `adapters/*.yaml`, y la transformación HTML → UADP vive en `crates/prism`. Un adaptador de scraping serviría para una web que publica HTML y nada más; AniList publica una API documentada con términos de uso, y leerla es exactamente lo que un **servicio** UADP hace con una fuente que no habla UADP: publica un manifest, devuelve objetos tipados y marca su procedencia con `derived.by: "service"` (UADP_Flexibility.md §24.2). Es también el único de los dos caminos que demuestra la tesis del canal — *un servicio es un canal de TV publicando un manifest* — en lugar de volver a demostrar el scraping.
