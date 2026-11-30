#!/usr/bin/env python3
"""Probe 2 for 2026-11-24 top-10: Ladybird alpha, GLM-5.4 (jina),
and the VP!=VNP HN discussion via the Algolia item tree. stdlib only."""
import json
import re
import time
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")


def fetch(url, timeout=45):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def textify(html):
    html = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", html, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", html)
    return re.sub(r"\s+", " ", text).strip()


print("=== LADYBIRD /posts/alpha/ ===")
try:
    print(textify(fetch("https://ladybird.org/posts/alpha/"))[:1600])
except Exception as e:  # noqa: BLE001
    try:
        print(textify(fetch("https://r.jina.ai/https://ladybird.org/posts/alpha/"))[:1600])
    except Exception as e2:  # noqa: BLE001
        print(f"FAILED direct={e} jina={e2}")
print("=== GLM-5.4 z.ai (jina) ===")
try:
    print(textify(fetch("https://r.jina.ai/https://z.ai/blog/glm-5.4"))[:1800])
except Exception as e:  # noqa: BLE001
    print(f"FAILED jina: {e}")
print("=== VP!=VNP HN discussion ( Algolia item tree ) ===")
try:
    item = json.loads(fetch("https://hn.algolia.com/api/v1/items/50620102"))
    print("title:", item.get("title"), "| points:", item.get("points"),
          "| author:", item.get("author"))
    story_text = item.get("text") or ""
    if story_text:
        print("Story text:", re.sub(r"<[^>]+>", " ", story_text)[:800])
    kids = item.get("children") or []
    for k in kids[:4]:
        txt = re.sub(r"<[^>]+>", " ", (k.get("text") or ""))[:350]
        print("  ~ cmt:", txt)
except Exception as e:  # noqa: BLE001
    print(f"FAILED: {e}")
time.sleep(1)
