import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth/current-user";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { canSeeLeadCounts } from "@/lib/home/service";
import { workshopSignups, type SignupSource } from "@/lib/home/workshops";

// The people behind one Free workshops count on Home. For the roles that see
// that section; contact details are masked as on the People list.
const SOURCE: Record<SignupSource, string> = {
  ad: "Ad",
  organic: "Website, not an ad",
  unknown: "Unknown",
};

export default async function SignupsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user || !canSeeLeadCounts(user)) notFound();
  const { title, language, date } = await searchParams;
  if (
    typeof title !== "string" ||
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    (language !== "en" && language !== "zh")
  )
    notFound();
  const list = await workshopSignups(user, { title, language, date });
  if (!list) notFound();
  const count = list.people.length;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <Link href="/dashboard" className="text-ink-muted text-sm underline">
          Back to Dashboard
        </Link>
        <h1 className="text-[28px] leading-tight font-bold">{list.title}</h1>
        <p className="text-ink-muted text-sm">
          {formatDate(`${date}T00:00:00Z`)} ·{" "}
          {language === "zh" ? "中文" : "English"} · {count}{" "}
          {count === 1 ? "sign-up" : "sign-ups"}
        </p>
      </header>
      <div className="border-line bg-surface-raised overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Session</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Signed up</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.people.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link
                    href={`/people/${p.id}`}
                    className="font-semibold underline underline-offset-2"
                  >
                    {p.fullName}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {p.phone ?? "—"}
                </TableCell>
                <TableCell>{p.email ?? "—"}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {p.session ?? "—"}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {SOURCE[p.source]}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatDateTime(p.signedUpAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
