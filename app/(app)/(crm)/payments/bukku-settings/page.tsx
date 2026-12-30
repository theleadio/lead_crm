import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { bukkuConfig } from "@/lib/payments/bukku";
import {
  readInvoiceSetups,
  type Named,
  type SettingsReport,
} from "@/lib/payments/bukku-settings";
import { NoAccess, page as pageWidth, PageHeader, table as t } from "../../ui";
import { SendNow } from "./send-now";

// How recent Bukku invoices are set up, read only (lib/payments/bukku-settings),
// and whether the CRM's sender is on. Finance and super admin.

const named = (n: Named) =>
  n.id === null ? "None" : `${n.name || "Unnamed"} (id ${n.id})`;

const PROBLEM: Record<Exclude<SettingsReport["kind"], "ok">, string> = {
  not_connected: "Bukku isn't connected on this site.",
  not_allowed:
    "The CRM's Bukku key isn't allowed to read invoices. In Bukku, check the access token's permissions.",
  unavailable: "Couldn't read from Bukku just now. Reload to try again.",
};

export default async function BukkuSettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (user.role !== "super_admin" && user.role !== "finance")
    return <NoAccess />;

  const report = await readInvoiceSetups(process.env);
  const sending = bukkuConfig(process.env) !== null;

  return (
    <section className={pageWidth}>
      <PageHeader
        title="Bukku invoice settings"
        lede={
          <>
            How the latest Bukku invoices are set up. Nothing here changes
            Bukku.{" "}
            <Link href="/payments" className="underline">
              Back to Payments
            </Link>
          </>
        }
      />
      <p className="text-sm">
        Automatic invoices are <b>{sending ? "on" : "off"}</b>.
      </p>
      {sending && user.role === "super_admin" && <SendNow />}

      {report.kind !== "ok" ? (
        <p className="text-danger mt-4 text-sm">{PROBLEM[report.kind]}</p>
      ) : (
        <>
          <p className="text-ink-muted mt-2 text-sm">
            {report.read} invoices read. Latest one paid on the spot:{" "}
            {report.latestCashDate ?? "none"}.
          </p>
          <div className={t.wrap}>
            <table className={t.table} style={{ minWidth: 880 }}>
              <thead>
                <tr>
                  <th className={t.th}>Kind</th>
                  <th className={t.th}>Income account</th>
                  <th className={t.th}>Tax code</th>
                  <th className={t.th}>Classification</th>
                  <th className={t.th}>Payment method</th>
                  <th className={t.th}>Money goes to</th>
                  <th className={t.th}>Invoices</th>
                </tr>
              </thead>
              <tbody>
                {report.setups.map((s, i) => (
                  <tr key={i} className={t.row}>
                    <td className={t.td}>
                      {s.mode === "cash" ? "Paid on the spot" : "Billed"}
                      {s.hrd && <span className={t.sub}>HRD Corp</span>}
                    </td>
                    <td className={t.td}>
                      {s.lines.map((l, n) => (
                        <span key={n} className="block">
                          {named(l.account)}
                        </span>
                      ))}
                    </td>
                    <td className={t.td}>
                      {s.lines.map((l, n) => (
                        <span key={n} className="block">
                          {named(l.tax)}
                        </span>
                      ))}
                    </td>
                    <td className={t.td}>
                      {s.lines.map((l, n) => (
                        <span key={n} className="block">
                          {l.classification ?? "None"}
                        </span>
                      ))}
                    </td>
                    <td className={t.td}>
                      {s.payments.length
                        ? s.payments.map((p, n) => (
                            <span key={n} className="block">
                              {named(p.method)}
                            </span>
                          ))
                        : "—"}
                    </td>
                    <td className={t.td}>
                      {s.payments.length
                        ? s.payments.map((p, n) => (
                            <span key={n} className="block">
                              {named(p.account)}
                            </span>
                          ))
                        : "—"}
                    </td>
                    <td className={t.td}>
                      {s.count}
                      <span className={t.sub}>
                        {s.latestNumber}, {s.latestDate}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mt-8 text-[15px] font-semibold">
            Money received on billed invoices
          </h2>
          {report.receipts.length ? (
            <ul className="mt-2 text-sm">
              {report.receipts.map((r, i) => (
                <li key={i}>
                  {named(r.method)} into {named(r.account)}: {r.count}, latest{" "}
                  {r.latestDate}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted mt-2 text-sm">None could be read.</p>
          )}

          <h2 className="mt-6 text-[15px] font-semibold">
            Payment methods and bank accounts in Bukku
          </h2>
          <p className="mt-2 text-sm">
            Methods: {report.methods.map(named).join(", ") || "none read"}
          </p>
          <p className="mt-1 text-sm">
            Bank and cash accounts:{" "}
            {report.banks.map(named).join(", ") || "none read"}
          </p>
        </>
      )}
    </section>
  );
}
