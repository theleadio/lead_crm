// A READ-ONLY look at how recent Bukku sales invoices are set up, so the values
// the sender needs (lib/payments/bukku.ts: income account, tax code, payment
// method, deposit account, classification code) are copied from the company's
// own books instead of guessed. It uses the website's Bukku connection (the one
// the HRDC quotation uses), creates and changes nothing, and returns no
// customer name, address or free text.
import type { BukkuEnv } from "./bukku.ts";

export type Named = { id: number | null; name: string };

export type InvoiceSetup = {
  mode: "cash" | "credit";
  // Its title, description or tags mention HRD Corp.
  hrd: boolean;
  lines: { account: Named; tax: Named; classification: string | null }[];
  payments: { method: Named; account: Named }[];
  count: number;
  latestDate: string;
  latestNumber: string;
};

// Money received on billed invoices: how it was paid and where it went.
export type Receipt = {
  method: Named;
  account: Named;
  count: number;
  latestDate: string;
};

export type SettingsReport =
  | {
      kind: "ok";
      setups: InvoiceSetup[];
      read: number;
      latestCashDate: string | null;
      receipts: Receipt[];
      // What can be chosen: every payment method and bank or cash account.
      methods: Named[];
      banks: Named[];
    }
  | { kind: "not_connected" }
  | { kind: "not_allowed" }
  | { kind: "unavailable"; status: number | null };

// How many of the newest invoices of each kind are opened.
const PER_MODE = 15;

class Refused extends Error {
  readonly status: number | null;
  constructor(status: number | null) {
    super("bukku read failed");
    this.status = status;
  }
}

type Json = Record<string, unknown>;

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);

export async function readInvoiceSetups(
  env: BukkuEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<SettingsReport> {
  const subdomain = env.BUKKU_SUBDOMAIN?.trim();
  const token = env.BUKKU_ACCESS_TOKEN?.trim();
  if (!subdomain || !token) return { kind: "not_connected" };
  const base = (env.BUKKU_API_URL?.trim() || "https://api.bukku.my").replace(
    /\/+$/,
    "",
  );

  async function call(path: string, body?: object): Promise<Json> {
    let res: Response;
    try {
      res = await fetchImpl(base + path, {
        // The only POST is /v2/lists, which reads.
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Company-Subdomain": subdomain!,
          Accept: "application/json",
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new Refused(null);
    }
    const json = (await res.json().catch(() => null)) as Json | null;
    if (!res.ok || !json) throw new Refused(res.status);
    return json;
  }

  try {
    const found: { id: number; mode: "cash" | "credit" }[] = [];
    for (const mode of ["cash", "credit"] as const) {
      const r = await call(
        `/sales/invoices?payment_mode=${mode}&sort_by=date&sort_dir=desc&page_size=${PER_MODE}`,
      );
      for (const t of list(r.transactions)) {
        const id = num(t.id);
        if (id !== null) found.push({ id, mode });
      }
    }

    // Names for the payment method and bank account ids. Without permission to
    // read them the ids are still shown.
    const methods = new Map<number, string>();
    const accounts = new Map<number, string>();
    const usable = { methods: [] as Named[], banks: [] as Named[] };
    try {
      const r = await call("/v2/lists", {
        lists: ["payment_methods", "accounts"],
      });
      const add = (
        into: Map<number, string>,
        items: Json[],
        pick: Named[],
        wanted: (i: Json) => boolean,
      ) => {
        for (const i of items) {
          const id = num(i.id);
          if (id !== null) {
            into.set(id, text(i.name));
            if (!i.is_archived && wanted(i))
              pick.push({ id, name: text(i.name) });
          }
          add(into, list(i.children), pick, wanted);
        }
      };
      add(
        methods,
        list((r.payment_methods as Json | undefined)?.items),
        usable.methods,
        () => true,
      );
      add(
        accounts,
        list((r.accounts as Json | undefined)?.items),
        usable.banks,
        (a) => a.system_type === "bank_cash",
      );
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
    }

    const deposit = (d: Json) => {
      const method = num(d.payment_method_id);
      const account = num(d.account_id);
      return {
        method: { id: method, name: methods.get(method ?? 0) ?? "" },
        account: { id: account, name: accounts.get(account ?? 0) ?? "" },
      };
    };

    // The newest receipts. A key without this permission still gets the rest.
    const receipts = new Map<string, Receipt>();
    try {
      const r = await call(
        `/sales/payments?sort_by=date&sort_dir=desc&page_size=${PER_MODE}`,
      );
      const ids = list(r.transactions).flatMap((t) => num(t.id) ?? []);
      for (let i = 0; i < ids.length; i += 5) {
        const answers = await Promise.all(
          ids.slice(i, i + 5).map((id) => call(`/sales/payments/${id}`)),
        );
        for (const answer of answers) {
          const t = (answer.transaction ?? {}) as Json;
          if (t.status === "void") continue;
          const date = text(t.date);
          for (const d of list(t.deposit_items)) {
            const paid = deposit(d);
            const key = JSON.stringify(paid);
            const have = receipts.get(key);
            if (!have)
              receipts.set(key, { ...paid, count: 1, latestDate: date });
            else {
              have.count++;
              if (date > have.latestDate) have.latestDate = date;
            }
          }
        }
      }
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
    }

    const setups = new Map<string, InvoiceSetup>();
    let read = 0;
    let latestCashDate: string | null = null;
    // Five at a time: well inside Bukku's limit of 600 requests a minute.
    for (let i = 0; i < found.length; i += 5) {
      const batch = found.slice(i, i + 5);
      const answers = await Promise.all(
        batch.map((f) => call(`/sales/invoices/${f.id}`)),
      );
      answers.forEach((answer, n) => {
        const t = (answer.transaction ?? {}) as Json;
        if (t.status === "void") return;
        read++;
        const mode = batch[n].mode;
        const date = text(t.date);
        if (mode === "cash" && date > (latestCashDate ?? ""))
          latestCashDate = date;
        const lines = list(t.form_items).map((l) => ({
          account: { id: num(l.account_id), name: text(l.account_name) },
          tax: { id: num(l.tax_code_id), name: text(l.tax_code) },
          classification: text(l.classification_code)
            ? `${text(l.classification_code)} ${text(l.classification_name)}`.trim()
            : null,
        }));
        const payments = list(t.deposit_items).map(deposit);
        const hrd = /\bhrd/i.test(
          [t.title, t.description, ...list(t.tag_names)].join(" "),
        );
        const unique = <T>(rows: T[]) => [
          ...new Map(rows.map((r) => [JSON.stringify(r), r])).values(),
        ];
        const setup = {
          mode,
          hrd,
          lines: unique(lines),
          payments: unique(payments),
        };
        const key = JSON.stringify(setup);
        const have = setups.get(key);
        if (!have)
          setups.set(key, {
            ...setup,
            count: 1,
            latestDate: date,
            latestNumber: text(t.number),
          });
        else {
          have.count++;
          if (date > have.latestDate) {
            have.latestDate = date;
            have.latestNumber = text(t.number);
          }
        }
      });
    }
    return {
      kind: "ok",
      read,
      latestCashDate,
      receipts: [...receipts.values()].sort((a, b) => b.count - a.count),
      ...usable,
      setups: [...setups.values()].sort(
        (a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate),
      ),
    };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return e.status === 401 || e.status === 403
      ? { kind: "not_allowed" }
      : { kind: "unavailable", status: e.status };
  }
}
