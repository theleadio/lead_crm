import { facebookConfigFromEnv, type FacebookConfig } from "./facebook.ts";
import { graph, GraphError, type GraphConfig } from "./graph.ts";
import type { InstagramConfig } from "./instagram.ts";

// Turns the one token a person saves into what the posting job needs.
//
// META_SYSTEM_USER_TOKEN is the never-expiring token of the system user in
// Meta Business settings. Posting needs a PAGE token, so each run asks Meta
// for it (GET /me/accounts), together with the Instagram account linked to
// that Page. Nothing derived is stored or printed.
//
// With several Pages, FACEBOOK_PAGE_ID says which one; with one it isn't
// needed. FACEBOOK_PAGE_ID + FACEBOOK_PAGE_TOKEN (a Page token made by hand)
// still work when there is no system user token.

export type SocialAccounts = {
  facebook: FacebookConfig;
  // null: no Instagram account is linked to the Page (or the token can't see
  // it), so Instagram posts wait for a person.
  instagram: InstagramConfig | null;
};

type Page = {
  id?: unknown;
  access_token?: unknown;
  instagram_business_account?: { id?: unknown };
};

const FIELDS = "id,access_token,instagram_business_account";

export async function connectSocial(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): Promise<SocialAccounts | null> {
  const system = env.META_SYSTEM_USER_TOKEN?.trim();
  const direct = facebookConfigFromEnv(env);
  if (!system && !direct) return null;
  const base: Omit<GraphConfig, "token"> = {
    graphVersion: env.META_GRAPH_VERSION?.trim() || "v25.0",
    ...(fetchImpl ? { fetchImpl } : {}),
  };

  let pageId: string;
  let token: string;
  let page: Page;
  if (system) {
    const list = await graph(
      { ...base, token: system },
      "Facebook",
      "GET",
      "me/accounts",
      { fields: FIELDS, limit: "100" },
    );
    const pages = (list.data ?? []) as Page[];
    const want = env.FACEBOOK_PAGE_ID?.trim();
    const found = want
      ? pages.find((p) => p.id === want)
      : pages.length === 1
        ? pages[0]
        : undefined;
    if (!found)
      throw new GraphError(
        want
          ? "the token has no access to the Page in FACEBOOK_PAGE_ID"
          : `the token sees ${pages.length} Pages: set FACEBOOK_PAGE_ID to the one to post to`,
        false,
      );
    if (typeof found.id !== "string" || typeof found.access_token !== "string")
      throw new GraphError("Facebook gave no Page token", false);
    page = found;
    pageId = found.id;
    token = found.access_token;
  } else {
    pageId = direct!.pageId;
    token = direct!.token;
    // Facebook posting must not depend on this extra question.
    page = await graph({ ...base, token }, "Facebook", "GET", pageId, {
      fields: "instagram_business_account",
    }).catch(() => ({}));
  }
  const ig = page.instagram_business_account?.id;
  return {
    facebook: { ...base, pageId, token },
    instagram: typeof ig === "string" ? { ...base, igUserId: ig, token } : null,
  };
}
