#!/usr/bin/env python3
"""Pass 3: identify GLM-5.4's 'loop transformer' via Algolia item trees
(z.ai page is JS-walled) + fetch z.ai og:description bytes directly.
stdlib only."""
import json
import re
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")


def fetch(url, timeout=45):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


print("=== z.ai raw head (title/og tags) ===")
try:
    html = fetch("https://z.ai/blog/glm-5.4")
    for m in re.findall(r"<title>(.*?)</title>|<meta[^>]+(?:property|name)=\"(?:og:description|description|og:title)\"[^>]+content=\"([^\"]*)\"", html)[:6]:
        print("  meta:", [x for x in m if x])
    if not re.search(r"loop", html, re.I):
        print("  (no 'loop' in raw body)")
except Exception as e:  # noqa: BLE001
    print("  FAILED:", e)

for item_id, label in [("50609685", "GLM-5.4 main"), ("50608662", "GLM 5.4 twitter")]:
    print(f"=== {label} item tree {item_id} ===")
    try:
        item = json.loads(fetch(f"https://hn.algolia.com/api/v1/items/{item_id}"))
        print("title:", item.get("title"), "| points:", item.get("points"))
        story_text = item.get("text") or ""
        if story_text:
            print("Story text:", re.sub(r"<[^>]+>", " ", story_text)[:600])
        for k in (item.get("children") or [])[:6]:
            txt = re.sub(r"<[^>]+>", " ", (k.get("text") or ""))[:400]
            print("  ~ cmt:", txt)
    except Exception as e:  # noqa: BLE001
        print("  FAILED:", e)
