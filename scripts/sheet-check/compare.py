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


def expected_label(r):
    rem = r["r"]
    if re.search(r"grant approved", rem, re.I):
        return "hrdc_approved"
    if re.search(r"(SP:|stripe)", rem, re.I):
        return "card"
    if r["pd"] or re.search(r"banked|^paid", rem, re.I):
        return "paid"
    return None


def main():
    sheet = json.load(open(sys.argv[1]))
    crm = json.load(open(sys.argv[2]))
    detail = open(sys.argv[3], "w")
    exc = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}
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
                        detail.write(f"{k}|{key.upper()}|{s['n']}|amount {s['a']}|remark {s['r'][:50]}\n")
                continue
            if nm in ex.get("skip", set()):
                continue
            if s["c"] == "G" and c["status"] in PEND:
                if nm in ex.get("keep_pending", set()):
                    todo["held"] += 1
                else:
                    todo["confirm"] += 1
                    detail.write(f"{k}|CONFIRM (green, CRM {c['status']})|{s['n']}\n")
            elif s["c"] == "O" and c["status"] in SOLD:
                todo["doubtful"] += 1
                detail.write(f"{k}|CHECK orange in sheet but CRM {c['status']}|{s['n']}\n")
            elif s["c"] not in ("G", "O") and c["status"] in SOLD:
                todo["doubtful"] += 1
                detail.write(f"{k}|CHECK not green/orange in sheet, CRM {c['status']}|{s['n']}\n")
            if counted:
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
    print(f"CRM dump {crm['at']}: {len(crm['rows'])} open sign-ups")
    for k, (g, o, ns, npd, t) in totals.items():
        d = {a: b for a, b in t.items() if b}
        print(f"{k}: sheet {g}/{o} CRM {ns}/{npd} {d if d else 'OK'}")
    print("NEW TABS:", sheet["new_tabs"] or "none")
    print("MISSING TABS:", sheet["missing_tabs"] or "none")
    print("CRM classes with open sign-ups and no tab:", stray or "none")
    print("Differences needing a look:", flagged)


main()
