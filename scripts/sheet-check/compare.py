#!/usr/bin/env python3
"""Compares the parsed sign-up sheet with the CRM dump. Writes nothing to the CRM.

Usage: compare.py <sheet.json> <crm.json> <detail.txt> [exceptions.json]
Prints TOTALS ONLY. The detail file holds names (private: /mnt/project-files,
never committed). Matching: email first, then phone (last 9 digits), the name
only confirms; a contact shared by several rows is "doubtful", nothing is
written for it. exceptions.json (private) lists people Shawn decided about:
  {"keep_pending": ["name"], "crm_only_ok": ["name"], "skip": ["name"]}
Class ids of the 11 sheet tabs are below; a class with open sign-ups that has no
tab, and a tab with no class, are reported.
"""
import collections
import json
import re
import sys
from collections import defaultdict

CLASS_ID = {
    "C29": "0721a0c8-9f42-5b92-8f59-7c6aee97f220",
    "CN9": "1e18516d-c696-4242-85e7-8faf48410f50",
    "EN13": "94ed6a66-e647-5789-80bf-10b8409ba114",
    "JB": "1f65764f-47c7-4a96-9a78-e2f9e5ef11f0",
    "AIJB": "726c71be-b1f0-4666-bbb0-193c1a8ef611",
    "AIA20": "2ebc0d8b-8859-41a6-8237-3ba92eda9ec8",
    "AIA25": "f8278014-ab04-4171-b140-48b5fb9aaa6e",
    "PRO": "b1b3a554-cf39-5528-aaa7-78ad2a1edca3",
    "FS17": "d2336b9e-a51f-406f-ad8f-c944dc417944",
    "ENG22": "6cf85236-bcaa-4746-b2b8-5a47d4a520d3",
    "N8N": "b9cd19b9-bb5c-4883-a2c9-5cd259b85e78",
}
SOLD = {"confirmed", "onboarded", "attended", "completed"}
PEND = {"payment_pending", "reserved"}


def n9(s):
    d = re.sub(r"\D", "", re.sub(r"\.0$", "", (s or "").strip()))
    return d[-9:] if len(d) >= 8 else ""


def toks(s):
    return {t for t in re.split(r"[^a-z0-9\u4e00-\u9fff]+", (s or "").lower()) if len(t) > 1}


def money(s):
    m = re.search(r"\d+(\.\d+)?", (s or "").replace(",", ""))
    return float(m.group()) if m else None


LABELS = {
    "C29": "Mastery 29 Dec", "CN9": "Mastery CN 9 Jan", "EN13": "Mastery 13 Jan",
    "JB": "Full-Stack 16-17 Jan JB", "AIJB": "AI Agents workshop 16 Jan JB",
    "AIA20": "AI Agents 20-21 Jan", "AIA25": "AI Agents 25-26 Jan",
    "PRO": "Pro AI Eng 27-28 Jan", "FS17": "Full-Stack 17-18 Feb",
    "ENG22": "AI Eng CN 22-23 Feb", "N8N": "Agentic Automation 25-26 Feb",
}


def note_text(k, s, day):
    """The standard staff note: status, company, comment, remarks (empty parts left out)."""
    parts = []
    if s["st"]:
        parts.append(s["st"].strip() + ".")
    if s["co"]:
        parts.append("Company: " + s["co"].strip().title() + ".")
    if s["cm"]:
        parts.append("Comment: " + s["cm"].strip() + ".")
    if s["r"]:
        parts.append("Remarks: " + s["r"].strip())
    if not parts:
        return None, None
    body = " ".join(parts).replace("..", ".")
    return f"Sign-up sheet, {day}, {LABELS[k]}: {body}", f"{LABELS[k]}: {body}"


def sheet_phone(p):
    d = re.sub(r"\D", "", re.sub(r"\.0$", "", (p or "").strip()))
    if not d:
        return ""
    if d.startswith("0"):
        d = "60" + d[1:]
    return "+" + d


def expected_label(r):
    rem = r["r"]
    if re.search(r"grant approved", rem, re.I):
        return "hrdc_approved"
    if re.search(r"(SP:|stripe)", rem, re.I):
        return "card"
    if r["pd"] or re.search(r"banked|^paid", rem, re.I):
        return "paid"
    return None


