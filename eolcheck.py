#!/usr/bin/env python3
"""Weekly check T21: the EOL table against endoflife.date.

airlock/snapshot-v1.json says until when a version is supported. Dates move and new
versions come out without any commit here, so a weekly job looks them up again.

    python3 eolcheck.py             compare with the source (network)
    python3 eolcheck.py --write     same, and if nothing differs record today as the day
                                    the data was read, in the file and in the built-in table
    python3 eolcheck.py --selftest  the comparison itself, offline (part of make check)

Exit: 0 the table is right, 1 something has to be corrected, 2 the source did not
answer. 2 is not a pass: nothing was checked.

What this does NOT prove: that endoflife.date is right. Before correcting a date,
read the page of the vendor.
"""
import datetime as dt
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).parent
SNAPSHOT = ROOT / "airlock" / "snapshot-v1.json"
BUILTIN = ROOT / "tools_src" / "05-airlock.js"
SOURCE = "https://endoflife.date/api/{}.json"
# product in the table -> name at the source
PRODUCTS = {"debian": "debian", "ubuntu": "ubuntu", "proxmox": "proxmox-ve", "postgres": "postgresql",
            "openssl": "openssl", "nginx": "nginx", "caddy": "caddy"}
# Where "support" at the source is the end of the normal phase, and the table says "lts" after it.
# For Ubuntu the same field is the end of hardware updates, which is not a phase of the support.
PHASED = {"debian"}
# The chat calls the data old after 45 days (STALE_DAYS in 05-airlock.js): ask for a new reading before that.
REREAD_DAYS = 30


def not_tracked(prod, cycle):
    """Short-lived releases left out on purpose: Ubuntu interim releases and the nginx mainline."""
    if prod == "ubuntu":
        return not cycle.get("lts")
    if prod == "nginx":
        return int(cycle["cycle"].split(".")[1]) % 2 == 1
    return False


def iso(v):
    return v if isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", v) else None


def compare(rows, source, today):
    """Differences between the table and the source, as sentences."""
    out = []
    for prod in sorted({k.split(":")[0] for k in rows} - set(source)):
        out.append(f"{prod}: in the table but not looked up, add it to PRODUCTS")
    for prod, cycles in source.items():
        by = {str(c["cycle"]): c for c in cycles}
        mine = {k.split(":", 1)[1]: r for k, r in rows.items() if k.startswith(prod + ":")}
        for ver, row in mine.items():
            c = by.get(ver)
            if c is None:
                out.append(f"{prod} {ver}: not at the source any more")
                continue
            theirs, ours = iso(c.get("eol")), iso(row["eol"])
            if theirs != ours:
                out.append(f"{prod} {ver}: EOL here {row['eol']}, at the source {theirs or 'no date'}")
            elif prod in PHASED and (not theirs or theirs >= today):
                full = iso(c.get("support"))
                phase = "lts" if full and full < today else "supported"
                if row["status"] != phase:
                    out.append(f"{prod} {ver}: phase here {row['status']}, at the source {phase} (full support until {full})")
        for ver, c in by.items():
            live = not iso(c.get("eol")) and not c.get("eol") or (iso(c.get("eol")) or "") >= today
            if ver not in mine and live and (c.get("releaseDate") or "") <= today and not not_tracked(prod, c):
                out.append(f"{prod} {ver}: supported and missing from the table (released {c.get('releaseDate')}, EOL {iso(c.get('eol')) or 'no date'})")
    return out


