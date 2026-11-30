#!/usr/bin/env python3
"""Verify remaining three top-48h candidates + full arXiv abstract text."""
import html
import json
import re
import urllib.request

REPO = "/home/jcrawford/Projects/jcrawford.github.io"

DATA = json.load(open(f"{REPO}/scripts/top48h_run_2026-11-22_links.json"))

TARGETS = ["betterdatacenterproject", "openrouter", "arxiv.org"]


def clean(text, n=900):
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", text,
               flags=re.S | re.I)
    body = re.sub(r"<[^>]+>", " ", t)
    body = re.sub(r"\s+", " ", html.unescape(body)).strip()
    return body[:n]


for sub in TARGETS:
    for c in DATA["ranked"]:
        blob = (c.get("title", "") + " " + (c.get("url") or "")).lower()
        if sub in blob:
            print(f"\n### peak={c['peak']} {c['url']}")
            try:
                req = urllib.request.Request(
                    c["url"], headers={"User-Agent": "Mozilla/5.0 "
                                                  "(X11; Linux x86_64) "
                                                  "Chrome/131.0"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    data = r.read().decode("utf-8", "replace")
                print("DIRECT:", clean(data))
            except Exception as e:
                print(f"  direct fail: {e}")
                try:
                    with urllib.request.urlopen(
                            "https://r.jina.ai/" + c["url"],
                            timeout=30) as r:
                        print("JINA:", r.read().decode("utf-8", "replace")[:900])
                except Exception as e2:
                    print(f"  jina fail: {e2}")
            break
