import assert from "node:assert/strict";
import { it } from "./seed.ts";
import { isBlankPage } from "../../lib/sales/sites/publish.ts";

it("an empty step is blank, a step with text, a picture or a block is not", async () => {
  assert.equal(isBlankPage(""), true);
  assert.equal(isBlankPage("<div> <p>&nbsp;</p> </div>"), true);
  assert.equal(isBlankPage("<style>p{color:red}</style><div></div>"), true);
  assert.equal(isBlankPage("<div><p>Hello</p></div>"), false);
  assert.equal(isBlankPage('<div><img src="/a.png"></div>'), false);
  assert.equal(
    isBlankPage('<div data-lead="order" data-settings="{}"></div>'),
    false,
  );
  assert.equal(isBlankPage('<a href="/x"></a>'), false);
});
