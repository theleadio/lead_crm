// Cmd+Enter / Ctrl+Enter sends the WhatsApp reply (lib/inbox/send-shortcut.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldSendOnKey } from "../lib/inbox/send-shortcut.ts";

const base = {
  key: "Enter",
  metaKey: false,
  ctrlKey: false,
  repeat: false,
  isComposing: false,
};
const ready = { text: "Hello", busy: false };

test("Cmd+Enter and Ctrl+Enter send", () => {
  assert.equal(shouldSendOnKey({ ...base, metaKey: true }, ready), true);
  assert.equal(shouldSendOnKey({ ...base, ctrlKey: true }, ready), true);
});

test("plain Enter and other keys do not send", () => {
  assert.equal(shouldSendOnKey(base, ready), false);
  assert.equal(
    shouldSendOnKey({ ...base, key: "a", metaKey: true }, ready),
    false,
  );
  assert.equal(shouldSendOnKey({ ...base, key: "Enter" }, ready), false);
});

test("never an empty reply", () => {
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true }, { text: "", busy: false }),
    false,
  );
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true }, { text: "  \n ", busy: false }),
    false,
  );
});

test("never twice: busy or key held down", () => {
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true }, { text: "Hi", busy: true }),
    false,
  );
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true, repeat: true }, ready),
    false,
  );
});

test("not while Chinese text is being composed", () => {
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true, isComposing: true }, ready),
    false,
  );
  assert.equal(
    shouldSendOnKey({ ...base, metaKey: true, keyCode: 229 }, ready),
    false,
  );
});
