#!/usr/bin/env node
// Serves api/index.js, the Vercel function, and checks that the routing in
// vercel.json reaches it and that it answers. Run after `npm run build` in server/.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { rewrites, functions } = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf8")
);
const target = rewrites.find((r) => new RegExp(`^${r.source}$`).test("/api/health"))?.destination;
if (target !== "/api/index" || !functions["api/index.js"]) {
  throw new Error(`vercel.json sends /api/* to ${target}, so the site would have no API`);
}

const app = createRequire(import.meta.url)("../api/index.js");
const server = createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const res = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
const body = await res.json();
console.log(res.status, body);
process.exit(res.ok && body.db === "up" ? 0 : 1);
