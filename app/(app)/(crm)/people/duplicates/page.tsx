import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/current-user";
import { listAutoMergePairs } from "@/lib/people/duplicate-bulk";
import { MergeButton } from "./merge-button";

// Super admin only. A dry run first: what would be merged, with examples.
export default async function DuplicatesPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "super_admin")
    return (
      <div className="space-y-2">
        <h1 className="text-xl font-semibold">Duplicates</h1>
        <p className="text-ink-muted">Only a super admin can merge people.</p>
      </div>
    );
  const { total, byReason, pairs, skippedDifferentName } =
    await listAutoMergePairs(15);
  return (
    <div className="space-y-4">
      <Link href="/people" className="text-sm underline">
        ← People
      </Link>
      <h1 className="text-xl font-semibold">Merge duplicates</h1>
      <p className="text-ink-muted max-w-2xl">
        People flagged as the same name with the same phone number, or the same
        name with the same email username. Merging keeps the older record and
        moves everything from the newer one into it. It cannot be undone.
        &quot;Same name and company&quot; is left for you to judge one by one.
      </p>
      <p>
        <b>{total}</b> pairs would be merged ({byReason.phone} by phone,{" "}
        {byReason.email} by email).
        {skippedDifferentName > 0 &&
          ` ${skippedDifferentName} more share a phone but have different names (for example a family phone) and are left alone.`}
      </p>
      {total > 0 && (
        <div className="border-line overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-ink-muted text-left">
                <th className="p-2">Why</th>
                <th className="p-2">Newer record (merged away)</th>
                <th className="p-2">Older record (kept)</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((p) => (
                <tr key={p.sourceId} className="border-line border-t">
                  <td className="p-2">
                    same {p.reason}
                    {p.origin === "exact" ? " (exact)" : ""}
                  </td>
                  <td className="p-2">
                    <Link href={`/people/${p.sourceId}`} className="underline">
                      {p.source.name}
                    </Link>
                    <br />
                    <span className="text-ink-muted">
                      {p.source.email ?? "no email"} ·{" "}
                      {p.source.phone ?? "no phone"}
                    </span>
                  </td>
                  <td className="p-2">
                    <Link href={`/people/${p.targetId}`} className="underline">
                      {p.target.name}
                    </Link>
                    <br />
                    <span className="text-ink-muted">
                      {p.target.email ?? "no email"} ·{" "}
                      {p.target.phone ?? "no phone"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > 0 && <MergeButton total={total} />}
    </div>
  );
}
