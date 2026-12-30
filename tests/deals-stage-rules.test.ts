// Spec §12.5 deal stages and the §12.6 won guard (pure rules, no DB).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkMove,
  keepCorporateFieldsMessage,
  missingCorporateFields,
  moveErrorMessage,
  type DealForMove,
} from "../lib/deals/stage-rules.ts";
import { pipelineLabel, STAGES, stageLabel } from "../lib/deals/types.ts";

const individual: DealForMove = {
  pipeline: "individual",
  stage: "qualified",
  companyId: null,
  headcount: null,
  fundingType: null,
  hrdcGrantRef: null,
  hrdcApprovalDate: null,
  hrdcDeadlineDate: null,
  jd14At: null,
  claimedAt: null,
};
const corporate: DealForMove = {
  ...individual,
  pipeline: "corporate",
  stage: "new",
  companyId: "c1",
  headcount: 5,
  fundingType: "hrdc",
  hrdcGrantRef: "G-1",
  hrdcApprovalDate: "2026-12-28",
  jd14At: "2027-01-10T00:00:00Z",
  claimedAt: "2027-01-12T00:00:00Z",
};
const active = { isActive: true };

test("stage from the other pipeline, or unknown, is invalid_stage", () => {
  assert.deepEqual(checkMove(individual, "quotation_sent", null), {
    ok: false,
    code: "invalid_stage",
  });
  assert.deepEqual(checkMove(corporate, "checkout_sent", null), {
    ok: false,
    code: "invalid_stage",
  });
  assert.deepEqual(checkMove(individual, "archived", null), {
    ok: false,
    code: "invalid_stage",
  });
});

test("lost needs an active reason", () => {
  const code = "lost_reason_required";
  assert.deepEqual(checkMove(individual, "lost", null), { ok: false, code });
  assert.deepEqual(checkMove(individual, "lost", { isActive: false }), {
    ok: false,
    code,
  });
  assert.deepEqual(checkMove(individual, "lost", active), {
    ok: true,
    noop: false,
  });
});

test("HRDC board: company, headcount and funding are needed from Grant approved on", () => {
  const cases: [Partial<DealForMove>, string][] = [
    [{ companyId: null }, "companyId"],
    [{ headcount: null }, "headcount"],
    [{ fundingType: null }, "fundingType"],
  ];
  for (const [patch, field] of cases)
    for (const to of ["approved", "claim", "won"])
      assert.deepEqual(
        checkMove({ ...corporate, ...patch }, to, null),
        { ok: false, code: "corporate_fields_missing", missing: [field] },
        `${field} → ${to}`,
      );
  const bare = { ...corporate, companyId: null, headcount: null };
  assert.equal(checkMove(bare, "quotation_sent", null).ok, true);
});

test("HRDC board: Claim needs JD14, Money in the claim; Grant ID and date block nothing", () => {
  const miss = (p: Partial<DealForMove>, to: string) => {
    const r = checkMove({ ...corporate, ...p }, to, null);
    return r.ok ? [] : [r.code, ...(r.missing ?? [])];
  };
  const code = "hrdc_fields_missing";
  const none = { hrdcGrantRef: null, hrdcApprovalDate: null };
  for (const to of ["quotation_sent", "approved", "claim", "won"])
    assert.deepEqual(miss(none, to), [], to);
  assert.deepEqual(miss({ jd14At: null }, "approved"), []);
  assert.deepEqual(miss({ jd14At: null }, "claim"), [code, "jd14At"]);
  assert.deepEqual(miss({ claimedAt: null }, "claim"), []);
  assert.deepEqual(miss({ claimedAt: null }, "won"), [code, "claimedAt"]);
  assert.deepEqual(miss({ jd14At: null }, "won"), [code, "jd14At"]);
  assert.deepEqual(miss({ hrdcDeadlineDate: null }, "won"), []);
});

