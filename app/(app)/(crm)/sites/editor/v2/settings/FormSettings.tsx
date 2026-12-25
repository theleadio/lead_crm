"use client";

// LEAD form and order form settings. The draft is validated against the real
// schemas on every change: invalid settings show inline errors and are never
// committed. Labels are the old editor's.
import { fromLines, toLines } from "@/lib/sales/sites/editor-settings";
import { isRealDate, workshopFormName } from "@/lib/sales/sites/workshop-name";
import {
  leadFormSettingsSchema,
  orderFormSettingsSchema,
  type CustomField,
  type LeadFormSettings,
  type OrderFormSettings,
} from "@/lib/sales/sites/model";
import type { ClassOpt, StepInfo } from "../types";
import {
  ErrText,
  Group,
  InputField,
  ListEditor,
  SelectField,
  TextField,
  Toggle,
  useDraft,
} from "./controls";

const KIND_LABEL: [CustomField["kind"], string][] = [
  ["choice", "Pick one (choice)"],
  ["multi", "Pick several (tick boxes)"],
  ["text", "Short answer"],
  ["address", "Address"],
  ["pax", "Number of people (pax)"],
];
const HRDC_FIELD: CustomField = {
  key: "funding",
  label: "How will the fee be paid?",
  kind: "choice",
  options: ["Self-funded", "Company-sponsored (HRDC claimable)"],
  hrdcOption: "Company-sponsored (HRDC claimable)",
  required: true,
};
const freshKey = (list: CustomField[]) => {
  for (let i = list.length + 1; ; i++)
    if (!list.some((f) => f.key === `q${i}`)) return `q${i}`;
};

// Extra questions on a form or order block. Answers go to the CRM in the lead's
// message; a choice can also mark the lead as HRDC-intended.
function CustomFieldsBlock({
  custom,
  onChange,
}: {
  custom: CustomField[];
  onChange: (c: CustomField[]) => void;
}) {
  return (
    <Group title="Extra questions">
      <ListEditor
        label="Extra questions"
        itemLabel="Question"
        items={custom}
        onChange={onChange}
        blank={(): CustomField => ({
          key: freshKey(custom),
          label: "",
          kind: "text",
        })}
        addLabel="＋ Add question"
        max={10}
        row={(f, i, upd) => {
          const choosy = f.kind === "choice" || f.kind === "multi";
          return (
            <>
              <TextField
                label={`Question ${i + 1} text`}
                value={f.label}
                onCommit={(label) => upd({ ...f, label })}
                validate={(v) => (v.trim() ? null : "Write the question")}
              />
              <SelectField
                label={`Question ${i + 1} type`}
                value={f.kind}
                options={KIND_LABEL}
                onPick={(kind) =>
                  upd({
                    ...f,
                    kind,
                    options:
                      kind === "choice" || kind === "multi"
                        ? (f.options ?? ["Option 1", "Option 2"])
                        : undefined,
                    hrdcOption: kind === "choice" ? f.hrdcOption : undefined,
                  })
                }
              />
              {choosy && (
                <TextField
                  label={`Question ${i + 1} options (one per line)`}
                  multiline
                  rows={3}
                  value={toLines(f.options ?? [])}
                  onCommit={(v) => {
                    const options = fromLines(v);
                    upd({
                      ...f,
                      options,
                      hrdcOption:
                        f.hrdcOption && options.includes(f.hrdcOption)
                          ? f.hrdcOption
                          : undefined,
                    });
                  }}
                />
              )}
              {f.kind === "choice" && (
                <SelectField
                  label={`Question ${i + 1}: which answer means HRDC`}
                  value={f.hrdcOption ?? ""}
                  options={[
                    ["", "None"],
                    ...(f.options ?? []).map((o) => [o, o] as [string, string]),
                  ]}
                  onPick={(o) => upd({ ...f, hrdcOption: o || undefined })}
                />
              )}
              <Toggle
                label="Required"
                on={f.required === true}
                onChange={(required) => upd({ ...f, required })}
              />
            </>
          );
        }}
      />
      {!custom.some((f) => f.hrdcOption) && custom.length < 10 && (
        <button
          className="btn"
          type="button"
          onClick={() =>
            onChange([...custom, { ...HRDC_FIELD, key: freshKey(custom) }])
          }
        >
          ＋ Add “Self-funded or HRDC”
        </button>
      )}
    </Group>
  );
}

