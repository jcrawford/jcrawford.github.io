#!/usr/bin/env python3
"""Synchronize explicitly registered Tilt batches, never guess feed mappings.

Google Sheet identifiers are injected from GitHub Actions secrets. Validated
feeds are written individually; the workflow commits successful changes once,
deploys once, and reports independent batch failures after deployment.
"""
import argparse
import datetime as dt
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "scripts/tilt-sync-config.json"
spec = importlib.util.spec_from_file_location(
    "tilt_merge_core", Path(__file__).with_name("sync-bee-sting-gravity.py"))
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)

SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
COLORS = {"RED", "GREEN", "BLACK", "PURPLE", "ORANGE", "BLUE", "YELLOW", "PINK"}
ID = re.compile(r"[A-Za-z0-9_-]{20,100}")


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def pair(value, minimum, maximum):
    return (isinstance(value, list) and len(value) == 2 and
            all(number(n) for n in value) and minimum <= value[0] <= value[1] <= maximum)


def load_config(path):
    cfg = json.loads(path.read_text(encoding="utf-8"))
    if cfg.get("version") != 1 or not isinstance(cfg.get("sources"), dict) or not isinstance(cfg.get("batches"), list):
        raise ValueError("Unsupported Tilt configuration")
    slugs, keys = set(), set()
    for batch in cfg["batches"]:
        slug = batch.get("slug")
        if not isinstance(slug, str) or not SLUG.fullmatch(slug) or slug in slugs:
            raise ValueError("Invalid or duplicate batch slug")
        slugs.add(slug)
        # Duplicate targets or simultaneous sessions on the same color/source
        # are ambiguous; refuse the whole configuration before writing anything.
        if batch.get("active") is True:
            key = (batch.get("source"), str(batch.get("color", "")).upper())
            if key in keys:
                raise ValueError("Multiple active batches use the same source and Tilt color")
            keys.add(key)
    return cfg


def validate_batch(batch, sources):
    slug = batch["slug"]
    if type(batch.get("active")) is not bool or type(batch.get("allow_bootstrap")) is not bool:
        raise ValueError("active and allow_bootstrap must be booleans")
    if not isinstance(batch.get("beer"), str) or not batch["beer"].strip():
        raise ValueError("Missing Tilt beer name")
    if batch.get("color") not in COLORS:
        raise ValueError("Unsupported Tilt color")
    source = batch.get("source")
    if not isinstance(source, str) or not SLUG.fullmatch(source) or source not in sources:
        raise ValueError("Unknown sheet source")
    settings = sources[source]
    if type(settings.get("gid")) is not int or settings["gid"] < 0:
        raise ValueError("Invalid sheet tab gid")
    zone = ZoneInfo(settings["timezone"])
    start = core.existing_timestamp(batch["starts_at"])
    date = dt.date.fromisoformat(batch["recipe_start_date"])
    # Recipe start date describes the local brew day; allow a UTC date rollover.
    if abs((start.date() - date).days) > 1:
        raise ValueError("Batch start timestamp and recipe start date disagree")
    og = batch.get("og")
    if not number(og) or not 0.98 <= og <= 1.25:
        raise ValueError("Invalid original gravity")
    if not pair(batch.get("fg_target"), 0.95, og) or not pair(batch.get("ferm_band"), 32, 110):
        raise ValueError("Invalid final gravity or temperature target")
    return zone, start


def feed_path(root, slug):
    return root / "static/images/content/brewing" / slug / "gravity.json"


def recipe_path(root, slug):
    return root / "content/brewing" / (slug + ".md")


def contained(path, root):
    if not path.resolve().is_relative_to(root.resolve()) or path.resolve() != path.absolute():
        raise ValueError("Feed or recipe path contains an unsafe symlink")


def recipe_status(path, batch):
    """Read the established recipe frontmatter; fail closed on unknown format."""
    pieces = path.read_text(encoding="utf-8").split("---", 2)
    if len(pieces) != 3 or pieces[0].strip():
        raise ValueError("Recipe frontmatter missing")
    metadata = pieces[1]
    body = re.search(r"^brewData:[ \t]*\n((?:[ \t]+[^\n]*\n|\n)*)", metadata, re.M)
    if not body:
        raise ValueError("Recipe brewData missing")
    def field(block, key, indent):
        pattern = r"^" + indent + re.escape(key) + r":[ \t]*([^\n]*?)[ \t]*$"
        found = re.findall(pattern, block, re.M)
        if len(found) > 1:
            raise ValueError("Duplicate recipe field: " + key)
        if not found:
            return None
        value = found[0].strip()
        return value[1:-1] if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"" else value
    if field(metadata, "slug", "") != batch["slug"]:
        raise ValueError("Recipe slug changed")
    data = body.group(1)
    if field(data, "startDate", "  ") != batch["recipe_start_date"]:
        raise ValueError("Recipe batch start changed")
    if float(field(data, "originalGravity", "  ") or "nan") != batch["og"]:
        raise ValueError("Recipe original gravity changed")
    bottled = field(data, "bottlingDate", "  ")
    if bottled is None:
        raise ValueError("Recipe bottling status missing")
    for key in ("bottlingDate", "keggingDate", "packagingDate", "packagedDate"):
        value = field(data, key, "  ")
        if value is not None and value.lower() not in ("", "null", "~"):
            return "archived"
    return "active"


