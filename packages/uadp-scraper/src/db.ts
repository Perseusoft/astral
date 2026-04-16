/** MongoDB connection + collection helpers. */

import { MongoClient, type Db, type Collection } from "mongodb";
import { config } from "./config.js";

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connect(): Promise<Db> {
  if (db) return db;
  client = new MongoClient(config.mongo.uri);
  await client.connect();
  db = client.db(config.mongo.db);

  // Ensure indexes for fast reads
  await db.collection("articles").createIndex({ url: 1 }, { unique: true });
  await db.collection("articles").createIndex({ ts: -1 });
  await db.collection("articles").createIndex({ category: 1, ts: -1 });
  await db.collection("articles").createIndex(
    { title: "text", body_markdown: "text", summary: "text" },
    { name: "articles_fts" }
  );

  await db.collection("videos").createIndex({ url: 1 }, { unique: true });
  await db.collection("videos").createIndex({ ts: -1 });

  await db.collection("products").createIndex({ url: 1 }, { unique: true });
  await db.collection("products").createIndex({ ts: -1 });

  console.log(`[db] Connected to ${config.mongo.uri} / ${config.mongo.db}`);
  return db;
}

export function articles(): Collection { return db!.collection("articles"); }
export function videos(): Collection { return db!.collection("videos"); }
export function products(): Collection { return db!.collection("products"); }

export async function disconnect() {
  await client?.close();
  client = null;
  db = null;
}
