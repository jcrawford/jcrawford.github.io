#!/usr/bin/env python3
"""Merge the Bee Sting Tilt Data CSV into its existing public graph feed.

The sheet timezone was verified as America/Los_Angeles. CSV timestamps are
local wall times; the numeric Timepoint column is deliberately not used.
No credentials or source URL are stored in the repository.
"""
import argparse
import csv
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import sys
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
FEED = ROOT / "static/images/content/brewing/the-bee-sting/gravity.json"
RECIPE = ROOT / "content/brewing/the-bee-sting.md"
UTC = dt.timezone.utc
SOURCE_ZONE = ZoneInfo("America/Los_Angeles")
OG = 1.103
REQUIRED_HEADERS = {"Timestamp", "SG", "Temp", "Color", "Beer"}


def utc_stamp(raw, zone=SOURCE_ZONE):
    """Reject ambiguous/nonexistent DST wall times instead of guessing."""
    local = dt.datetime.strptime(raw.strip(), "%m/%d/%Y %H:%M:%S")
    candidates = set()
    for fold in (0, 1):
        candidate = local.replace(tzinfo=zone, fold=fold).astimezone(UTC)
        if candidate.astimezone(zone).replace(tzinfo=None) == local:
            candidates.add(candidate)
    if len(candidates) != 1:
        raise ValueError("Ambiguous or nonexistent sheet timestamp; review timezone")
    return candidates.pop()


def existing_timestamp(raw):
    stamp = dt.datetime.fromisoformat(raw)
    if stamp.utcoffset() is None or stamp.microsecond:
        raise ValueError("Existing feed contains non-absolute or subsecond timestamp")
    return stamp.astimezone(UTC)


def verify_recipe(path):
    frontmatter = path.read_text(encoding="utf-8").split("---", 2)
    if len(frontmatter) != 3 or frontmatter[0].strip():
        raise ValueError("Recipe frontmatter missing; refusing to change feed")
    block = frontmatter[1]
    if not re.search(r"^slug:\s*the-bee-sting\s*$", block, re.M):
        raise ValueError("Recipe mapping changed")
    if not re.search(r"^  originalGravity:\s*1\.103\s*$", block, re.M):
        raise ValueError("Recipe original gravity changed")
    if not re.search(r"^  startDate:\s*['\"]?2026-11-28['\"]?\s*$", block, re.M):
        raise ValueError("Recipe batch start changed")
    if not re.search(r"^  bottlingDate:\s*null\s*$", block, re.M):
        raise ValueError("Batch bottled or recipe status changed; preserve archive")


def parse_sheet(path, *, color="BLUE", beer="The Bee Sting", og=OG,
                zone=SOURCE_ZONE, start=dt.datetime(2026, 11, 28, tzinfo=UTC),
                strict=True):
    expected = (color.strip().upper(), beer.strip().casefold())
    candidate = {}
    rejected = 0
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not REQUIRED_HEADERS.issubset(reader.fieldnames or []):
            raise ValueError("Data CSV headers missing; check export and sharing")
        for row in reader:
            stamp_text = (row.get("Timestamp") or "").strip()
            if not stamp_text:
                rejected += 1
                continue
            mapping = ((row.get("Color") or "").strip().upper(),
                       (row.get("Beer") or "").strip().casefold())
            if not strict:
                # Other colors can share the same sheet. Earlier sessions of the
                # same Tilt, including a reused beer name, are outside this batch.
                if mapping[0] != expected[0]:
                    continue
                stamp = utc_stamp(stamp_text, zone)
                if stamp < start:
                    continue
            if mapping != expected:
                raise ValueError("Tilt sheet contains a different or missing batch mapping")
            try:
                sg = float(row.get("SG") or "")
                temp = float(row.get("Temp") or "")
            except ValueError:
                rejected += 1
                continue
            if not math.isfinite(sg) or not math.isfinite(temp):
                rejected += 1
                continue
            # Gross sensor errors, including the isolated 1.314 reading.
            if not 0.95 <= sg <= min(1.25, og + 0.015) or not 32 <= temp <= 110:
                rejected += 1
                continue
            # Invalid timestamp format is a schema/clock error, not data to guess.
            stamp = utc_stamp(stamp_text, zone)
            if stamp < start:
                raise ValueError("Sheet reading predates this batch")
            if stamp in candidate and candidate[stamp] != (sg, temp):
                raise ValueError("Conflicting readings at the same sheet timestamp")
            candidate[stamp] = (sg, temp)
    if not candidate:
        raise ValueError("No credible readings found")
    isolated = set()
    ordered = sorted(candidate)
    for before, mid, after in zip(ordered, ordered[1:], ordered[2:]):
        a, b, c = (candidate[t][0] for t in (before, mid, after))
        if (after - before <= dt.timedelta(hours=4) and abs(a-c) <= 0.006
                and abs(b-a) >= 0.020 and abs(b-c) >= 0.020):
            isolated.add(mid)
    for stamp in isolated:
        del candidate[stamp]
    rejected += len(isolated)
    return candidate, rejected


