#!/usr/bin/env python3
"""Reads the sign-up sheet export (xlsx) and prints TOTALS ONLY per class tab.

Usage: parse_sheet.py <sheet.xlsx> <out.json>
The out file holds names, emails and phones: keep it on the session's disk,
never commit it, delete it when the run ends. Row colour = status
(green D9EAD3 confirmed, orange FCE5CD payment pending, red F4CCCC not
joining, anything else not counted). Columns are found by header, not by
position (PAID is column F on the JB workshop tab and G elsewhere). Rows named
x1, x2 ... are company placeholders, not seats.
"""
import json
import re
import sys

import openpyxl

# Visible tab -> class key used by compare.py. A visible tab that is in neither
# TABS nor IGNORE is reported as a NEW TAB with no class.
TABS = {
    "Claude 29 Dec": "C29",
    "Claude CN 9 Jan": "CN9",
    "Claude EN 13 Jan": "EN13",
    "Full Stack (CN JB) 16-17 Jan": "JB",
    "AI Agents CN 16 Jan (JB)": "AIJB",
    "AI Agents 20-21 Jan": "AIA20",
    "AI Agents 25-26 Jan": "AIA25",
    "AI Engineering 27-28 Jan": "PRO",
    "Full Stack 17-18 Feb": "FS17",
    "AI Engineering CN 22-23 Feb": "ENG22",
    "N8N 25-26 Feb": "N8N",
}
IGNORE = {
    "Key", "Dashboard", "LEADERS Club", "Data Science 14-15 Oct",
    "AI Engineering 17-18 Oct", "Vibe Coding 23 Oct (JB)", "Claude 1 Nov",
    "N8N 11-12 Nov", "Full Stack 14-15 Nov", "Vibe Coding 23 Nov",
    "Claude CN 28 Nov", "Full Stack 2-3 Dec", "N8N 7-8 Dec",
    "Claude 视频剪辑 8 Dec", "AI Engineering 9-10 Dec",
    "Full Stack 14-15 Dec (Pen)", "AI Agents CN 14 Dec (Pen)",
    "Youth Bootcamp 18 Dec",
}
COLOURS = {"D9EAD3": "G", "FCE5CD": "O", "F4CCCC": "R"}


def colour(cell):
    f = cell.fill
    if f is None or f.fill_type != "solid":
        return "W"
    rgb = f.fgColor.rgb if f.fgColor and f.fgColor.type == "rgb" else ""
    return COLOURS.get(str(rgb)[-6:].upper(), "W")


def text(v):
    return "" if v is None else str(v).strip()


def read_tab(ws):
    header = None
    for r in range(1, 6):
        vals = [text(c.value).lower() for c in ws[r]]
        if "name" in vals:
            header, hr = vals, r
            break
    if header is None:
        return None
    def col(*names):
        for i, h in enumerate(header):
            if any(h == n or h.startswith(n) for n in names):
                return i
        return -1
    ix = dict(
        n=col("name"), co=col("company"), e=col("email"),
        p=col("wa", "phone", "whatsapp"), cm=col("comment"), st=col("status"),
        pd=col("paid"), r=col("remarks"), px=col("pax"), a=col("amount"),
    )
    # Some tabs (AI Agents 20-21 and 25-26 Jan, AI Engineering 27-28 Jan) keep
    # the amounts in a column with no "Amount" header: use the column to the
    # right of the headers that holds mostly numbers between 100 and 20000
    # (phone numbers are far larger), so an unlabelled amount column is not missed.
    if ix["a"] < 0:
        vals = list(ws.iter_rows(min_row=hr + 1, values_only=True))
        best, bestn = -1, 0
        for ci in range(len(header)):
            if header[ci]:
                continue
            n = sum(
                1
                for row in vals
                if ci < len(row)
                and isinstance(row[ci], (int, float))
                and not isinstance(row[ci], bool)
                and 100 <= row[ci] <= 20000
            )
            if n > bestn:
                best, bestn = ci, n
        if bestn >= 1:
            ix["a"] = best  # unlabelled amount column
    rows = []
    for r in range(hr + 1, ws.max_row + 1):
        cells = ws[r]
        g = lambda k: text(cells[ix[k]].value) if 0 <= ix[k] < len(cells) else ""
        name = g("n")
        if not name or re.fullmatch(r"x\d+", name, re.I):
            continue
        paid = cells[ix["pd"]].value if 0 <= ix["pd"] < len(cells) else None
        rows.append(dict(
            n=name, c=colour(cells[ix["n"]]), e=g("e").lower(), p=g("p"),
            cm=g("cm"), st=g("st"), pd=1 if paid is True else 0, r=g("r"),
            px=g("px"), a=g("a"), co=g("co"),
        ))
    return rows


def main():
    wb = openpyxl.load_workbook(sys.argv[1])
    out = {"tabs": {}, "new_tabs": [], "missing_tabs": []}
    visible = [ws for ws in wb.worksheets if ws.sheet_state == "visible"]
    for ws in visible:
        if ws.title in TABS:
            rows = read_tab(ws)
            if rows is None:
                out["missing_tabs"].append(ws.title + " (no header)")
                continue
            out["tabs"][TABS[ws.title]] = rows
        elif ws.title not in IGNORE:
            out["new_tabs"].append(ws.title)
    names = {ws.title for ws in visible}
    out["missing_tabs"] += [t for t in TABS if t not in names]
    json.dump(out, open(sys.argv[2], "w"), ensure_ascii=False)
    for k, rows in out["tabs"].items():
        c = lambda x: sum(1 for r in rows if r["c"] == x)
        print(f"{k}: green {c('G')} orange {c('O')} red {c('R')} ticks {sum(r['pd'] for r in rows)}")
    print("NEW TABS (visible, no class):", out["new_tabs"] or "none")
    print("MISSING/UNREADABLE TABS:", out["missing_tabs"] or "none")


main()
