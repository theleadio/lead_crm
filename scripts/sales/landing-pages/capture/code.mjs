// Saves the hand-written code of a published SalesProcess page as written:
// header code, every custom-code block in page order, then footer code, to
// ../src/<slug>.html. Read only. Account-wide tracking code is left out.
// node scripts/sales/landing-pages/capture/code.mjs <slug> <url>
import { writeFileSync } from "node:fs";

const [slug, url] = process.argv.slice(2);
if (!slug || !url) throw new Error("Usage: code.mjs <slug> <url>");
const raw = await (await fetch(url)).text();
// The page's own data is the largest JSON script (a Nuxt payload).
const data = [...raw.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)]
  .sort((a, b) => b[1].length - a[1].length)[0][1];
const json = JSON.parse(data).find((x) => typeof x === "string" && x.startsWith('{"elements"'));
const page = JSON.parse(json);
// The list is not in page order: follow each node's children from the root.
const byId = new Map(page.elements.map((e) => [e.id, e]));
const walk = (id) => [byId.get(id), ...(byId.get(id)?.child ?? []).flat().flatMap(walk)];
const blocks = walk(page.elements[0].id).map((e) => e?.extra?.customCode?.value?.rawCustomCode).filter(Boolean);
const text = (v) => (typeof v === "string" ? v.trim() : "");
const html = [text(page.headerCode), ...blocks, text(page.footerCode)].filter(Boolean).join("\n") + "\n";
writeFileSync(new URL(`../src/${slug}.html`, import.meta.url), html);
console.log(slug, blocks.length, "blocks", html.length, "chars");
