# Tilt fermentation synchronization

One GitHub Actions workflow, **Sync Tilt fermentation readings**, runs every
eight hours (00:25, 08:25 and 16:25 UTC), on registration or sync-code changes,
and can be started manually. Its filename
and workflow ID are unchanged from the Bee Sting workflow.

The Tilt app or Tilt Pi must keep recording temperature and gravity into Google
Sheets. GitHub does not receive the Bluetooth advertisements itself.

## Register a batch (no new workflow needed)

1. Create its brewing recipe at `content/brewing/<slug>.md` using the standard
   frontmatter: `slug`, `brewData.originalGravity`, `brewData.startDate` and
   `brewData.bottlingDate: null`. The site's recipe template already loads the
   feed for that slug automatically.
2. Configure the Tilt logger with the exact beer name and Tilt color. Verify
   the sheet's timezone, tab ID, and CSV header names (Timestamp, SG, Temp,
   Color and Beer). Temperature must be in Fahrenheit, gravity in SG.
3. Register the source in `scripts/tilt-sync-config.json`. A source key is an
   arbitrary stable label; its timezone is an IANA zone and its gid is the actual
   Data tab ID. More than one color can share a sheet.
4. Keep sheet identifiers out of this public repository. The existing
   `BEE_STING_SHEET_ID` secret continues to supply the `blue` source. For
   additional spreadsheet sources, add or update the optional repository secret
   `TILT_SHEET_IDS_JSON` with a JSON object such as
   `{"red":"YOUR_RED_SHEET_ID","pico":"YOUR_PICO_SHEET_ID"}`.
   Every key must match a registered source. For the legacy blue source the
   original secret takes precedence. The CSV export requires a sheet readable
   by anyone with its link; a completely private sheet instead requires a
   different authenticated export mechanism. Do not make unrelated private
   information accessible just to enable the feed.
5. Add an entry to the batches array. Example only (replace every value with
   the actual batch details):

       {
         "slug": "example-mead",
         "beer": "Example Mead",
         "color": "RED",
         "source": "red",
         "recipe_start_date": "2027-01-10",
         "starts_at": "2027-01-10T19:30:00+00:00",
         "og": 1.090,
         "fg_target": [1.005, 1.015],
         "ferm_band": [66, 72],
         "active": true,
         "allow_bootstrap": true
       }

   Use an exact UTC start timestamp so reusing the same Tilt or beer name cannot
   mix readings from previous batches. Set allow_bootstrap true only for a
   genuinely new batch with no existing feed and a verified sheet timezone.
   The first feed requires two credible readings; after initialization set it
   false so a missing archive cannot be silently recreated. Existing feed
   metadata must match the registration, and existing readings require exact
   overlap before new data is accepted.
6. Run the workflow manually or wait for its next scheduled execution.

## Finishing a batch or reusing a Tilt

Set the old batch's active flag to false before registering the next batch for
that color/source. The archive stays on disk, and its recipe remains readable.
A populated bottling, kegging or packaging date also freezes the archive. A
different brew name in the active time window of the same color is refused
instead of importing mismatched samples. Older rows are ignored; simultaneous
different colors are routed independently. Only one active registration per
source/color is allowed.

A failing batch does not prevent valid batches from updating. The workflow
writes only registered gravity feeds, verifies each pushed blob, then checks or
dispatches one existing site deployment. It reports individual failures after
processing the other batches. No readings are interpolated across telemetry
gaps.

## Verify locally without modifying feeds

`python3 -m unittest discover -s tests -p 'test_*_sync.py'`

`python3 scripts/sync-tilt-gravity.py --dry-run --local-csv blue=/path/to/export.csv --report /tmp/tilt-report.json`

A local CSV override is permitted only in dry-run mode. The dry run never
changes the feed, including during bootstrap. The standard CSV schema is also
compatible with Tilt Pro / Tilt Pi exports that use the same headers, gravity
units and temperature units; other formats must be adapted explicitly.
