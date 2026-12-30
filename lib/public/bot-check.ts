// A robot check for the public quotation form that needs no keys or accounts
// (30 Dec 2026; Shawn removed the Turnstile CAPTCHA on 4 Dec). Two parts:
//  - a hidden "trap" field that a person never sees but a form-filling robot
//    fills in;
//  - a minimum fill time: the page stamps the moment it opened, and a send
//    that arrives sooner than MIN_FILL_MS after it is a robot.
// Autofill by a real person is not blocked: the trap field is off the tab
// order, marked autocomplete="off" and hidden from screen readers, and a
// person who is too fast sees what to do (press Send again).

export const TRAP_FIELD = "contact_url_confirm";
export const OPENED_FIELD = "form_opened_at";
export const MIN_FILL_MS = 3000;
// A page left open for a day or more is not a bot sign, so no upper limit
// other than "not from the future".

export const BOT_REFUSED =
  "We could not send this form. Please try again, or email hi@thelead.io.";
export const TOO_FAST =
  "That was very quick. Please check your details and press Send again.";

export function botCheck(
  form: FormData,
  now: number = Date.now(),
): "ok" | "trap" | "too_fast" {
  const trap = form.get(TRAP_FIELD);
  if (typeof trap === "string" && trap.trim() !== "") return "trap";
  const opened = Number(form.get(OPENED_FIELD));
  // No stamp, or one from the future, comes from a script, not from our page.
  if (!Number.isFinite(opened) || opened <= 0 || opened > now + 60_000)
    return "trap";
  return now - opened < MIN_FILL_MS ? "too_fast" : "ok";
}
