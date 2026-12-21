"""Regression tests for the scheduled Tilt feed merge (standard library only)."""
import datetime as dt
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/sync-bee-sting-gravity.py"
spec = importlib.util.spec_from_file_location("bee_sync", SCRIPT)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class BeeStingSyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "sheet.csv"
        self.base = dt.datetime(2026, 12, 20, 20, tzinfo=sync.UTC)
        self.points = [{"t": (self.base + dt.timedelta(minutes=15*i)).isoformat(),
                        "sg": 1.040, "temp": 68.5} for i in range(12)]
        self.pitch = {"t": "2026-11-28T21:17:56+00:00", "sg": 1.103, "temp": 78.8}
        self.feed = {"og": 1.103, "fg_target": [1.010, 1.018], "ferm_band": [66, 72],
                     "points": [self.pitch] + self.points, "updated_at": self.points[-1]["t"],
                     "custom": {"keep": True}}
        self.now = self.base + dt.timedelta(hours=8)

    def rows(self, count=13, override=None):
        rows = ["Timestamp,Timepoint,SG,Temp,Color,Beer,Comment"]
        for i in range(count):
            stamp = (self.base + dt.timedelta(minutes=15*i)).astimezone(sync.SOURCE_ZONE)
            row = [stamp.strftime("%m/%d/%Y %H:%M:%S"), "0", "1.040", "68.5",
                   "BLUE", "The Bee Sting", ""]
            if override and i in override:
                for col, value in override[i].items():
                    row[col] = value
            rows.append(",".join(row))
        self.path.write_text("\n".join(rows) + "\n")
        return sync.parse_sheet(self.path)

    def test_merge_archive_metadata_and_idempotence(self):
        source, rejected = self.rows()
        result, added, overlap = sync.merge(self.feed, source, self.now)
        self.assertEqual((added, overlap, rejected), (1, 12, 0))
        self.assertEqual(result["points"][:-1], self.feed["points"])
        self.assertEqual(result["custom"], self.feed["custom"])
        self.assertEqual(result["updated_at"], result["points"][-1]["t"])
        again, added, _ = sync.merge(result, source, self.now)
        self.assertIs(again, result)
        self.assertEqual(added, 0)

    def test_gross_sensor_error_rejected(self):
        source, rejected = self.rows(14, {12: {2: "1.314"}})
        self.assertEqual(rejected, 1)
        result, added, _ = sync.merge(self.feed, source, self.now)
        self.assertEqual(added, 1)
        self.assertNotIn(1.314, [p["sg"] for p in result["points"]])

    def test_conflicting_overlap_refused(self):
        source, _ = self.rows(13, {5: {2: "1.041"}})
        with self.assertRaisesRegex(ValueError, "Conflicting sheet"):
            sync.merge(self.feed, source, self.now)

    def test_wrong_mapping_refused(self):
        with self.assertRaisesRegex(ValueError, "batch mapping"):
            self.rows(13, {12: {5: "Another Brew"}})

    def test_bad_timezone_refused(self):
        source, _ = self.rows()
        shifted = {t + dt.timedelta(hours=8): value for t,value in source.items()}
        with self.assertRaisesRegex(ValueError, "historical agreement"):
            sync.merge(self.feed, shifted, self.now)

    def test_dst(self):
        self.assertEqual(sync.utc_stamp("12/20/2026 12:00:00").hour, 20)
        self.assertEqual(sync.utc_stamp("07/20/2027 12:00:00").hour, 19)
        with self.assertRaisesRegex(ValueError, "Ambiguous"):
            sync.utc_stamp("11/01/2026 01:30:00")
        with self.assertRaisesRegex(ValueError, "nonexistent"):
            sync.utc_stamp("03/08/2026 02:30:00")

    def test_packaged_batch_refused(self):
        recipe = Path(self.tmp.name) / "recipe.md"
        recipe.write_text("---\nslug: the-bee-sting\nbrewData:\n"
                          "  originalGravity: 1.103\n  startDate: '2026-11-28'\n"
                          "  bottlingDate: '2027-01-01'\n---\n")
        with self.assertRaisesRegex(ValueError, "bottled"):
            sync.verify_recipe(recipe)

    def test_invalid_export(self):
        self.path.write_text("<html>login required</html>")
        with self.assertRaisesRegex(ValueError, "headers"):
            sync.parse_sheet(self.path)


if __name__ == "__main__":
    unittest.main()
