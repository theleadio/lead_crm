import assert from "node:assert/strict";
import { test } from "node:test";
import { blocksSchema, renderBlocks } from "../lib/sales/email/blocks.ts";
import {
  EMAIL_TEMPLATES,
  LOGO_URL,
  templateById,
} from "../lib/sales/email/templates.ts";

test("every email template is valid and starts with the logo", () => {
  assert.ok(EMAIL_TEMPLATES.length >= 4);
  for (const t of EMAIL_TEMPLATES) {
    const blocks = t.blocks();
    assert.equal(blocksSchema.safeParse(blocks).success, true, t.id);
    assert.equal(blocks[0].type, "image", t.id);
    assert.ok(renderBlocks(blocks).includes(LOGO_URL), t.id);
    assert.ok(t.subject.length > 0 && t.subject.length <= 200);
  }
  assert.equal(templateById("nope"), null);
  assert.equal(templateById("newsletter")?.id, "newsletter");
});
