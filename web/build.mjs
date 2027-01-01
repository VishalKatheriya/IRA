import * as esbuild from "esbuild";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
fs.mkdirSync("docs", { recursive: true });
const sql = execSync("npx drizzle-kit export --dialect postgresql --schema ./src/db/schema.ts").toString()
  .replace(/CREATE TABLE /g, "CREATE TABLE IF NOT EXISTS ").replace(/CREATE (UNIQUE )?INDEX /g, "CREATE $1INDEX IF NOT EXISTS ");
fs.writeFileSync("web/schema.sql", sql);
const here = (f) => path.resolve("web", f);
await esbuild.build({
  entryPoints: ["web/main.tsx"], bundle: true, format: "esm", outfile: "docs/app.js", minify: true, jsx: "automatic",
  loader: { ".sql": "text" }, 
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_RUNTIME": '"browser"', "process.env.DELTA_API_BASE": '""' },
  plugins: [{ name: "shim", setup: (b) => { b.onResolve({ filter: /^@\/db$/ }, () => ({ path: here("db.ts") })); b.onResolve({ filter: /^(node:.*|fs|fs\/promises|path|url|crypto|module)$/ }, () => ({ path: here("empty.js") })); } }],
  alias: { "next/link": here("next.tsx"), "next/navigation": here("next.tsx"), "next/server": here("next.tsx"), "next/dynamic": here("dynamic.ts") },
});
for (const f of fs.readdirSync("node_modules/@electric-sql/pglite/dist"))
  if (/\.(wasm|data)$/.test(f)) fs.copyFileSync("node_modules/@electric-sql/pglite/dist/" + f, "docs/" + f);
execSync("npx @tailwindcss/cli -i src/app/globals.css -o docs/app.css --minify");
fs.writeFileSync("docs/index.html", '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IRA paper trading</title><link rel="stylesheet" href="app.css"></head><body class="bg-[#070d19] text-slate-200 antialiased"><div id="root"></div><script type="module" src="app.js"></script></body></html>');
fs.writeFileSync("docs/.nojekyll", "");