const FIELDS: ("company" | "jobTitle" | "message")[] = [
  "company",
  "jobTitle",
  "message",
];
const FIELD_LABEL = {
  company: "Ask for company",
  jobTitle: "Ask for job title",
  message: "Ask for a message",
};

const MSG: Record<string, string> = {
  workshop: "Fill in the workshop details",
  "workshop.title": "Enter the workshop title",
  "workshop.date": "Enter a real date",
  "after.url": "Use an address starting with https://",
};
function errors(
  issues: { path: PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const k = i.path.join(".");
    out[k] ??= MSG[k] ?? i.message;
  }
  return out;
}
const opt = (v: string) => (v === "" ? undefined : v);

export function LeadFormBlock({
  settings,
  steps,
  onCommit,
}: {
  settings: LeadFormSettings;
  steps: StepInfo[];
  onCommit: (s: LeadFormSettings) => void;
}) {
  const { draft, set, focus } = useDraft(settings, (s) => {
    if (leadFormSettingsSchema.safeParse(s).success) onCommit(s);
  });
  const res = leadFormSettingsSchema.safeParse(draft);
  const errs = res.success ? {} : errors(res.error.issues);
  const up = (patch: Partial<LeadFormSettings>, now = false) =>
    set({ ...draft, ...patch }, now);
  const w = draft.workshop;
  const upW = (patch: Partial<NonNullable<LeadFormSettings["workshop"]>>) =>
    up({ workshop: { title: "", date: "", language: "en", ...w, ...patch } });
  const preview =
    draft.type === "workshop" && w && w.title.trim() && isRealDate(w.date)
      ? workshopFormName(w.title, w.date)
      : null;
  const after = draft.after;
  return (
    <Group title="LEAD form">
      <SelectField
        label="Form type"
        value={draft.type}
        options={[
          ["workshop", "Workshop sign-up"],
          ["interest", "Interest"],
          ["enquiry", "Enquiry"],
        ]}
        onPick={(type) =>
          up(
            {
              type,
              workshop:
                type === "workshop"
                  ? (w ?? { title: "", date: "", language: "en" })
                  : undefined,
            },
            true,
          )
        }
      />
      {draft.type === "workshop" && (
        <>
          <InputField
            label="Workshop title"
            value={w?.title ?? ""}
            onChange={(title) => upW({ title })}
            error={errs["workshop.title"] ?? errs.workshop}
            {...focus}
          />
          <InputField
            label="Workshop date"
            type="date"
            value={w?.date ?? ""}
            onChange={(date) => upW({ date })}
            error={errs["workshop.date"]}
            {...focus}
          />
          <SelectField
            label="Workshop language"
            value={w?.language ?? "en"}
            options={[
              ["en", "English"],
              ["zh", "Chinese"],
            ]}
            onPick={(language) => upW({ language })}
          />
          {preview && (
            <p className="note">
              Counts on Home → Free workshops as{" "}
              <code className="k">{preview}</code>
            </p>
          )}
        </>
      )}
      <InputField
        label="Form name (optional)"
        value={draft.formName ?? ""}
        onChange={(v) => up({ formName: opt(v) })}
        {...focus}
      />
      <InputField
        label="Course code (optional)"
        value={draft.courseCode ?? ""}
        onChange={(v) => up({ courseCode: opt(v) })}
        {...focus}
      />
      <InputField
        label="Class code (optional)"
        value={draft.classCode ?? ""}
        onChange={(v) => up({ classCode: opt(v) })}
        {...focus}
      />
      <p className="note">
        Name, email, phone and the marketing-consent box are always included.
      </p>
      {FIELDS.map((k) => (
        <Toggle
          key={k}
          label={FIELD_LABEL[k]}
          on={draft.fields.includes(k)}
          onChange={(on) =>
            up(
              {
                fields: FIELDS.filter((f) =>
                  f === k ? on : draft.fields.includes(f),
                ),
              },
              true,
            )
          }
        />
      ))}
      <CustomFieldsBlock
        custom={draft.custom ?? []}
        onChange={(custom) =>
          up({ custom: custom.length ? custom : undefined }, true)
        }
      />
      <Toggle
        label="Create a deal"
        on={draft.createDeal}
        onChange={(createDeal) => up({ createDeal }, true)}
      />
      <SelectField
        label="After submit"
        value={after.kind}
        options={[
          ["message", "Show a message"],
          ["step", "Go to a step"],
          ["url", "Go to a website"],
        ]}
        onPick={(kind) =>
          up(
            {
              after:
                kind === "message"
                  ? { kind, text: "[Thank-you message]" }
                  : kind === "step"
                    ? { kind, pageId: steps[0]?.id ?? "" }
                    : { kind, url: "" },
            },
            true,
          )
        }
      />
      {after.kind === "message" && (
        <InputField
          label="Message"
          value={after.text}
          onChange={(text) => up({ after: { kind: "message", text } })}
          {...focus}
        />
      )}
      {after.kind === "step" && (
        <SelectField
          label="Step"
          value={after.pageId}
          options={
            steps.length ? steps.map((s) => [s.id, s.name]) : [["", "No steps"]]
          }
          onPick={(pageId) => up({ after: { kind: "step", pageId } }, true)}
        />
      )}
      {after.kind === "url" && (
        <InputField
          label="Website (https)"
          value={after.url}
          onChange={(url) => up({ after: { kind: "url", url } })}
          error={errs["after.url"]}
          {...focus}
        />
      )}
      {!res.success && (
        <ErrText msg={"Not saved yet: " + Object.values(errs).join(" · ")} />
      )}
    </Group>
  );
}

