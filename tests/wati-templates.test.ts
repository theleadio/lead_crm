import assert from "node:assert/strict";
import { test } from "node:test";
import { safeReason, sendTemplate, WatiRefused } from "../lib/wati/client.ts";
import {
  approvedTemplates,
  checkTemplate,
  clearTemplateCache,
  fillTemplate,
  parseTemplate,
  placeholders,
} from "../lib/wati/templates.ts";

// Fake 429s here must not trip the shared pause (lib/wati/guard.ts).
process.env.WATI_GUARD = "off";

// Fake templates only: made-up names and wording, no real customers.
const raw = (over: Record<string, unknown> = {}) => ({
  name: "class_reminder",
  status: "approved",
  category: "MARKETING",
  language_option: JSON.stringify({ value: "en_US" }),
  header: JSON.stringify({ type: "text", header_original: "Hello {{name}}" }),
  body: "See you at {{1}} on {{2}}",
  body_original: "See you at {{place}} on {{day}}, {{name}}",
  footer: "LEAD",
  ...over,
});

test("only approved templates with wording are listed, with their variables", () => {
  const t = parseTemplate(raw());
  assert.ok(t);
  assert.equal(t.language, "en_US");
  assert.equal(t.category, "MARKETING");
  assert.deepEqual(t.params, ["name", "place", "day"]);
  assert.equal(parseTemplate(raw({ status: "deleted" })), null);
  assert.equal(parseTemplate(raw({ status: "pending" })), null);
  assert.equal(parseTemplate(raw({ body: "", body_original: "" })), null);
  assert.equal(parseTemplate(raw({ name: "" })), null);
});

test("placeholders and filling keep an empty variable visible", () => {
  assert.deepEqual(placeholders("{{a}} {{b}} {{a}} {{1}}"), ["a", "b", "1"]);
  assert.equal(
    fillTemplate("Hi {{name}}, {{day}}", { name: " Sam " }),
    "Hi Sam, {{day}}",
  );
});

test("sending is refused for an unknown template or an empty variable", () => {
  const t = parseTemplate(raw())!;
  assert.deepEqual(checkTemplate([t], "test", []), {
    kind: "unknown_template",
  });
  const missing = checkTemplate([t], "class_reminder", [
    { name: "name", value: "Sam" },
    { name: "place", value: "  " },
  ]);
  assert.deepEqual(missing, { kind: "missing", names: ["place", "day"] });
  const ok = checkTemplate([t], "class_reminder", [
    { name: "name", value: "Sam" },
    { name: "place", value: "Hub" },
    { name: "day", value: "Sat" },
    { name: "extra", value: "dropped" },
  ]);
  assert.equal(ok.kind, "ok");
  if (ok.kind === "ok") assert.equal(ok.params.length, 3);
});

test("the list is read once and kept for five minutes", async () => {
  clearTemplateCache();
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return Response.json({
      templates: [raw(), raw({ name: "gone", status: "deleted" })],
      total: 2,
    });
  }) as typeof fetch;
  const o = { host: "https://wati.test", token: "t", fetchImpl };
  const t0 = 1_000_000;
  const a = await approvedTemplates(o, t0);
  const b = await approvedTemplates(o, t0 + 4 * 60_000);
  assert.deepEqual(
    a.map((t) => t.name),
    ["class_reminder"],
  );
  assert.equal(b, a);
  assert.equal(calls, 1);
  await approvedTemplates(o, t0 + 6 * 60_000);
  assert.equal(calls, 2);
  clearTemplateCache();
});

test("a failed list read throws with the status only", async () => {
  clearTemplateCache();
  const fetchImpl = (async () =>
    new Response("secret body", { status: 500 })) as typeof fetch;
  await assert.rejects(
    approvedTemplates({ host: "https://wati.test", token: "t", fetchImpl }),
    (e: Error) => e.message === "WATI answered 500",
  );
});

test("WATI's reason is shown in plain words, with numbers and tokens hidden", () => {
  assert.equal(
    safeReason({ message: "Template not found" }),
    "Template not found",
  );
  assert.equal(
    safeReason({ error: "Cannot send to 60123456789 now" }),
    "Cannot send to [number hidden] now",
  );
  assert.ok(
    !safeReason({ message: "bad Bearer abc.def-ghi" })!.includes("abc"),
  );
  assert.ok(
    !safeReason({ message: "key abcdefghijklmnopqrstuvwxyz0123" })!.includes(
      "abcdefghijkl",
    ),
  );
  assert.equal(safeReason({ message: "word ".repeat(100) })!.length, 200);
  assert.equal(safeReason(null), undefined);
  assert.equal(safeReason({ other: 1 }), undefined);
});

test("a 4xx from WATI carries its reason, never the token", async () => {
  const fetchImpl = (async () =>
    Response.json(
      { message: "Template does not exist" },
      { status: 400 },
    )) as typeof fetch;
  await assert.rejects(
    sendTemplate(
      { host: "https://wati.test", token: "TOKEN123", fetchImpl },
      "601",
      "x",
      "id",
      [],
    ),
    (e: Error) =>
      e instanceof WatiRefused &&
      e.message === "WATI refused it (400): Template does not exist" &&
      !e.message.includes("TOKEN123"),
  );
});
