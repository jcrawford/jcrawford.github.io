#!/usr/bin/env python3
"""Verify the revscope.co AI-search-traffic article (top-10 candidate)."""
import re
import ssl
import urllib.request

ctx = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}
URL = "https://revscope.co/"
# unknown path — get cluster URL from the json artifact


def jina(u, n=200000, timeout=90):
    try:
        req = urllib.request.Request("https://r.jina.ai/" + u, headers=UA)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
            return r.read(n).decode("utf-8", "replace")
    except Exception as e:
        return f"FAIL {e}"


import json
data = json.load(open("top48h_2026-11-19_links.json"))
for c in data["ranked"][:15]:
    if "revscope" in c["source"]:
        print("cluster url:", c["members"][0]["url"])
        t = jina(c["members"][0]["url"])
        m = re.search(r"Markdown Content:\s*(.{100,800})", t, re.S)
        print("BODY:", re.sub(r"\s+", " ", m.group(1) if m else t[:500])[:600])
        d = re.findall(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+2026", t)
        print("DATES:", d[:4])
