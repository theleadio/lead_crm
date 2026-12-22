import { db } from "../sql.ts";
import { PUBLIC_HOST } from "./host.ts";
import { orderFormSettingsSchema, type OrderFormSettings } from "./model.ts";
import { components } from "./publish.ts";
import { isUuid } from "./stats.ts";

export type PublishedOrderBlock = {
  path: string;
  siteId: string;
  siteSettings: unknown;
  order: OrderFormSettings;
};

// An order block as it is on the PUBLISHED checkout page of the public site.
// The order form endpoint offers classes from it, and the CRM's register step
// reads a two-person (2 pax) price from it, so neither believes the visitor.
export async function publishedOrderBlock(
  pageId: string,
  formId: string,
): Promise<PublishedOrderBlock | null> {
  if (!isUuid(pageId)) return null;
  const [page] = await db()`
    SELECT p.path, p.site_id, s.settings, v.html
    FROM sales.site_page p JOIN sales.site s ON s.id = p.site_id
    JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
    WHERE p.id = ${pageId} AND s.domain = ${PUBLIC_HOST} AND p.kind = 'checkout'`;
  if (!page) return null;
  const block = components((page.html as string | null) ?? "", "order").find(
    (c) => c.id === formId,
  );
  const parsed = orderFormSettingsSchema.safeParse(block?.settings);
  if (!block || !parsed.success) return null;
  return {
    path: page.path as string,
    siteId: page.site_id as string,
    siteSettings: page.settings,
    order: parsed.data,
  };
}
