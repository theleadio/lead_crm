import { getCurrentUser } from "@/lib/auth/current-user";
import {
  canConfirmHrdcMoney,
  canWriteBrochure,
  canWriteDealIn,
  canWriteClass,
  canWriteEnrolment,
  permissionFor,
} from "@/lib/auth/permissions";
import { bukkuFromEnv } from "@/lib/bukku/client";
import { watiFromEnv } from "@/lib/wati/send";
import { dealSides } from "@/lib/quotations/clash";
import { DealDetailView } from "./deal-detail";
import { SidesNote } from "./sides-note";

// Spec §9.6. Hiding the form is UX only — GET and PATCH re-check (§6).
export default async function DealPage(props: PageProps<"/deals/[id]">) {
  const { id } = await props.params;
  const user = await getCurrentUser();
  const canRead = user ? permissionFor(user, "deal", "read").allowed : false;

  // part_time has no deal access at all (§6), so the screen says so rather
  // than firing a request that can only come back 403. Same wording as 9.5.
  if (!user || !canRead)
    return (
      <div
        role="alert"
        className="border-line bg-surface-raised rounded-md border p-6 text-sm"
      >
        <p className="text-ink font-medium">
          You don&apos;t have access to deals. Ask a super admin if you need it.
        </p>
      </div>
    );

  const taskWrite = permissionFor(user, "task", "write");
  const sides = await dealSides(id, user);
  return (
    <>
      {sides && <SidesNote dealId={id} sides={sides} />}
      <DealDetailView
        id={id}
        access={{
          individual: canWriteDealIn(user, "individual"),
          corporate: canWriteDealIn(user, "corporate"),
          confirmMoney: canConfirmHrdcMoney(user),
          brochure: canWriteBrochure(user),
          enrol: canWriteEnrolment(user),
          classWrite: canWriteClass(user),
        }}
        whatsappReady={Boolean(watiFromEnv())}
        bukkuReady={Boolean(bukkuFromEnv())}
        taskAccess={
          taskWrite.allowed
            ? { viewerId: user.id, assignedOnly: taskWrite.assignedOnly }
            : null
        }
      />
    </>
  );
}
