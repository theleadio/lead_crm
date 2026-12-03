// Saves the hand-written code of a published SalesProcess page as written:
// header code, every custom-code block in page order, then footer code, to
// ../src/<slug>.html. Read only. Account-wide tracking code is left out.
// node scripts/sales/landing-pages/capture/code.mjs <slug> <url>
// With --blocks, for a page that also has normal blocks: each code block is
// saved by its id to ../src/<slug>.blocks.json instead. Then capture the page
// with window.__keepCode = true so their places are kept.
import { writeFileSync } from "node:fs";

const [slug, url, mode] = process.argv.slice(2);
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
const found = walk(page.elements[0].id).filter((e) => e?.extra?.customCode?.value?.rawCustomCode);
const blocks = found.map((e) => e.extra.customCode.value.rawCustomCode);
// A block can lean on the page's own custom CSS: copy the rules that name its classes.
const rules = (css) => {
  const out = [];
  for (let i = 0, start = 0, depth = 0; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) {
      out.push(css.slice(start, i + 1).replace(/\/\*[\s\S]*?\*\//g, "").trim());
      start = i + 1;
    }
  }
  return out;
};
const sheet = [...raw.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].flatMap((m) => rules(m[1]));
const styled = (block) => {
  if (block.includes("<style")) return block;
  const classes = [...block.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean);
  const uses = (rule) => classes.some((c) => new RegExp(`\\.${c}(?![\\w-])`).test(rule.slice(0, rule.indexOf("{"))));
  const css = sheet.flatMap((r) => {
    if (!r.startsWith("@media")) return uses(r) ? [r] : [];
    const inner = rules(r.slice(r.indexOf("{") + 1, -1)).filter(uses);
    return inner.length ? [`${r.slice(0, r.indexOf("{"))}{${inner.join("")}}`] : [];
  });
  return css.length ? `<style>${css.join("\n")}</style>\n${block}` : block;
};
if (mode === "--blocks") {
  const byBlock = Object.fromEntries(found.map((e, i) => [e.id, styled(blocks[i])]));
  writeFileSync(new URL(`../src/${slug}.blocks.json`, import.meta.url), JSON.stringify(byBlock, null, 1) + "\n");
} else {
  const text = (v) => (typeof v === "string" ? v.trim() : "");
  const html = [text(page.headerCode), ...blocks, text(page.footerCode)].filter(Boolean).join("\n") + "\n";
  writeFileSync(new URL(`../src/${slug}.html`, import.meta.url), html);
}
console.log(slug, blocks.length, "blocks", blocks.join("").length, "chars");
