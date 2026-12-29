// Our WhatsApp numbers (digits, as conversation.business_phone holds them) and
// the service each is connected to. A chat's number decides where its replies
// go. If a number moves to another service, change its line here: the chats
// stay as they are.

export type WhatsAppApp = "wati" | "whatchimp";

// The number customers use. Only its chats make enquiries, touchpoints and
// deals, and start automations; the others stay in the Inbox. Also the
// column's default (migration 053).
export const MAIN_NUMBER = "60174508388";

const APPS: Record<string, WhatsAppApp> = {
  [MAIN_NUMBER]: "wati",
  "601125536054": "whatchimp",
};

export const OUR_NUMBERS = Object.keys(APPS);

export const appOf = (businessPhone: string): WhatsAppApp | null =>
  APPS[businessPhone] ?? null;

export const APP_NAME: Record<WhatsAppApp, string> = {
  wati: "WATI",
  whatchimp: "WhatChimp",
};