test("HRDC board: New and Lost are never blocked by missing fields", () => {
  const bare = {
    ...corporate,
    stage: "quotation_sent" as const,
    companyId: null,
    hrdcGrantRef: null,
  };
  assert.equal(checkMove(bare, "lost", active).ok, true);
  assert.equal(checkMove(bare, "new", null).ok, true);
});

test("Individual HRDC deal: won needs grant ref, approval date and deadline date", () => {
  const hrdc: DealForMove = {
    ...individual,
    fundingType: "hrdc",
    hrdcGrantRef: "G-1",
    hrdcApprovalDate: "2026-10-01",
    hrdcDeadlineDate: "2026-11-01",
  };
  for (const field of [
    "hrdcGrantRef",
    "hrdcApprovalDate",
    "hrdcDeadlineDate",
  ] as const)
    assert.deepEqual(checkMove({ ...hrdc, [field]: null }, "won", null), {
      ok: false,
      code: "hrdc_fields_missing",
      missing: [field],
    });
  assert.deepEqual(checkMove(hrdc, "won", null), { ok: true, noop: false });
});

test("same stage is a no-op, even for lost with no reason", () => {
  assert.deepEqual(checkMove(individual, "qualified", null), {
    ok: true,
    noop: true,
  });
  assert.deepEqual(checkMove({ ...individual, stage: "lost" }, "lost", null), {
    ok: true,
    noop: true,
  });
});

test("reopening won or lost is allowed", () => {
  assert.equal(
    checkMove({ ...individual, stage: "lost" }, "qualified", null).ok,
    true,
  );
  assert.equal(
    checkMove({ ...individual, stage: "won" }, "new", null).ok,
    true,
  );
});

test("messages name the missing fields and the target stage", () => {
  assert.equal(
    moveErrorMessage("corporate_fields_missing", "corporate", "approved", [
      "headcount",
    ]),
    "Add headcount on the deal before moving it to Grant approved.",
  );
  assert.equal(
    moveErrorMessage("hrdc_fields_missing", "corporate", "claim", ["jd14At"]),
    "Add JD14 received on the deal before moving it to Claim.",
  );
  assert.equal(
    moveErrorMessage("finance_only", "corporate", "won"),
    "Only Finance can move a deal into or out of Money in.",
  );
});

test("the HRDC board says Money in, never Won; individual keeps Won", () => {
  assert.deepEqual(
    STAGES.corporate.map((s) => stageLabel("corporate", s)),
    ["New", "Quotation sent", "Grant approved", "Claim", "Money in", "Lost"],
  );
  assert.equal(stageLabel("individual", "won"), "Won");
  assert.equal(pipelineLabel("corporate"), "HRDC");
  assert.equal(pipelineLabel("individual"), "Individual and company");
});

test("a stage outside the pipeline is named as stored", () => {
  assert.equal(
    moveErrorMessage("invalid_stage", "corporate", "engaged"),
    "engaged isn't a stage in this deal's pipeline.",
  );
});

test("the keep-fields message uses the corporate names", () => {
  assert.equal(
    keepCorporateFieldsMessage("approved", ["headcount"]),
    "An HRDC deal in Grant approved needs headcount. Move it back to New first if you need to clear that.",
  );
});

// missingCorporateFields is shared with the deal edit (9.6), which refuses
// the same fields with the same names before the 001 CHECK can fire.
test("missingCorporateFields: names every empty corporate field", () => {
  assert.deepEqual(
    missingCorporateFields({
      pipeline: "corporate",
      companyId: null,
      headcount: null,
      fundingType: null,
    }),
    ["companyId", "headcount", "fundingType"],
  );
  assert.deepEqual(missingCorporateFields({ ...corporate, headcount: null }), [
    "headcount",
  ]);
  assert.deepEqual(missingCorporateFields(corporate), []);
});

test("missingCorporateFields: an individual deal never has any", () => {
  assert.deepEqual(missingCorporateFields(individual), []);
  // Headcount 0 would be a CHECK violation, but it is not "missing".
  assert.deepEqual(missingCorporateFields({ ...corporate, headcount: 0 }), []);
});
