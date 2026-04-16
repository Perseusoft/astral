/** One-shot scrape — run manually with: bun run scrape */

import { connect, disconnect } from "./db.js";
import { scrapeArticles } from "./scrapers/articles.js";
import { scrapeVideos } from "./scrapers/videos.js";

console.log("╔══════════════════════════════════════╗");
console.log("║   UADP Scraper — manual run          ║");
console.log("╚══════════════════════════════════════╝\n");

const start = Date.now();
await connect();

const [articles, videos] = await Promise.all([
  scrapeArticles(),
  scrapeVideos(),
]);

console.log(`\n✓ Done in ${((Date.now() - start) / 1000).toFixed(1)}s`);
console.log(`  Articles: ${articles}`);
console.log(`  Videos:   ${videos}`);

await disconnect();
process.exit(0);
