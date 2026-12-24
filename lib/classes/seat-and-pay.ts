import { versionHeaders } from "../api/version-headers.ts";
import type { EnrolmentDetail } from "../enrolments/types.ts";

// The browser's steps for one person in "Add several people": their seat, its
// price, their bank transfer. An answer can get lost after the CRM has saved,
// so each step first looks at what is there and never does it a second time.

export type SeatState = {
  seatId?: string;
  // A seat was asked for and the answer never came: it may be there.
  seatUnsure?: boolean;
};

const send = async (
  method: string,
  url: string,
  body: object,
  headers = {},
) => {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  // The server gave up half way, so it may still have saved.
  if (res.status >= 500) throw new TypeError("No answer");
  return res;
};

const errorOf = async (res: Response) =>
  (await res.json().catch(() => null))?.error as
    | {
        code?: string;
        message?: string;
        fields?: Record<string, unknown>;
        existing?: { id: string };
      }
    | undefined;
const words = (e: Awaited<ReturnType<typeof errorOf>>, fallback: string) =>
  Object.values(e?.fields ?? {})[0]?.toString() ?? e?.message ?? fallback;

async function readSeat(id: string): Promise<EnrolmentDetail> {
  const res = await fetch(`/api/enrolments/${id}`);
  if (!res.ok) throw new TypeError("No answer");
  return res.json();
}

export async function seatAndPay(
  input: {
    personId: string;
    classId: string;
    payer: "company" | "self";
    // Blank leaves the class's own price.
    amount: string;
    payment?: { paidOn: string; referenceNo?: string };
  },
  state: SeatState,
  keep: (patch: SeatState) => void,
): Promise<{ added: true } | { error: string }> {
  const { personId, classId, payer, amount, payment } = input;
  let id = state.seatId;
  if (!id) {
    keep({ seatUnsure: true });
    const res = await send("POST", "/api/enrolments", {
      personId,
      classId,
      status: "payment_pending",
      payerType: payer,
    });
    if (res.ok) id = (await res.json()).id as string;
    else {
      const e = await errorOf(res);
      if (e?.code === "already_enrolled" && state.seatUnsure && e.existing) {
        const seat = await readSeat(e.existing.id);
        // Only one that looks like ours; any other is for staff to open.
        if (
          seat.status === "payment_pending" &&
          seat.payerType === payer &&
          !seat.payments?.length
        )
          id = seat.id;
      }
      if (!id) {
        keep({ seatUnsure: false });
        return { error: words(e, "Couldn't add their seat.") };
      }
    }
    keep({ seatId: id, seatUnsure: false });
  }

  const seat = await readSeat(id);
  const paid = seat.payments?.some((p) => p.status === "succeeded");
  let version = seat.version;
  // No price is not the same as RM0.
  if (
    amount &&
    !paid &&
    (seat.pricePaidMyr === null || Number(seat.pricePaidMyr) !== Number(amount))
  ) {
    const res = await send(
      "PATCH",
      `/api/enrolments/${id}`,
      { price: { pricePaidMyr: amount, reason: "Added with several people" } },
      versionHeaders(version),
    );
    if (!res.ok)
      return {
        error: `Added, but the price was not saved: ${words(await errorOf(res), "try again.")}`,
      };
    version = (await res.json()).version;
  }

  if (payment && !paid) {
    const res = await send(
      "POST",
      "/api/payments/manual",
      {
        enrolmentId: id,
        method: "bank_transfer",
        amountMyr: amount,
        ...payment,
      },
      versionHeaders(version),
    );
    if (!res.ok)
      return {
        error: `Added, but the payment was not saved: ${words(await errorOf(res), "try again.")}`,
      };
  }
  return { added: true };
}
