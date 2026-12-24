import { after } from "node:test";
import assert from "node:assert/strict";
import { requestHost, routeFor } from "../../lib/sales/sites/host.ts";
import { handleRender } from "../../lib/sales/sites/serve.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { it } from "./seed.ts";

after(closeDb);

// Old-path redirect rows are stored under domain ai.thelead.io. They must
// apply only to requests for that host: the CRM host, the Netlify host and
// any other host never reach the route table, even for the same path.
const ROWS = ["/", "/ai-agents-foundation", "/sign-in", "/api/people"];
const WEBSITE_PROXIED = ["/certifications/x/", "/programmes-events/y/"];

async function outcome(
  host: string,
  path: string,
  env: Record<string, string | undefined> = {},
) {
  const route = routeFor(host, path, env);
  if (route.action !== "rewrite") return route.action; // app / pass / notfound
  const res = await handleRender(host, path, "?utm=1");
  return `${res.status} ${res.headers.get("location") ?? ""}`.trim();
}

it("redirect rows apply to ai.thelead.io only", async () => {
  const sql = db();
  for (const p of ROWS)
    await sql`INSERT INTO sales.site_route (domain, path, page_id, redirect_to)
              VALUES ('ai.thelead.io', ${p}, NULL, 'https://thelead.io/moved/')`;
  for (const p of ROWS)
    assert.equal(
      await outcome("ai.thelead.io", p),
      "301 https://thelead.io/moved/?utm=1",
      p,
    );
  for (const host of [
    "crm.thelead.io",
    "theleadiocrm.netlify.app",
    "thelead.io",
    "www.thelead.io",
  ])
    for (const p of [...ROWS, "/unknown-old-path", "/dashboard"])
      assert.equal(await outcome(host, p), "app", `${host} ${p}`);
  // Direct call on a non-render host is refused as well.
  for (const host of ["crm.thelead.io", "theleadiocrm.netlify.app"])
    assert.equal((await handleRender(host, "/")).status, 404);
  // Unlisted old path on the public host goes to thelead.io; the website's own
  // page paths (proxied here by thelead.io) never redirect back to it.
  assert.equal(
    await outcome("ai.thelead.io", "/unlisted-old"),
    "301 https://thelead.io/?utm=1",
  );
  for (const p of WEBSITE_PROXIED)
    assert.equal((await handleRender("ai.thelead.io", p)).status, 404, p);
  // Pages thelead.io shows through us arrive with the public host, never
  // carry a row of their own here, and the forwarded host of the website is
  // not a render host.
  const h = new Headers({
    host: "ai.thelead.io",
    "x-forwarded-host": "thelead.io",
  });
  assert.equal(requestHost(h, {}), "ai.thelead.io");
  // Even with a test render host listed, the CRM host stays the app.
  const env = { SITE_RENDER_TEST_HOSTS: "preview.example.dev" };
  assert.equal(await outcome("crm.thelead.io", "/sign-in", env), "app");
});
