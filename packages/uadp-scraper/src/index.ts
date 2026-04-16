/**
 * UADP Scraper — cron-based service that fetches real content from
 * RSS feeds + YouTube channels, extracts to markdown, and stores in
 * MongoDB for the UADP services to serve.
 *
 * Run modes:
 *   bun run start   → starts cron scheduler (runs in Docker)
 *   bun run scrape  → one-shot manual scrape
 */

import { connect } from "./db.js";
import { config } from "./config.js";
import { scrapeArticles } from "./scrapers/articles.js";
import { scrapeVideos } from "./scrapers/videos.js";
import { scrapeSocial } from "./scrapers/social.js";
import { scrapeMusic } from "./scrapers/music.js";

console.log("╔══════════════════════════════════════╗");
console.log("║   UADP Scraper — cron mode           ║");
console.log(`║   Schedule: ${config.cron.padEnd(24)}║`);
console.log("╚══════════════════════════════════════╝\n");

await connect();

// Run once on startup
await runScrape();

// Parse simple cron and schedule — for a proper cron lib we'd use
// node-cron, but for a daily 03:00 cron this is enough:
function msUntilNext(): number {
  const [min, hour] = config.cron.split(" ").map(Number);
  const now = new Date();
  const next = new Date(now);
  next.setUTCHours(hour, min, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

function scheduleCron() {
  const ms = msUntilNext();
  const hrs = (ms / 3_600_000).toFixed(1);
  console.log(`[cron] Next scrape in ${hrs}h`);
  setTimeout(async () => {
    await runScrape();
    scheduleCron(); // re-schedule
  }, ms);
}

scheduleCron();

async function runScrape() {
  const start = Date.now();
  console.log(`\n[scrape] Starting at ${new Date().toISOString()}`);
  try {
    const [articles, videos, socialPosts, musicTracks] = await Promise.all([
      scrapeArticles(),
      scrapeVideos(),
      scrapeSocial(),
      scrapeMusic(),
    ]);
    console.log(`[scrape] Done in ${((Date.now() - start) / 1000).toFixed(1)}s — ${articles} articles, ${videos} videos, ${socialPosts} posts, ${musicTracks} tracks`);
  } catch (e) {
    console.error("[scrape] Error:", (e as Error).message);
  }
}
