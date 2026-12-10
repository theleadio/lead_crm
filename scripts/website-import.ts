// Copies the funnels now in the CRM's Sites tables (domain ai.thelead.io) into
// the website schema (migration 031) that the Astro site serves and edits.
//
//   npm run website:import             dry run: lists what would be copied
//   npm run website:import -- --apply  write (production: only on Shawn's OK)
//
// Ids are kept, only published and draft versions are copied, and nothing
// already in the website schema is overwritten, so it can run again after
// marketing has started editing. The CRM's Sites tables are read only.
// Rules and mapping: lib/website/import.ts.
import { closeDb } from "../lib/sales/sql.ts";
import { importWebsite } from "../lib/website/import.ts";

const apply = process.argv.includes("--apply");

try {
  const r = await importWebsite(apply);
  console.log(`${r.funnels} funnels, ${r.pages} pages, ${r.redirects} redirects in the CRM Sites tables`);
  for (const l of r.lines) console.log(`  ${l}`);
  if (r.problems.length) {
    console.error("\nStopped. Fix these first:\n- " + r.problems.join("\n- "));
    process.exitCode = 1;
  } else if (r.added) {
    console.log(`\nadded ${r.added.funnels} funnels, ${r.added.pages} pages, ${r.added.versions} versions, ${r.added.redirects} redirects (existing website rows were left as they were)`);
  } else {
    console.log("\ndry run: add --apply to write");
  }
} finally {
  await closeDb();
}
