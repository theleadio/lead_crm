import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { formatDate } from "@/lib/format/date";
import { canSeeLeadCounts } from "@/lib/home/service";
import { workshopSignups } from "@/lib/home/workshops";
import { SignupTable } from "./signup-table";

// The people behind one Free workshops count on Home. For the roles that see
// that section; contact details are masked as on the People list.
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
      <SignupTable people={list.people} />
    </div>
  );
}