export function OrderFormBlock({
  settings,
  classes,
  onCommit,
}: {
  classes: ClassOpt[];
  settings: OrderFormSettings;
  onCommit: (s: OrderFormSettings) => void;
}) {
  const { draft, set, focus } = useDraft(settings, (s) => {
    if (orderFormSettingsSchema.safeParse(s).success) onCommit(s);
  });
  const res = orderFormSettingsSchema.safeParse(draft);
  const many = draft.classCodes !== undefined;
  return (
    <Group title="Order form">
      {!many &&
        (classes.length > 0 ? (
          <SelectField
            label="Class"
            value={draft.classCode}
            options={[
              ...(draft.classCode &&
              !classes.some((c) => c.code === draft.classCode)
                ? [[draft.classCode, draft.classCode] as [string, string]]
                : []),
              ["", "Choose a class"],
              ...classes.map(
                (c) =>
                  [c.code, `${c.courseName} (${c.code}) ${c.startDate}`] as [
                    string,
                    string,
                  ],
              ),
            ]}
            onPick={(classCode) => set({ ...draft, classCode }, true)}
          />
        ) : (
          <InputField
            label="Class code (the class list could not be loaded)"
            value={draft.classCode}
            onChange={(classCode) => set({ ...draft, classCode })}
            {...focus}
          />
        ))}
      {!many && (
        <Toggle
          label="Two-person ticket (asks for a second participant)"
          on={draft.seats?.[0] === 2}
          onChange={(two) =>
            set(
              {
                ...draft,
                seats: two ? [2] : undefined,
                ...(two ? { pairPriceMyr: undefined } : {}),
              },
              true,
            )
          }
        />
      )}
      {!many && draft.seats?.[0] !== 2 && (
        <InputField
          label="2-pax price, RM incl. SST (blank: no 2-pax choice)"
          value={draft.pairPriceMyr?.[0] ?? ""}
          onChange={(v) =>
            set({ ...draft, pairPriceMyr: v.trim() ? [v.trim()] : undefined })
          }
          {...focus}
        />
      )}
      <p className="note">
        Payment goes through the CRM&apos;s Stripe checkout.
      </p>
      <Toggle
        label="Offer several intakes"
        on={many}
        onChange={(on) =>
          set(
            on
              ? { ...draft, classCodes: [draft.classCode, ""] }
              : {
                  ...draft,
                  classCode: draft.classCodes?.[0] ?? "",
                  classCodes: undefined,
                },
            true,
          )
        }
      />
      {many && (
        <ListEditor
          label="Intakes"
          itemLabel="Intake"
          items={(draft.classCodes ?? []).map((code, i) => ({
            code,
            label: draft.labels?.[i],
            seats: (draft.seats?.[i] === 2 ? 2 : 1) as 1 | 2,
            pair: draft.pairPriceMyr?.[i] ?? "",
          }))}
          onChange={(items) => {
            // The ticket names and the two-person flags follow their intake when it moves or goes.
            const named = draft.labels && items.every((x) => x.label);
            set(
              {
                ...draft,
                classCodes: items.map((x) => x.code),
                labels: named ? items.map((x) => x.label as string) : undefined,
                seats: items.some((x) => x.seats === 2)
                  ? items.map((x): 1 | 2 => (x.seats === 2 ? 2 : 1))
                  : undefined,
                pairPriceMyr: items.some((x) => x.pair.trim() && x.seats !== 2)
                  ? items.map((x) =>
                      x.pair.trim() && x.seats !== 2 ? x.pair.trim() : null,
                    )
                  : undefined,
              },
              true,
            );
          }}
          blank={() => ({
            code: "",
            label: undefined as string | undefined,
            seats: 1 as 1 | 2,
            pair: "",
          })}
          addLabel="＋ Add intake"
          max={12}
          row={(item, i, upd) => (
            <>
              {classes.length > 0 ? (
                <SelectField
                  label={`Intake ${i + 1} class`}
                  value={item.code}
                  options={[
                    ...(item.code && !classes.some((c) => c.code === item.code)
                      ? [[item.code, item.code] as [string, string]]
                      : []),
                    ["", "Choose a class"],
                    ...classes.map(
                      (c) =>
                        [
                          c.code,
                          `${c.courseName} (${c.code}) ${c.startDate}`,
                        ] as [string, string],
                    ),
                  ]}
                  onPick={(code) => upd({ ...item, code })}
                />
              ) : (
                <InputField
                  label={`Intake ${i + 1} class code`}
                  value={item.code}
                  onChange={(code) => upd({ ...item, code })}
                  {...focus}
                />
              )}
              <Toggle
                label="Two-person ticket"
                on={item.seats === 2}
                onChange={(two) => upd({ ...item, seats: two ? 2 : 1 })}
              />
              {item.seats !== 2 && (
                <InputField
                  label={`Intake ${i + 1} 2-pax price, RM incl. SST (blank: none)`}
                  value={item.pair}
                  onChange={(pair) => upd({ ...item, pair })}
                  {...focus}
                />
              )}
            </>
          )}
        />
      )}
      {many && (
        <p className="note">
          Visitors pick one intake at checkout. Publishing is blocked while any
          intake has no class.
        </p>
      )}
      <Toggle
        label="Show coupon box"
        on={draft.coupon === true}
        onChange={(on) =>
          set({ ...draft, coupon: on ? true : undefined }, true)
        }
      />
      <Toggle
        label="Several people per order (full price each)"
        on={draft.manyPax === true}
        onChange={(on) =>
          set({ ...draft, manyPax: on ? true : undefined }, true)
        }
      />
      {draft.manyPax && (
        <p className="note">
          Buyers pick how many people, up to the seats left in the class they
          pick. Each person pays the class price and gives their own name, email
          and phone. A 2-pax price above still applies to 2 people.
        </p>
      )}
      <Toggle
        label="Ask for company"
        on={draft.askCompany}
        onChange={(askCompany) => set({ ...draft, askCompany }, true)}
      />
      <CustomFieldsBlock
        custom={draft.custom ?? []}
        onChange={(custom) =>
          set({ ...draft, custom: custom.length ? custom : undefined }, true)
        }
      />
      {!res.success && (
        <ErrText msg="Not saved yet: check the settings above." />
      )}
    </Group>
  );
}
