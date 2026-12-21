"""Multi-batch integration tests with synthetic Tilt exports."""
import csv
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/sync-tilt-gravity.py"
spec = importlib.util.spec_from_file_location("tilt_sync", SCRIPT)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
UTC = dt.timezone.utc


class MultiTiltTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.start = dt.datetime(2026, 12, 20, 20, tzinfo=UTC)
        self.now = self.start + dt.timedelta(hours=6)
        self.sources = {"blue": {"timezone": "America/Los_Angeles", "gid": 0},
                        "other": {"timezone": "America/New_York", "gid": 12}}

    def batch(self, slug, beer, color, source="blue", **fields):
        batch = {"slug": slug, "beer": beer, "color": color, "source": source,
                 "recipe_start_date": "2026-12-20", "starts_at": self.start.isoformat(),
                 "og": 1.090, "fg_target": [1.000, 1.018], "ferm_band": [64, 72],
                 "active": True, "allow_bootstrap": True}
        batch.update(fields)
        recipe = sync.recipe_path(self.root, slug)
        recipe.parent.mkdir(parents=True, exist_ok=True)
        recipe.write_text(f"---\nslug: {slug}\nbrewData:\n"
                          f"  originalGravity: {batch['og']}\n"
                          f"  startDate: '{batch['recipe_start_date']}'\n"
                          "  bottlingDate: null\n---\nRecipe content\n")
        return batch

    def row(self, offset, batch, sg=1.080, temp=68, color=None, beer=None):
        zone = sync.ZoneInfo(self.sources[batch["source"]]["timezone"])
        stamp = (self.start + dt.timedelta(minutes=offset)).astimezone(zone)
        return [stamp.strftime("%m/%d/%Y %H:%M:%S"), "ignored", sg, temp,
                color or batch["color"], beer or batch["beer"], ""]

    def csv(self, key, rows):
        path = self.root / (key + ".csv")
        with path.open("w", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["Timestamp", "Timepoint", "SG", "Temp", "Color", "Beer", "Comment"])
            writer.writerows(rows)
        return path

    def execute(self, batches, sources, dry=False):
        return sync.run(self.root, {"sources": self.sources, "batches": batches},
                        lambda key: sources[key], self.now, dry)

    def archive(self, batch):
        return json.loads(sync.feed_path(self.root, batch["slug"]).read_text())

    def test_same_sheet_two_colors_and_reused_tilt(self):
        blue = self.batch("blue-one", "Blue brew", "BLUE")
        red = self.batch("red-one", "Red brew", "RED")
        rows = [self.row(-30, blue, beer="Old brew"), self.row(0, blue),
                self.row(0, red, sg=1.070), self.row(15, blue),
                self.row(15, red, sg=1.069), self.row(30, blue, sg=1.314),
                self.row(30, red, sg=1.068)]
        path = self.csv("blue", rows)
        report = self.execute([blue, red], {"blue": path})
        self.assertEqual(report["errors"], [])
        self.assertEqual(len(report["changed"]), 2)
        self.assertEqual([p["sg"] for p in self.archive(blue)["points"]], [1.08, 1.08])
        self.assertEqual([p["sg"] for p in self.archive(red)["points"]], [1.07, 1.069, 1.068])
        before = sync.feed_path(self.root, blue["slug"]).read_bytes()
        second = self.execute([blue, red], {"blue": path})
        self.assertEqual(second["changed"], [])
        self.assertEqual(sync.feed_path(self.root, blue["slug"]).read_bytes(), before)

    def test_independent_sources_and_failure_isolation(self):
        blue = self.batch("blue-one", "Blue brew", "BLUE")
        pink = self.batch("pink-one", "Pink brew", "PINK", "other")
        valid = self.csv("blue", [self.row(0, blue), self.row(15, blue)])
        invalid = self.root / "wrong.csv"
        invalid.write_text("<html>login</html>")
        report = self.execute([pink, blue], {"blue": valid, "other": invalid})
        self.assertEqual([e["slug"] for e in report["errors"]], [pink["slug"]])
        self.assertEqual(len(report["changed"]), 1)
        self.assertFalse(sync.feed_path(self.root, pink["slug"]).exists())
        second = self.csv("other", [self.row(0, pink, 1.085), self.row(15, pink, 1.084)])
        report = self.execute([pink, blue], {"blue": valid, "other": second})
        self.assertEqual(report["errors"], [])
        self.assertEqual(len(report["changed"]), 1)
        self.assertEqual(self.archive(pink)["points"][0]["t"], self.start.isoformat())

    def test_packaged_recipe_is_immutable(self):
        batch = self.batch("bottled", "Bottled", "BLUE")
        file = self.csv("blue", [self.row(0, batch), self.row(15, batch)])
        self.execute([batch], {"blue": file})
        archive = sync.feed_path(self.root, batch["slug"])
        before = archive.read_bytes()
        recipe = sync.recipe_path(self.root, batch["slug"])
        recipe.write_text(recipe.read_text().replace("bottlingDate: null", "bottlingDate: '2026-12-21'"))
        report = self.execute([batch], {})
        self.assertEqual(report["batches"][0]["status"], "archived")
        self.assertEqual(report["changed"], [])
        self.assertEqual(archive.read_bytes(), before)

    def test_changed_same_color_mapping_does_not_write(self):
        batch = self.batch("brew", "Brew", "BLUE")
        path = self.csv("blue", [self.row(0, batch), self.row(15, batch)])
        self.execute([batch], {"blue": path})
        archive = sync.feed_path(self.root, batch["slug"])
        before = archive.read_bytes()
        path = self.csv("blue", [self.row(0, batch), self.row(15, batch),
                                 self.row(30, batch, beer="Next brew")])
        report = self.execute([batch], {"blue": path})
        self.assertEqual(len(report["errors"]), 1)
        self.assertEqual(archive.read_bytes(), before)

    def test_existing_archive_requires_overlap(self):
        batch = self.batch("brew", "Brew", "BLUE")
        path = self.csv("blue", [self.row(0, batch), self.row(15, batch)])
        self.execute([batch], {"blue": path})
        archive = sync.feed_path(self.root, batch["slug"])
        before = archive.read_bytes()
        bad = self.csv("blue", [self.row(180, batch), self.row(195, batch)])
        report = self.execute([batch], {"blue": bad})
        self.assertIn("historical agreement", report["errors"][0]["reason"])
        self.assertEqual(archive.read_bytes(), before)

    def test_missing_archive_not_silently_recreated(self):
        batch = self.batch("brew", "Brew", "BLUE", allow_bootstrap=False)
        path = self.csv("blue", [self.row(0, batch), self.row(15, batch)])
        report = self.execute([batch], {"blue": path})
        self.assertIn("initialization not authorized", report["errors"][0]["reason"])
        self.assertFalse(sync.feed_path(self.root, batch["slug"]).exists())

    def test_dry_run_never_writes(self):
        batch = self.batch("brew", "Brew", "BLUE")
        path = self.csv("blue", [self.row(0, batch), self.row(15, batch)])
        report = self.execute([batch], {"blue": path}, dry=True)
        self.assertEqual(report["batches"][0]["added"], 2)
        self.assertEqual(report["changed"], [])
        self.assertFalse(sync.feed_path(self.root, batch["slug"]).exists())

    def test_invalid_double_registration(self):
        one = self.batch("one", "One", "BLUE")
        two = self.batch("two", "Two", "BLUE")
        cfg = self.root / "config.json"
        cfg.write_text(json.dumps({"version": 1, "sources": self.sources, "batches": [one, two]}))
        with self.assertRaisesRegex(ValueError, "Multiple active"):
            sync.load_config(cfg)

    def test_archived_registration_never_downloads(self):
        batch = self.batch("archived", "Old", "BLUE", active=False)
        report = self.execute([batch], {})
        self.assertEqual(report["batches"][0]["status"], "archived")
        self.assertEqual(report["errors"], [])

    def test_secret_compatibility_and_new_source(self):
        with patch.dict(os.environ, {"BEE_STING_SHEET_ID": "A"*30,
                                    "TILT_SHEET_IDS_JSON": json.dumps({"other": "B"*30})}, clear=True):
            self.assertEqual(sync.source_id("blue"), "A"*30)
            self.assertEqual(sync.source_id("other"), "B"*30)
            with self.assertRaisesRegex(ValueError, "missing|Missing"):
                sync.source_id("absent")


if __name__ == "__main__":
    unittest.main()
