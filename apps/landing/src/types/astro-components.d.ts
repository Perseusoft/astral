// Plain `tsc` does not know the .astro modules that lib/docs-markdown.ts imports (the
// Astro build and editor do). This is the type the container's renderToString accepts.
declare module "*.astro" {
  import type { AstroComponentFactory } from "astro/runtime/server/index.js";
  const component: AstroComponentFactory;
  export default component;
}
