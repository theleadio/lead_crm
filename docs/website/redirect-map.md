# ai.thelead.io to thelead.io: draft 301 map

Status: working map, approved by Shawn on 11 Dec 2026 to proceed with these slugs; paths can be edited later. Shawn decided to keep 301s for about a year.
Old URLs come from `/mnt/project-files/merge/landing-pages-spec/` (README and per-page files,
captured 3 Dec from the live SalesProcess pages). New slugs are PROPOSED: the final slug list
is still Shawn's to confirm, and the only move already made is Video Editing CN. The `-cn`,
`-payment`, `-thank-you` naming copies that one. Keep the query string on every redirect
(ad UTM tags). Paths on thelead.io end with `/`.

Rows marked ? are my guess, not confirmed. Rows marked ?? I could not map: Shawn to decide.

| Old URL on ai.thelead.io | New URL on thelead.io | Note |
|---|---|---|
| `/ai-agents-foundation` | `/certifications/ai-agents-foundation/` | |
| `/ai-agents-foundation-form` | `/certifications/ai-agents-foundation-payment/` | ? old "form" page; the new funnel may use another step |
| `/cn/ai-agents-foundation` | `/certifications/ai-agents-foundation-cn/` | |
| `/cn/ai-agents-foundation-form` | `/certifications/ai-agents-foundation-cn-payment/` | ? |
| `/en/courses/ai-full-stack-building-certification` | `/certifications/ai-full-stack-building-certification/` | |
| `/ai-full-stack-building-certification-payment-form` | `/certifications/ai-full-stack-building-certification-payment/` | |
| `/cn/courses/ai-full-stack-building-certification` | `/certifications/ai-full-stack-building-certification-cn/` | |
| `/cn/ai-full-stack-building-certification-payment-form` | `/certifications/ai-full-stack-building-certification-cn-payment/` | |
| `/en/courses/ai-agentic-automation-certification` | `/certifications/ai-agentic-automation-certification/` | |
| `/ai-agentic-automation-certification-payment-form` | `/certifications/ai-agentic-automation-certification-payment/` | |
| `/cn/courses/ai-agentic-automation-certification` and `...-1` | `/certifications/ai-agentic-automation-certification-cn/` | Both exist (captured 11 Dec, see `landing-pages-spec/04b`). The first is current (Penang 14-15 Dec, own payment form); `-1` is an older copy with a SalesProcess payment link. Both redirect here; funnel not built yet |
| `/en/courses/professional-ai-engineering-certification` | `/certifications/professional-ai-engineering-certification/` | |
| `/professional-ai-engineering-certification-payment-form` | `/certifications/professional-ai-engineering-certification-payment/` | |
| `/en/courses/ai-for-data-science` | `/certifications/ai-for-data-science/` | |
| `/ai-for-data-science-payment-form` | `/certifications/ai-for-data-science-payment/` | ? target of the Express Checkout button not confirmed in the capture |
| `/cn/courses/ai-vibe-coding-certification` | none (retired) | Shawn, 11 Dec: retire it. No funnel, no redirect (404 or site-wide fallback) |
| `/cn/ai-vibe-coding-certification-payment-form` | none (retired) | same |
| `/claude-video-editing-workshop` and `/claude-ai-video-editing` | `/certifications/claude-ai-video-editing-cn/` | already moved (Shawn's notes) |
| `/claude-ai-video-editing-payment-form` | `/certifications/claude-ai-video-editing-cn-payment/` | already moved |
| `/en/workshop/claude-ai-mastery` | `/programmes-events/claude-ai-mastery/` | Zhixuan: Mastery under programmes-events |
| `/claude-ai-mastery-payment-form` | `/programmes-events/claude-ai-mastery-payment/` | |
| `/cn/workshop/claude-ai-mastery` | `/programmes-events/claude-ai-mastery-cn/` | |
| `/en/workshop/vibe-coding-mastery` | `/programmes-events/ai-vibe-coding-mastery/` | ? not captured |
| `/cn/workshop/vibe-coding-mastery` | `/programmes-events/ai-vibe-coding-mastery-cn/` | ? KL |
| `/cn/workshop/vibe-coding-mastery-jb` | `/programmes-events/ai-vibe-coding-mastery-jb-cn/` | ? JB |
| `/ai-vibe-coding-mastery-payment-form` | `/programmes-events/ai-vibe-coding-mastery-cn-payment/` | ? |
| `/en/workshop/youth-vibe-coding-bootcamp` | `/programmes-events/youth-vibe-coding-bootcamp/` | ? workshop vs certification |
| `/youth-vibe-coding-bootcamp-payment-form` | `/programmes-events/youth-vibe-coding-bootcamp-payment/` | ? |
| `/cn/aios-workshop` | `/programmes-events/aios-ai-agents-workshop-cn/` | ? |
| `/cn/penang-ai-agents-workshop-payment` and `/cn/aios-workshop-payment-form` | `/programmes-events/aios-ai-agents-workshop-cn-payment/` | ? |
| `/ai-agents-online-workshop` | `/programmes-events/ai-agents-online-workshop/` | ? |
| `/ai-agents-online-workshop-payment-form` and `/ai-agents-foundation/payment` | `/programmes-events/ai-agents-online-workshop-payment/` | ? the workshop's button points at the Foundation payment page; confirm which funnel owns it |
| `/program` | none | returned 404 in the capture |
| `/codex-online-workshop`, `/ai-vibe-coding-online-workshop`, `/ai-agent-mastery-workshop` | ?? | older pages, not captured; confirm if they still exist |
| any other ai.thelead.io path | ?? | `https://thelead.io/` or a 404? Thank-you pages and other SalesProcess steps were not captured |

## Update, 11 Dec (Shawn ran the apply)

The 14 draft funnels (37 steps) now have the new paths above (page, `-payment`, `-thank-you`) in the CRM,
all still drafts. Rows marked ? are still proposals. Old thank-you URLs follow the old funnel layout
(`<old page>/thank-you`). Not moved: the legacy AI Vibe Coding certification, the intention form (`/program`),
and the "(old, replaced 3 Dec)" copies.

## Query 1 result (Shawn, 11 Dec, production)

Only the Video Editing CN funnel exists in the CRM, all 3 steps live and no redirects set:
`/certifications/claude-ai-video-editing-cn`, `-payment`, `-thank-you`. So those 3 rows
are confirmed. Every other new path in the table is not built yet: the target slugs are
proposals until each funnel is moved. Old thank-you URL for Video Editing is still unmapped.

## Query 2 result (Shawn, 11 Dec, production): pages with an HTML embed

- `/certifications/claude-ai-video-editing-cn`: element `e_8a4d2f40470e`
- `/certifications/claude-ai-video-editing-cn-thank-you`: element `e_113c2407ce3d`

Only these two. Zhixuan needs to serve `/api/site/embed/<pageId>/<elementId>` for them
(signed route `/api/website/embed/...` is in this PR). The payment page has no HTML embed.
Not checked: whether these are "whole page" embeds (rendered inline, no iframe) or iframe embeds.

## Read-only queries (run in the production database)

1. What the CRM already serves at ai.thelead.io (these are the paths that will exist on
   thelead.io once moved; compare with the table):

```sql
SELECT r.path, r.redirect_to, s.name AS funnel, p.kind, p.position,
       (p.active_version_id IS NOT NULL) AS live
FROM sales.site_route r
JOIN sales.site_page p ON p.id = r.page_id
JOIN sales.site s ON s.id = p.site_id
WHERE r.domain = 'ai.thelead.io'
ORDER BY s.name, p.position;
```

2. Pages that use an HTML embed (also needed by Zhixuan):

```sql
SELECT DISTINCT r.path, e->>'id' AS element
FROM sales.site_page p
JOIN sales.page_version v ON v.id = p.active_version_id
JOIN sales.site_route r ON r.page_id = p.id,
     jsonb_path_query(v.project, '$.**.els[*] ? (@.type=="embed" && @.props.mode=="html")') e
WHERE v.status = 'published';
```

Both only read. I checked that both run on a local test database (empty, so no real results); I wrote them
against the table definitions. Not run against production.
