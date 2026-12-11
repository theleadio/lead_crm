# LEAD programme price list (read from the public course pages)

Read on 30 Oct 2026 from the pages Shawn listed, for Zhixuan's return-on-ad-spend chart. Every price is in MYR **before** 8% SST. A page shows the price the website charges today; it is not a record of what any student paid.

## Certifications (2 days, in person, AI365 Hub, Oval Damansara)

| Course                                                   | Self-funded                      | HRDC-claimable                   | With 1-year coaching | Date on the page                                 |
| -------------------------------------------------------- | -------------------------------- | -------------------------------- | -------------------- | ------------------------------------------------ |
| AI Agentic Automation Certification                      | 3,200                            | 3,500                            | 9,250                | 11–12 Nov 2026                                   |
| AI Full-Stack Building Certification (AI 全栈开发认证课) | 3,200                            | 3,500                            | 9,250                | 14–15 Nov 2026 (Chinese), 2–3 Dec 2026 (English) |
| Professional AI Engineering Certification                | 3,200                            | 3,500                            | 9,250                | 17–18 Oct 2026 (past)                            |
| AI for Data Science Certification                        | 3,200                            | 3,500                            | 9,250                | none shown                                       |
| AI Agents Foundation                                     | 2,700 (launch promo; list 3,200) | 3,000 (launch promo; list 3,500) | none                 | none shown                                       |

Graduates get refresher classes for an RM 300 administrative fee (Agentic Automation page).

## One-day Mastery (in person)

| Workshop                                                             | Normal | HRDC-claimable | Date        |
| -------------------------------------------------------------------- | ------ | -------------- | ----------- |
| AI Vibe Coding 实战课, Kuala Lumpur                                  | 680    | 880            | 25 Oct 2026 |
| AI Vibe Coding 实战课, Johor Bahru (Crescendo International College) | 680    | 880            | 23 Oct 2026 |
| Claude AI Mastery                                                    | 680    | 880            | 1 Nov 2026  |

## Online workshop (Zoom, 2 hours)

| Workshop                                                  | Price | Date        |
| --------------------------------------------------------- | ----- | ----------- |
| AI Agents Online Workshop, Chinese (AI Agents 线上实作课) | 228   | 13 Oct 2026 |
| AI Agents Online Workshop, English                        | 228   | 20 Oct 2026 |

No HRDC price is shown for the online workshop.

## Checked against the SalesProcess products list

The products page in the sales system (38 products) agrees where it shows one price: AI Agents Online Workshop 228, AI Vibe Coding Mastery 680, AI Agent 基础认证课 2,700, Claude AI 实战课 680, and the 3,200 diplomas. It shows "N variants" or "N prices" for 23 products and no figure. Those variants were **not opened**, so they are probably the self-funded, HRDC and coaching tiers above, but that is a guess.

## Limits

- **Tier per student is unknown.** A seat count cannot say whether a student paid the self-funded or the HRDC price. `deal.funding_type` (or the LMS funding column) can, and the who-pays chart already reads it.
- **Older products** (Mar to Jun 2026 workshops such as Codex, Marketing AI Automation and OpenClaw) have no page in the list and no price here.
- **Not read:** the "LEAD programs intention form" (`thelead.io/program`) and the JooY ticket link for the 13 Oct workshop, which returned "Page Not Found".
- **Revenue from these prices is an estimate**, seats times list price. It ignores discounts, promos, refunds and unpaid seats. Label any chart built on it as estimated until real payments are imported.

## Sources

- https://ai.thelead.io/en/courses/ai-agentic-automation-certification
- https://ai.thelead.io/en/courses/ai-full-stack-building-certification and https://ai.thelead.io/cn/courses/ai-full-stack-building-certification
- https://ai.thelead.io/en/courses/professional-ai-engineering-certification
- https://ai.thelead.io/en/courses/ai-for-data-science
- https://ai.thelead.io/ai-agents-foundation
- https://ai.thelead.io/cn/workshop/vibe-coding-mastery and https://ai.thelead.io/cn/workshop/vibe-coding-mastery-jb
- https://ai.thelead.io/en/workshop/claude-ai-mastery
- https://ai.thelead.io/cn/aios-workshop and https://ai.thelead.io/ai-agents-online-workshop
- SalesProcess products list (signed-in page, read-only)

## Update 1 Dec 2026: the CRM stores the SST-inclusive price

Every price above is before 8% SST, as the pages show it. Shawn checked with finance on 1 Dec: the landing page may show the SST-inclusive price, or the ex-SST price plus 8% SST in detail, and the system stores the **inclusive** price. `apply-prices.mjs` now writes the inclusive figures: 3,456.00 (certifications), 734.40 (one-day mastery) and 246.24 (online workshop). The ex-SST figures in this file stay as the published list prices. A class price (`class.price_myr`) wins over the course price, so any class that already has one must be entered inclusive by hand.