def digest(bundle):
    body = {k: bundle[k] for k in ("schema", "generated_at", "tables")}
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def write_today(bundle, today):
    old, new = bundle["generated_at"], f"{today}T00:00:00Z"
    js = BUILTIN.read_text(encoding="utf-8")
    if js.count(f"generated_at: '{old}'") != 1:
        raise SystemExit(f"{BUILTIN.name}: generated_at '{old}' not found once, nothing written")
    bundle["generated_at"] = new
    bundle["sha256"] = digest(bundle)
    BUILTIN.write_text(js.replace(f"generated_at: '{old}'", f"generated_at: '{new}'"), encoding="utf-8")
    SNAPSHOT.write_text(json.dumps(bundle, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {today} in {SNAPSHOT.name} and {BUILTIN.name}: run the build and open a PR")


def selftest():
    day = "2026-12-13"
    rows = {"debian:12": {"eol": "2028-06-30", "status": "lts"}, "nginx:1.30": {"eol": "n/d", "status": "supported"}}
    src = {"debian": [{"cycle": "12", "eol": "2028-06-30", "support": "2026-07-11", "releaseDate": "2023-06-10"}],
           "nginx": [{"cycle": "1.31", "eol": False, "releaseDate": "2026-05-13"}, {"cycle": "1.30", "eol": False, "releaseDate": "2026-04-14"}]}

    def got(r=None, **cycles):
        s = {p: [dict(c) for c in v] for p, v in src.items()}
        for p, extra in cycles.items():
            s[p] = extra
        return compare({**rows, **(r or {})}, s, day)

    deb = src["debian"][0]
    cases = [
        ("the same data is no difference", got(), []),
        ("a moved date", got(debian=[{**deb, "eol": "2028-09-30"}]), ["debian 12: EOL here 2028-06-30, at the source 2028-09-30"]),
        ("a date announced where there was none", got(nginx=[{"cycle": "1.30", "eol": "2027-04-13", "releaseDate": "2026-04-14"}]), ["nginx 1.30: EOL here n/d, at the source 2027-04-13"]),
        ("a date here that the source does not have", got({"nginx:1.30": {"eol": "2028-08-31", "status": "supported"}}), ["nginx 1.30: EOL here 2028-08-31, at the source no date"]),
        ("a new version", got(debian=[deb, {"cycle": "14", "eol": "2032-06-30", "releaseDate": "2026-12-01"}]), ["debian 14: supported and missing"]),
        ("a version not released yet, or already ended, is not missing", got(debian=[deb, {"cycle": "14", "eol": False, "releaseDate": "2027-08-01"}, {"cycle": "9", "eol": "2022-07-01", "releaseDate": "2017-06-17"}]), []),
        ("a phase that changed", got({"debian:12": {"eol": "2028-06-30", "status": "supported"}}), ["debian 12: phase here supported, at the source lts"]),
        ("a version gone from the source", got(debian=[]), ["debian 12: not at the source any more"]),
        ("a product nobody looks up", got({"redis:7": {"eol": "n/d", "status": "supported"}}), ["redis: in the table but not looked up"]),
    ]
    bad = [n for n, g, want in cases if len(g) != len(want) or not all(a.startswith(b) for a, b in zip(g, want))]
    bundle = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    if digest(bundle) != bundle["sha256"]:
        bad.append("the digest of airlock/snapshot-v1.json is computed as the browser does")
    known = {k.split(":")[0] for k in bundle["tables"]["lts_versions"]}
    if known != set(PRODUCTS):
        bad.append(f"PRODUCTS covers the table: {sorted(known ^ set(PRODUCTS))}")
    for b in bad:
        print(f"  FAIL {b}")
    total = len(cases) + 2
    print(f"{'FAIL' if bad else 'PASS'}  T21 EOL comparison: {total - len(bad)}/{total}")
    return 1 if bad else 0


def main():
    if "--selftest" in sys.argv:
        return selftest()
    bundle = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    source = {}
    for prod, name in PRODUCTS.items():
        try:
            req = urllib.request.Request(SOURCE.format(name), headers={"User-Agent": "eolcheck"})
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.loads(r.read(500_000))
            if not isinstance(data, list) or not data:
                raise ValueError("no cycles in the reply")
            source[prod] = data
        except Exception as e:  # noqa: BLE001  any failure means: not checked
            print(f"UNDECIDED  {name}: {type(e).__name__} {e}. Nothing was checked.")
            return 2
    diff = compare(bundle["tables"]["lts_versions"], source, today)
    for d in diff:
        print(f"  {d}")
    age = (dt.date.fromisoformat(today) - dt.date.fromisoformat(bundle["generated_at"][:10])).days
    n = len(bundle["tables"]["lts_versions"])
    if diff:
        print(f"FAIL  T21 EOL table: {len(diff)} differences from endoflife.date ({n} versions, read {age} days ago)")
        return 1
    if "--write" in sys.argv:
        write_today(bundle, today)
        return 0
    if age > REREAD_DAYS:
        print(f"FAIL  T21 EOL table: the {n} versions are right, but the recorded reading is {age} days old and the chat will call it old. Run: python3 eolcheck.py --write")
        return 1
    print(f"PASS  T21 EOL table: {n} versions match endoflife.date (read {age} days ago)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