def source_id(key):
    # The original Bee Sting secret remains usable for the blue source.
    # Additional source identifiers can be placed in one optional JSON secret.
    if key == "blue" and os.environ.get("BEE_STING_SHEET_ID"):
        identifier = os.environ["BEE_STING_SHEET_ID"].strip()
    else:
        try:
            ids = json.loads(os.environ.get("TILT_SHEET_IDS_JSON") or "{}")
            identifier = ids.get(key, "")
        except (ValueError, AttributeError):
            raise ValueError("TILT_SHEET_IDS_JSON must be a JSON object") from None
    if not isinstance(identifier, str) or not ID.fullmatch(identifier):
        raise ValueError("Missing or invalid spreadsheet ID secret for source " + key)
    return identifier


def download_source(key, settings, destination):
    identifier = source_id(key)
    url = f"https://docs.google.com/spreadsheets/d/{identifier}/export?format=csv&gid={settings['gid']}"
    # Do not print the URL, raw curl output, or secret values. In particular,
    # GitHub's masking of the entire JSON secret does not mask each value.
    try:
        response = subprocess.run(
            ["curl", "--fail", "--silent", "--show-error", "--location", "--retry", "3",
             "--max-time", "90", "--output", str(destination), url],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=420)
    except subprocess.TimeoutExpired:
        raise ValueError(f"Sheet export timed out for source {key}") from None
    if response.returncode:
        raise ValueError(f"Sheet export failed for source {key} (curl code {response.returncode})")


def sync_batch(root, batch, sources, fetch, now, dry_run=False):
    slug = batch["slug"]
    target = feed_path(root, slug)
    recipe = recipe_path(root, slug)
    contained(target, root)
    contained(recipe, root)
    if batch.get("active") is False:
        return {"status": "archived", "added": 0}
    zone, start = validate_batch(batch, sources)
    if recipe_status(recipe, batch) == "archived":
        return {"status": "archived", "added": 0}

    if target.exists():
        archive = json.loads(target.read_text(encoding="utf-8"))
        if archive.get("fg_target") != batch["fg_target"] or archive.get("ferm_band") != batch["ferm_band"]:
            raise ValueError("Existing feed target metadata differs from registration")
        if any(core.existing_timestamp(p["t"]) < start for p in archive.get("points", [])):
            raise ValueError("Existing feed contains readings predating registered batch")
    else:
        if not batch["allow_bootstrap"]:
            raise ValueError("Existing feed missing; initialization not authorized")
        archive = {"og": batch["og"], "fg_target": batch["fg_target"],
                   "ferm_band": batch["ferm_band"], "points": []}

    csv_file = fetch(batch["source"])
    candidates, rejected = core.parse_sheet(
        csv_file, color=batch["color"], beer=batch["beer"], og=batch["og"],
        zone=zone, start=start, strict=False)
    updated, added, overlap = core.merge(
        archive, candidates, now, og=batch["og"], allow_bootstrap=batch["allow_bootstrap"])
    if added and not dry_run:
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_suffix(".json.tmp")
        try:
            temp.write_text(json.dumps(updated, indent=2, allow_nan=False) + "\n", encoding="utf-8")
            os.replace(temp, target)
        finally:
            temp.unlink(missing_ok=True)
    return {"status": "synced", "added": added, "overlap": overlap, "rejected": rejected,
            "total": len(updated["points"]), "latest": updated["points"][-1]["t"]}


def run(root, config, fetch, now, dry_run=False):
    report = {"batches": [], "changed": [], "feeds": [], "errors": []}
    for batch in config["batches"]:
        slug = batch["slug"]
        path = feed_path(root, slug)
        relative = path.relative_to(root).as_posix()
        try:
            result = sync_batch(root, batch, config["sources"], fetch, now, dry_run)
            report["batches"].append({"slug": slug, **result})
            if result["added"] and not dry_run:
                report["changed"].append(relative)
            print(slug + ": " + json.dumps(result))
        except (ValueError, KeyError, TypeError, OSError, OverflowError, subprocess.SubprocessError) as exc:
            error = {"slug": slug, "reason": str(exc)}
            report["errors"].append(error)
            print(slug + ": FAILED: " + str(exc))
        if path.is_file() and path.resolve() == path.absolute():
            report["feeds"].append(relative)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=CONFIG)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--local-csv", action="append", default=[], metavar="SOURCE=PATH",
                        help="Explicit fixture overrides for local verification only")
    args = parser.parse_args()
    if args.local_csv and not args.dry_run:
        parser.error("--local-csv requires --dry-run")
    overrides = dict(value.split("=", 1) for value in args.local_csv)
    config = load_config(args.config)
    cache = {}
    with tempfile.TemporaryDirectory() as directory:
        def fetch(key):
            if key not in cache:
                try:
                    if key in overrides:
                        path = Path(overrides[key])
                    else:
                        path = Path(directory) / (key + ".csv")
                        download_source(key, config["sources"][key], path)
                    cache[key] = path
                except (ValueError, OSError, subprocess.SubprocessError) as exc:
                    cache[key] = ValueError(str(exc))
            result = cache[key]
            if isinstance(result, Exception):
                raise result
            return result
        report = run(args.root.resolve(), config, fetch, dt.datetime.now(core.UTC), args.dry_run)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    # Scheduled runner commits good batches and deploys before failing the job
    # on reported batch-specific errors. A local dry run fails immediately.
    return 1 if args.dry_run and report["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
