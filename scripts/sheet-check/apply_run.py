#!/usr/bin/env python3
"""Runs the sheet-apply workflow with an encrypted plan (see scripts/sheet-apply.ts).
Usage: apply_run.py <plan.json> <dropbox issue number> [--apply]
Needs gh logged in, openssl and node. Prints counts and per-operation outcomes
without names. Keys: a fresh result key pair in /tmp/keys/apply-*.pem each run."""
import base64, json, os, subprocess, sys, time

plan, issue = sys.argv[1], sys.argv[2]
apply = "--apply" in sys.argv
here = os.path.dirname(os.path.abspath(__file__))
R = "repos/theleadio/lead_crm"
def gh(*a):
    return subprocess.run(["gh", "api", *a], capture_output=True, text=True, check=True).stdout
os.makedirs("/tmp/keys", exist_ok=True)
subprocess.run("openssl genrsa -out /tmp/keys/apply-priv.pem 3072 2>/dev/null && openssl rsa -in /tmp/keys/apply-priv.pem -pubout -out /tmp/keys/apply-pub.pem 2>/dev/null", shell=True, check=True)
pub64 = base64.b64encode(open("/tmp/keys/apply-pub.pem", "rb").read()).decode()
before = {r["id"] for r in json.loads(gh(f"{R}/actions/workflows/sheet-apply.yml/runs?per_page=5"))["workflow_runs"]}
gh(f"{R}/actions/workflows/sheet-apply.yml/dispatches", "-X", "POST", "-f", "ref=main", "-f", f"inputs[pubkey]={pub64}", "-f", f"inputs[dropbox_issue]={issue}", "-f", f"inputs[apply]={'true' if apply else 'false'}")
run = None
for _ in range(30):
    time.sleep(5)
    new = [r for r in json.loads(gh(f"{R}/actions/workflows/sheet-apply.yml/runs?per_page=5"))["workflow_runs"] if r["id"] not in before]
    if new: run = new[0]["id"]; break
if not run: sys.exit("run did not start")
key = None
for _ in range(60):
    time.sleep(5)
    for c in json.loads(gh(f"{R}/issues/{issue}/comments?per_page=100&sort=created&direction=desc")):
        if c["user"]["login"] == "github-actions[bot]" and c["body"].startswith(f"JOBKEY {run} "):
            key = c["body"].split(" ", 2)[2]; break
    if key: break
if not key: sys.exit(f"no job key for run {run}")
open("/tmp/keys/job-pub.pem", "wb").write(base64.b64decode(key))
blob = subprocess.run(["node", os.path.join(here, "encrypt.mjs"), "/tmp/keys/job-pub.pem", plan], capture_output=True, text=True, check=True).stdout
gh(f"{R}/issues/{issue}/comments", "-X", "POST", "-f", f"body=PLAN {run} {blob}")
for _ in range(80):
    time.sleep(10)
    r = json.loads(gh(f"{R}/actions/runs/{run}"))
    if r["status"] == "completed": break
job = json.loads(gh(f"{R}/actions/runs/{run}/jobs"))["jobs"][0]["id"]
log = gh(f"{R}/actions/jobs/{job}/logs")
lines = [l.split(" ", 1)[1] if " " in l else l for l in log.splitlines()]
print([l for l in lines if l.startswith(("APPLY", "DRY RUN"))][:1] or "no summary line; conclusion " + str(r.get("conclusion")))
enc = sorted((int(l.split()[1]), l.split()[2]) for l in lines if l.startswith("ENC ") and l.split()[1].isdigit())
if enc:
    open("/tmp/apply-result.b64", "w").write("".join(x[1] for x in enc))
    subprocess.run(["node", os.path.join(here, "decrypt.mjs"), "/tmp/apply-result.b64", "/tmp/apply-result.json"], check=True, env={**os.environ, "PRIV": "/tmp/keys/apply-priv.pem"})
    print("result (names stay local) in /tmp/apply-result.json")
