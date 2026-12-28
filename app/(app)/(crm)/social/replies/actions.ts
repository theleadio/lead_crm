"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import { deleteRule, saveRule, saveTesters } from "@/lib/sales/social/replies";
import { SocialError, type Actor } from "@/lib/sales/social/social";

// Server Actions are public POST endpoints: the user comes from the session,
// and lib/sales/social/replies.ts checks the role and every field.

async function run(change: (a: Actor) => Promise<void>, ok: string) {
  const u = await getCurrentUser();
  if (!u) redirect("/sign-in");
  let q = `result=${ok}`;
  try {
    await change({ id: u.id, role: u.role });
  } catch (e) {
    if (!(e instanceof SocialError)) throw e;
    q =
      e.code === "forbidden"
        ? "result=forbidden"
        : e.code === "not_found"
          ? "result=gone"
          : `result=invalid${e.reason ? `&why=${e.reason}` : ""}`;
  }
  revalidatePath("/social/replies");
  redirect(`/social/replies?${q}`);
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function saveRuleAction(form: FormData) {
  await run(
    (a) =>
      saveRule(a, {
        id: text(form, "id") || null,
        keywords: text(form, "keywords"),
        message: text(form, "message"),
        channels: form.getAll("channels").map(String),
        on: form.get("on") === "on",
      }),
    "reply_saved",
  );
}

export async function deleteRuleAction(form: FormData) {
  await run((a) => deleteRule(a, text(form, "id")), "reply_deleted");
}

export async function saveTestersAction(form: FormData) {
  await run((a) => saveTesters(a, text(form, "testers")), "testers_saved");
}
