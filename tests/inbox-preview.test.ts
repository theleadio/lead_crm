import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { previewOf } from "../lib/inbox/preview.ts";

describe("chat list preview of a file", () => {
  it("says what the file is, with its caption", () => {
    assert.equal(previewOf("[image]"), "Picture");
    assert.equal(previewOf("[image] my receipt"), "Picture: my receipt");
    assert.equal(previewOf("[audio]"), "Voice message");
    assert.equal(previewOf("[ptt]"), "Voice message");
    assert.equal(previewOf("[video] class"), "Video: class");
    assert.equal(previewOf("[document]"), "Document");
    assert.equal(previewOf("[sticker]"), "Sticker");
  });
  it("leaves text, templates and empty alone", () => {
    assert.equal(previewOf("Hello [image] there"), "Hello [image] there");
    assert.equal(previewOf("[template hi]"), "[template hi]");
    assert.equal(previewOf(null), null);
  });
});
