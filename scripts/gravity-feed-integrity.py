#!/usr/bin/env python3
"""Integrity check: does the Bee Sting gravity feed contain every Tilt sheet row?

Compares static/images/content/brewing/the-bee-sting/gravity.json against the
live Tilt Data worksheet (the sheet the Tilt app writes to) and reports any
reading present in the sheet but missing from the graph feed.

The sheet's timestamps are timezone-naive; the offset is detected by matching
rows against the feed, so this keeps working if the sheet's timezone changes.

Usage: python3 scripts/gravity-feed-integrity.py [--fix]
  --fix  re-run the exporter before checking
Exit code 0 = feed complete, 1 = rows missing from the feed.
"""
import argparse
import datetime
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED = os.path.join(REPO, "static/images/content/brewing/the-bee-sting/gravity.json")
BREWSY = os.path.expanduser("~/.hermes/profiles/brewsy")
CONFIG = os.path.join(BREWSY, "tilt-monitor/config.json")
EXPORTER = os.path.join(BREWSY, "scripts/tilt_blog_update.py")


def sheet_rows():
    import gspread
    from google.oauth2.service_account import Credentials

    cfg = json.load(open(CONFIG))
    creds = Credentials.from_service_account_file(
        os.path.expanduser(cfg["service_account_json"]),
        scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
    )
    sh = gspread.authorize(creds).open_by_key(cfg["spreadsheets"]["Blue"])
    rows = sh.worksheet("Data").get_all_values()[1:]
    out = []
    for row in rows:
        if not row or not row[0].strip():
            continue
        stamp = datetime.datetime.strptime(row[0].strip(), "%m/%d/%Y %H:%M:%S")
        out.append((stamp, float(row[2]), float(row[3]), row[5] if len(row) > 5 else ""))
    return out


def detect_offset(raw, feed_stamps):
    """Pick the UTC offset that lines the sheet up with the feed."""
    best = None
    for hours in range(-10, 1):
        tz = datetime.timezone(datetime.timedelta(hours=hours))
        stamps = {
            d.replace(tzinfo=tz).astimezone(datetime.timezone.utc).replace(microsecond=0)
            for d, *_ in raw
        }
        hits = sum(1 for t in feed_stamps if t.replace(microsecond=0) in stamps)
        if best is None or hits > best[1]:
            best = (hours, hits)
    return best[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fix", action="store_true", help="run the exporter first")
    parser.add_argument("--beer", default="The Bee Sting")
    args = parser.parse_args()

    if args.fix:
        subprocess.run([sys.executable, EXPORTER], check=False)

    feed = json.load(open(FEED))
    feed_points = feed["points"]
    feed_stamps = [datetime.datetime.fromisoformat(p["t"]) for p in feed_points]

    raw = [r for r in sheet_rows() if not args.beer or r[3].strip().lower() == args.beer.lower()]
    offset = detect_offset(raw, feed_stamps)
    tz = datetime.timezone(datetime.timedelta(hours=offset))

    feed_set = {t.replace(microsecond=0) for t in feed_stamps}
    missing = []
    for stamp, sg, temp, _beer in raw:
        utc = stamp.replace(tzinfo=tz).astimezone(datetime.timezone.utc).replace(microsecond=0)
        if utc not in feed_set:
            missing.append((utc, sg, temp))

    sheet_set = {
        s.replace(tzinfo=tz).astimezone(datetime.timezone.utc).replace(microsecond=0)
        for s, *_ in raw
    }
    extra = [t for t in feed_stamps if t.replace(microsecond=0) not in sheet_set]

    print(f"sheet rows ({args.beer}): {len(raw)}  |  feed points: {len(feed_points)}")
    print(f"sheet timezone detected as UTC{offset:+d}")
    print(f"feed points not from the sheet (pitch-era salvage): {len(extra)}")
    for e in extra:
        print(f"   {e.isoformat()}")
    print(f"sheet rows missing from the feed: {len(missing)}")
    for m in missing:
        print(f"   {m[0].isoformat()}  SG {m[1]}  {m[2]}F")

    if feed_points:
        print(f"feed span: {feed_points[0]['t']} -> {feed_points[-1]['t']}")
    if missing:
        print("RESULT: INCOMPLETE — run the exporter (--fix) or check the sheet")
        return 1
    print("RESULT: COMPLETE — every Tilt sheet row for this batch is in the graph")
    return 0


if __name__ == "__main__":
    sys.exit(main())
