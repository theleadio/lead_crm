# HRDC board, ticks and grant email: design

22 Dec 2026. Agreed with Zixuan in chat. Items marked **(call)** are the author's and still need a check.

## Why

Finance needs to follow each HRDC case from the website form to the money arriving. Today HRDC requests open Individual deals, nothing tracks JD14 or the claim, and the grant email is written by hand. The live CRM has 0 corporate deals and 2 HRDC deals, both Individual (22 Dec).

## What it does

### Board

The Corporate tab is shown as **HRDC**. Columns: New, Quotation sent, Grant approved, Claim, Money in, Lost (the names Finance used in Excel; changed later on 22 Dec, Zixuan). "Won" never appears on this board: Money in is the screen name of the stored stage `won`, kept so Home and the open-deal counts still treat it as closed. Each stage also needs everything the stages before it need.

| Stage          | Needs                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------ |
| New            | nothing                                                                                    |
| Quotation sent | nothing; the grant email moves the deal here, or staff do when it was sent outside the CRM |
| Grant approved | company, headcount, funding type; ticked by hand, or moved by an approval date             |
| Claim          | JD14 received                                                                              |
| Money in       | HRDC claim submitted, and moved by Finance or super admin                                  |
| Lost           | a lost reason                                                                              |

- Every HRDC request goes here: the website HRDC form, and a landing page where the person picks HRDC, even for one seat.
- **Changing to HRDC later:** setting Funding type to HRDC on an open Individual deal moves it to New on the HRDC board, with headcount 1 if empty. Changing the funding away from HRDC while the deal is in New moves it back. After New, staff must move it back to New first.
- The Grant ID and the approval date are optional and block no move.
- A company is always required before Grant approved, even for one person (Zixuan, 22 Dec).
- **Paste box** (Finance and super admin): the company's reply is sorted in the browser by fixed rules into a Grant ID and people. Staff check it, then save. No outside service sees it.
- **New deal from a message** (Finance and super admin, HRDC board): the same box in the New deal window fills the company, address, contact and headcount. Create deal adds the company and contact when they are new; with a course and class picked, everyone found is also added as a participant. Someone already in the CRM is used when the email or phone and the name both match; if only the email or phone matches, staff decide on the deal's page.
- **PIC not attending:** the PIC is the deal's contact and needs no seat. A person the message calls PIC, contact person, person in charge or HR becomes the contact and is not ticked as a participant; otherwise the first person is the contact and is ticked. Staff can change both. Headcount counts the ticked people.
- **Website HRDC form:** `POST /api/public/leads` also takes `companyAddress` and `participants` (`fullName`, `icNumber`, `designation`, `email`, `phone`). They wait in `deal.hrdc_request`, seen only by Finance and super admin, already listed on the deal's page. Save all adds the company, people and seats, and takes them off the waiting list. Nothing is saved unchecked, because the form is public.
- **Class:** picked on the deal's Edit form (or in New deal) while nobody has a seat, from the deal's course only. Once participants have seats it follows them, and changes by transferring them. This replaces spec §9.6's read-only class.
- **Enquiries:** Finance can convert an enquiry they can read to an HRDC deal, and nothing else on it.
- A company paying by invoice without HRDC stays on the Individual board with the company filled in.

### Ticks on the deal

- **JD14 received**: anyone who can edit the deal.
- **HRDC claim submitted**: Finance and super admin.
- **Money in**: Finance and super admin. Ticking it moves the card to the Money in column, so it is not stored twice. It does not record revenue: Finance still records the payment on each seat.
- The first two store when and who.

### Access

Finance can edit deals on the HRDC board only. Individual deals stay read-only for them.

### Participants

- An HRDC deal can hold seats for several people, not only the contact.
- Each seat shows Confirmed, Attended or Claim. Attendance is marked by hand for now.
- "Class finished" is shown for `completed`, because that status comes from the class sync and does not prove attendance. **(call)**
- Each participant shows their IC number from the person page (`person.ic_number`, branch `feat/roster-remark-ic`, migration 041), or "IC missing". It is typed on the person page only. It never goes into an email, a WhatsApp message or the audit log.

### Grant email

- Wording is fixed. Staff change the fields: name, programme, course code, submit-by date, participants, and whether the Claude Pro paragraph is included. They see a preview before sending.
- Attachments: the brochure (saved once per course) and the Bukku quotation PDF (uploaded to the deal). Both are required. PDF only, 10 MB each.
- Replies go to hi@thelead.io. **(call)**
- **Submit-by date**: send date + 2 days. If that is not a working day (weekend or a day in the CRM holiday list), add 2 more, until it is. 22 Dec 2026 gives 24 Dec. 23 Dec gives 29 Dec.
- Warn, but do not block, when the date is less than 3 days before the class starts.
- Sending saves the submit-by date as the deal's deadline and opens the existing "HRDC deadline" task for the owner, due that day. A Grant ID or Grant approved completes it. This replaces a separate overdue job. **(call)**
- Nothing is sent to a customer automatically.

### WhatsApp

A short approved template, `hrdc_grant_reminder`, with `name`, `programme` and `submit_by`. It says the documents are in the email. No attachments.

## Email wording

Subject: `HRDC | <programme> (<13 January 2027>)`. The course code is bold on yellow and the submit-by date is bold.

> Hi `<name>`,
>
> Please find attached the programme brochure and quotation for your HRD Corp grant application.
> Kindly ensure that you select the correct course code - `<code> <programme>`.
>
> Please submit your applications by `<22 Dec 2026>` to allow sufficient time for HRDC approval at least three (3) days before the training date. The approval timeline is subject to HRDC's review process.
>
> Participants: `<names>` (this block only when filled in)
>
> Once submitted, kindly provide the following details of attendees for our records and coordination:
>
> - Grant ID
> - Full Name
> - IC Number
> - Contact Number
> - Email Address
>
> To get the most out of the hands-on sessions, you'll need Claude Desktop installed and an active Claude Pro subscription.
> Please note the free plan won't be sufficient for the exercises, so do get this sorted before the workshop. (both lines optional)
>
> Should you require any assistance, feel free to contact us.
>
> Thank you.
>
> Best regards,
> LEAD

## Approaches considered

- **Rename labels only**: no stage migration, but stored names would differ from the screen and Claim would count as won before money arrives.
- **Real HRDC stages on the corporate pipeline (picked)**: needs a migration, with no corporate deals to move.
- **A third pipeline**: keeps Corporate for invoice payers, but costs more for a board with 0 deals.

## Not in this version

Bukku connection, HRD Corp portal, automatic customer reminders, attendance import, automatic revenue from "Money in".

## Needs Shawn

Migration 042 (after the 27 Nov freeze), the landing-page routing change, spec §6, §8.2, §12.5 and §12.6.
