/** Scraper configuration from environment. */

export const config = {
  mongo: {
    uri: process.env.MONGO_URI ?? "mongodb://localhost:27017",
    db: process.env.MONGO_DB ?? "astral_uadp",
  },
  limits: {
    articles: parseInt(process.env.SCRAPE_ARTICLES_MAX ?? "500", 10),
    videos: parseInt(process.env.SCRAPE_VIDEOS_MAX ?? "30", 10),
    products: parseInt(process.env.SCRAPE_PRODUCTS_MAX ?? "20", 10),
  },
  rss: {
    tech: (process.env.RSS_TECH ?? "").split(",").filter(Boolean),
    world: (process.env.RSS_WORLD ?? "").split(",").filter(Boolean),
    science: (process.env.RSS_SCIENCE ?? "").split(",").filter(Boolean),
    economy: (process.env.RSS_ECONOMY ?? "").split(",").filter(Boolean),
    health: (process.env.RSS_HEALTH ?? "").split(",").filter(Boolean),
  },
  ytChannels: (process.env.YT_CHANNELS ?? "").split(",").filter(Boolean),
  rssProducts: (process.env.RSS_PRODUCTS ?? "").split(",").filter(Boolean),
  cron: process.env.SCRAPE_CRON ?? "0 3 * * *",
};
