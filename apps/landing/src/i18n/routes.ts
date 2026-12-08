import { PREFIXED_LOCALES } from "./locales";

/**
 * Every marketing page, as the English path it is served at. Each one exists
 * once per locale: `/uadp` for English and `/<code>/uadp` for the others, from a
 * shared view in `src/views/` and a thin route file in `src/pages/` and
 * `src/pages/[lang]/`. The docs have their own routes (`DOCS_SLUGS`).
 */
export const SITE_PAGES = [
  { path: "/", view: "Home" },
  { path: "/agentic-browser", view: "AgenticBrowser" },
  { path: "/manifesto", view: "Manifesto" },
  { path: "/uadp", view: "Uadp" },
  { path: "/use-cases/banking", view: "UseCaseBanking" },
  { path: "/use-cases/email", view: "UseCaseEmail" },
  { path: "/use-cases/shopping", view: "UseCaseShopping" },
  { path: "/vs/arc", view: "VsArc" },
  { path: "/vs/chrome", view: "VsChrome" },
  { path: "/vs/dia", view: "VsDia" },
  { path: "/404", view: "NotFound" },
] as const;

/** `getStaticPaths()` of the `src/pages/[lang]/...` route files. */
export function langStaticPaths() {
  return PREFIXED_LOCALES.map((lang) => ({ params: { lang } }));
}