def merge(feed, candidate, now, *, og=OG, allow_bootstrap=False):
    if feed.get("og") != og or not isinstance(feed.get("points"), list):
        raise ValueError("Target feed metadata changed or points missing")
    if not feed.get("fg_target") or not feed.get("ferm_band"):
        raise ValueError("Target feed metadata missing")
    old = {}
    for point in feed["points"]:
        stamp = existing_timestamp(point["t"])
        if stamp in old:
            raise ValueError("Duplicate timestamps in existing feed; review manually")
        if not all(isinstance(point[k], (float, int)) and math.isfinite(point[k])
                   for k in ("sg", "temp")):
            raise ValueError("Invalid historical point")
        old[stamp] = point
    if not old and not allow_bootstrap:
        raise ValueError("Empty archive; cannot verify timezone")
    if not old and len(candidate) < 2:
        raise ValueError("New batch needs at least two credible readings before initialization")
    overlap = old.keys() & candidate.keys()
    for t in overlap:
        if (old[t]["sg"], old[t]["temp"]) != candidate[t]:
            raise ValueError(f"Conflicting sheet and archived values at {t.isoformat()}")
    start, end = min(candidate), max(candidate)
    comparable = sum(start <= t <= end for t in old)
    # Require broad historical agreement, not a coincidental timestamp match.
    if old and (len(overlap) < min(10, len(old)) or len(overlap) < 0.90 * comparable):
        raise ValueError("Insufficient historical agreement; check sheet timezone/identity")
    if end > now + dt.timedelta(minutes=15):
        raise ValueError("Sheet latest timestamp is in the future; review clock")
    # An unconfirmed abrupt change at the new end may be a sensor transient.
    ordered = sorted(candidate)
    if len(ordered) >= 2 and end not in old:
        prior = ordered[-2]
        if end - prior <= dt.timedelta(hours=2) and abs(candidate[end][0] - candidate[prior][0]) >= 0.020:
            raise ValueError("Unconfirmed abrupt latest gravity change; retry after next reading")
    new = candidate.keys() - old.keys()
    if not new:
        return feed, 0, len(overlap)
    for t in new:
        sg, temp = candidate[t]
        old[t] = {"t": t.isoformat(), "sg": sg, "temp": temp}
    updated = dict(feed)
    updated["points"] = [old[t] for t in sorted(old)]
    updated["updated_at"] = max(old).isoformat()
    return updated, len(new), len(overlap)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", required=True, type=Path)
    parser.add_argument("--feed", type=Path, default=FEED)
    parser.add_argument("--recipe", type=Path, default=RECIPE)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    verify_recipe(args.recipe)
    original = json.loads(args.feed.read_text(encoding="utf-8"))
    candidates, rejected = parse_sheet(args.csv)
    result, added, overlap = merge(original, candidates, dt.datetime.now(UTC))
    latest = result["points"][-1]
    print(f"Validated {overlap} overlapping readings; excluded {rejected} invalid/outlier rows; "
          f"{added} new, {len(result['points'])} total. Latest: {latest['t']}, "
          f"SG {latest['sg']}, {latest['temp']} F.")
    if added and not args.dry_run:
        temp = args.feed.with_suffix(".json.tmp")
        try:
            temp.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
            os.replace(temp, args.feed)
        finally:
            temp.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, TypeError, csv.Error) as exc:
        print(f"Bee Sting synchronization refused: {exc}", file=sys.stderr)
        sys.exit(1)
