import { Suspense } from "react";
import { Copy } from "lucide-react";
import { Panel, Row } from "@/components/detail-kit";
import type { Viewer } from "@/lib/auth/permissions";
import { classLandingPages } from "@/lib/classes/landing-pages";
import { canReadClassProfit, classProfit } from "@/lib/classes/profit";
import { formatMoneyMyr } from "@/lib/format/money";
import { CopyButton } from "../../social/copy-button";

// The class's public sign-up link (top of the Details tab) and what the class
// made after ads (bottom). Each loads and fails on its own, so a slow or broken
// read never takes the class page down with it.
export function ClassLandingPage({
  classCode,
  viewer,
}: {
  classCode: string;
  viewer: Viewer;
}) {
  return (
    <Panel title="thelead.io landing page">
      <Suspense fallback={<Note>Loading…</Note>}>
        <LandingPages classCode={classCode} viewer={viewer} />
      </Suspense>
    </Panel>
  );
}

export function ClassProfitPanel({
  classId,
  viewer,
}: {
  classId: string;
  viewer: Viewer;
}) {
  if (!canReadClassProfit(viewer)) return null;
  return (
    <Panel title="Profit and loss (after ads)">
      <Suspense fallback={<Note>Loading…</Note>}>
        <Profit classId={classId} viewer={viewer} />
      </Suspense>
    </Panel>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-ink-muted text-sm">{children}</p>;
}

async function LandingPages({
  classCode,
  viewer,
}: {
  classCode: string;
  viewer: Viewer;
}) {
  const urls = await classLandingPages(classCode, viewer).catch((err) => {
    console.error("[class page] landing pages failed", err);
    return null;
  });
  if (!urls) return <Note>Couldn&apos;t load the link. Refresh the page.</Note>;
  if (urls.length === 0)
    return (
      <Note>
        No landing page yet. The link shows here once a published page&apos;s
        form sells this class.
      </Note>
    );
  return (
    <ul className="space-y-2">
      {urls.map((url) => (
        <li key={url} className="flex items-center gap-2 text-sm">
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-blue-ink min-w-0 break-all hover:underline"
          >
            {url}
          </a>
          <CopyButton
            text={url}
            label={
              <>
                <Copy aria-hidden="true" className="size-4" />
                <span className="sr-only">Copy sign-up link</span>
              </>
            }
            className="border-line bg-surface-muted shrink-0 cursor-pointer rounded-md border p-1.5 text-xs"
          />
        </li>
      ))}
    </ul>
  );
}

async function Profit({
  classId,
  viewer,
}: {
  classId: string;
  viewer: Viewer;
}) {
  const p = await classProfit(classId, viewer).catch((err) => {
    console.error("[class page] profit failed", err);
    return null;
  });
  if (!p)
    return <Note>Couldn&apos;t load these numbers. Refresh the page.</Note>;
  // Some prices are missing, so the real figures can only be higher.
  const known = (myr: string) =>
    p.unpricedSeats > 0
      ? `At least ${formatMoneyMyr(myr)}`
      : formatMoneyMyr(myr);
  const loss = p.profitMyr !== null && Number(p.profitMyr) < 0;
  return (
    <>
      <Line label="Sales from paid seats">
        {p.salesMyr === null ? "Not recorded" : known(p.salesMyr)}
      </Line>
      <Line label="Payments recorded">{formatMoneyMyr(p.paymentsMyr)}</Line>
      <Line label="Ad spend">
        {p.adSpendMyr === null
          ? "No linked ad spend"
          : formatMoneyMyr(p.adSpendMyr)}
      </Line>
      <Line label={<b>{loss ? "Loss after ads" : "Profit after ads"}</b>}>
        <b className={loss ? "text-danger" : undefined}>
          {p.profitMyr === null ? "Can't tell yet" : known(p.profitMyr)}
        </b>
      </Line>
      <Line label="Paid seats">{p.paidSeats}</Line>
      <Line label="Waiting to pay">{p.waiting}</Line>
      <Line label="Cost per Meta sign-up">
        {p.costPerMetaSignupMyr === null
          ? "—"
          : formatMoneyMyr(p.costPerMetaSignupMyr)}
      </Line>
      <div className="mt-2 space-y-1">
        {p.unpricedSeats > 0 && (
          <p className="text-sm">
            {p.unpricedSeats} of {p.paidSeats} paid seats have no payment or
            price recorded, so their sales are missing here.
          </p>
        )}
        {p.leadersClubSeats > 0 && (
          <p className="text-sm">
            {p.leadersClubSeats === 1
              ? "1 LEADER Club seat counts"
              : `${p.leadersClubSeats} LEADER Club seats count`}{" "}
            as RM0 here. Their yearly fee isn&apos;t included.
          </p>
        )}
        <Note>
          Trainer, venue and food costs are not included. A seat with no payment
          record, such as HRDC, counts at its recorded price. Prices are as
          charged, including any SST.
        </Note>
      </div>
    </>
  );
}

function Line({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Row>
      <span className="text-ink-muted">{label}</span>
      <span className="tabular-nums">{children}</span>
    </Row>
  );
}