def remark_text(s):
    """Short staff remark for the Roster: the sheet's comment and remarks, no labels."""
    parts = [x.strip().rstrip(".") for x in (s["cm"], s["r"]) if x and x.strip()]
    return ". ".join(parts) if parts else None


def main():
    # --fill-remarks (once, on request): also fill an EMPTY enrolment remark from
    # the sheet's comment/remarks. Never overwrites a remark staff typed.
    fill_remarks = "--fill-remarks" in sys.argv
    sys.argv = [a for a in sys.argv if a != "--fill-remarks"]
    sheet = json.load(open(sys.argv[1]))
    crm = json.load(open(sys.argv[2]))
    detail = open(sys.argv[3], "w")
    exc = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}
    plan_path = sys.argv[5] if len(sys.argv) > 5 else None
    ops = []
    import datetime
    day = datetime.date.today().strftime("%-d %b")
    ex = {k: {x.lower() for x in v} for k, v in exc.items()}
    by_class = defaultdict(list)
    for r in crm["rows"]:
        by_class[r["class_id"]].append(r)
    known = set(CLASS_ID.values())
    stray = {c: len(v) for c, v in by_class.items() if c not in known}
    totals = {}
    flagged = 0
    for k, srows in sheet["tabs"].items():
        C = by_class.get(CLASS_ID[k], [])
        used = set()
        res = []
        order = sorted(range(len(srows)), key=lambda i: sum(1 for c in C if c["email"] and c["email"] == srows[i]["e"]))
        for i in order:
            s = srows[i]
            sp9 = n9(s["p"])
            cand = [c for c in C if c["email"] and c["email"] == s["e"]] if s["e"] else []
            if not cand and sp9:
                cand = [c for c in C if sp9 in {n9(c["phone_e164"]), n9(c["phone"]), n9(c["whatsapp_e164"])}]
            if not cand and not s["e"] and not sp9:
                # no contact in the sheet: the name alone may match one CRM person (all name words present)
                cand = [c for c in C if toks(s["n"]) and toks(s["n"]) <= toks(c["full_name"])]
            free = [c for c in cand if c["id"] not in used]
            if len(free) > 1:
                f = [c for c in free if sp9 in {n9(c["phone_e164"]), n9(c["phone"]), n9(c["whatsapp_e164"])}]
                free = f or free
            if len(free) > 1:
                f = [c for c in free if toks(s["n"]) & toks(c["full_name"])]
                free = f or free
            pick = free[0] if len(free) == 1 else None
            res.append((i, s, pick, cand))
            if pick:
                used.add(pick["id"])
        nsold = sum(1 for c in C if c["status"] in SOLD)
        npend = sum(1 for c in C if c["status"] in PEND)
        g = sum(1 for s in srows if s["c"] == "G")
        o = sum(1 for s in srows if s["c"] == "O")
        todo = {"add_confirmed": 0, "add_pending": 0, "confirm": 0, "label": 0, "price": 0, "doubtful": 0, "crm_only": 0, "held": 0}
        for i, s, c, cand in sorted(res):
            nm = s["n"].lower()
            counted = s["c"] in ("G", "O")
            if c is None:
                if counted and nm not in ex.get("skip", set()):
                    if cand:
                        todo["doubtful"] += 1
                        detail.write(f"{k}|DOUBTFUL contact shared or taken|{s['n']}\n")
                    else:
                        key = "add_confirmed" if s["c"] == "G" else "add_pending"
                        todo[key] += 1
                        ops.append({"op": "enrol", "person": {"fullName": s["n"].strip().title() if s["n"].isupper() else s["n"].strip(), "email": s["e"], "phone": sheet_phone(s["p"])}, "classId": CLASS_ID[k], "status": "payment_pending", "payerType": "self", "hrdc": s["st"].strip().upper() == "HRDC", "note": note_text(k, s, day)[0]})
                        detail.write(f"{k}|{key.upper()}|{s['n']}|amount {s['a']}|remark {s['r'][:50]}\n")
                continue
            if nm in ex.get("skip", set()):
                continue
            if s["c"] == "G" and c["status"] in PEND:
                if nm in ex.get("keep_pending", set()):
                    todo["held"] += 1
                else:
                    todo["confirm"] += 1
                    ops.append({"op": "confirm", "enrolmentId": c["id"]})
                    detail.write(f"{k}|CONFIRM (green, CRM {c['status']})|{s['n']}\n")
            elif s["c"] == "O" and c["status"] in SOLD:
                todo["doubtful"] += 1
                detail.write(f"{k}|CHECK orange in sheet but CRM {c['status']}|{s['n']}\n")
            elif s["c"] not in ("G", "O") and c["status"] in SOLD:
                todo["doubtful"] += 1
                detail.write(f"{k}|CHECK not green/orange in sheet, CRM {c['status']}|{s['n']}\n")
            if counted:
                t, tail = note_text(k, s, day)
                have = c.get("notes") or ""
                same = (
                    f", {LABELS[k]}:" in have
                    and (not s["r"].strip() or s["r"].strip() in have)
                    and (not s["cm"].strip() or s["cm"].strip() in have)
                )
                if t and not same:
                    ops.append({"op": "note", "personId": c["person_id"], "text": t})
                rt = remark_text(s)
                if fill_remarks and rt and not (c.get("remark") or "").strip():
                    ops.append({"op": "remark", "enrolmentId": c["id"], "text": rt[:500]})
                if s["st"].strip().upper() == "HRDC" and c.get("payer_type") == "self" and c.get("funding_type") is None:
                    ops.append({"op": "hrdc", "enrolmentId": c["id"]})
                amt = money(s["a"])
                pr = float(c["price"]) if c["price"] is not None else None
                if amt is not None and pr != amt:
                    todo["price"] += 1
                    detail.write(f"{k}|PRICE sheet {amt} CRM {pr}|{s['n']}\n")
                lab = expected_label(s)
                if s["c"] == "G" and lab and c["paid_n"] == 0 and c["sheet_payment"] != lab:
                    todo["label"] += 1
                    detail.write(f"{k}|LABEL want {lab} have {c['sheet_payment']}|{s['n']}\n")
        for c in C:
            if c["id"] not in used and c["full_name"].lower() not in ex.get("crm_only_ok", set()):
                todo["crm_only"] += 1
                detail.write(f"{k}|CRM ONLY ({c['status']})|{c['full_name']}\n")
        totals[k] = (g, o, nsold, npend, todo)
        flagged += sum(todo[x] for x in ("add_confirmed", "add_pending", "confirm", "price", "label", "doubtful", "crm_only"))
    if plan_path:
        json.dump(ops, open(plan_path, "w"), ensure_ascii=False)
        who = {o.get("personId") or o.get("enrolmentId") or (o.get("person") or {}).get("fullName") for o in ops}
        print(f"PLAN: {len(ops)} operations, {len(who)} people ({collections.Counter(o['op'] for o in ops)})")
    print(f"CRM dump {crm['at']}: {len(crm['rows'])} open sign-ups")
    for k, (g, o, ns, npd, t) in totals.items():
        d = {a: b for a, b in t.items() if b}
        print(f"{k}: sheet {g}/{o} CRM {ns}/{npd} {d if d else 'OK'}")
    print("NEW TABS:", sheet["new_tabs"] or "none")
    print("MISSING TABS:", sheet["missing_tabs"] or "none")
    print("CRM classes with open sign-ups and no tab:", stray or "none")
    # A confirmed seat with no price shows a blank Price on the roster. Count them
    # per class (test classes left out) so they are found before a person finds them.
    # Not reported: a seat covered by another payer (companion: the payer's seat
    # holds the payment) and a seat the sheet itself shows as RM0 (discounted).
    zero_in_sheet = {
        s["e"].lower()
        for rows_ in sheet["tabs"].values()
        for s in rows_
        if s.get("e") and str(s.get("a", "")).strip() in ("0", "0.0", "0.00")
    }
    noprice = collections.Counter(
        r["class_code"]
        for r in crm["rows"]
        if r["status"] == "confirmed"
        and not float(r.get("price") or 0)
        and not r.get("companion")
        and not any(
            (r.get("full_name") or "").strip().lower().startswith(k)
            for k in ex.get("price_known", set())
        )
        and (r.get("email") or "").lower() not in zero_in_sheet
        and "qr-check" not in (r["class_code"] or "")
        and not (r["class_code"] or "").lower().startswith("test")
    )
    print("CONFIRMED WITHOUT PRICE:", sum(noprice.values()), dict(noprice) if noprice else "none")
    print("Differences needing a look:", flagged)


main()
