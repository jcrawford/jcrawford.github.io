#!/usr/bin/env python3
"""Verify top-48h shortlist articles: fetch page title/description/body text.

Direct fetch first; fallback to r.jina.ai when the site serves a JS/cookie wall
(per research-scouting skill). Prints one compact digest per candidate so the
one-sentence summaries are written from real page content, not titles.
"""
import html
import json
import os
import re
import time
import urllib.request

REPO = "/home/jcrawford/Projects/jcrawford.github.io"
os.chdir(REPO)

DATA = json.load(open("scripts/top48h_run_2026-11-22_links.json"))

TARGETS = [
    ("grh_announce", "math216.wordpress.com"),
    ("inkling_tma", "thinkingmachines.ai"),
    ("lean_verify", "leanprover-community"),
    ("framework", "poolp.org"),
    ("slopstrap", "slopstrap.mikelacher.com"),
    ("monitor", "blog.tymscar.com"),
    ("architects", "manidoraisamy.com"),
    ("mozilla_ios", "blog.mozilla.org"),
    ("tao", "terrytao.wordpress.com"),
    ("aaronson", "scottaaronson.blog"),
    ("lm_weights", "Rewrite Their Own Weights"),
    ("airbnb_qwen", "maccus.fr"),
    ("dreamcoder", "masteringemacs"),
    ("borretti_re", "borretti.me"),
]

HDRS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}


def find_cluster(sub):
    for c in DATA["ranked"]:
        hay = (c.get("title", "") + " " + (c.get("url") or "")).lower()
        if sub.lower() in hay:
            return c
    return None


def clean(text, n=650):
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", text,
               flags=re.S | re.I)
    title = re.search(r"<title[^>]*>(.*?)</title>", t, re.S | re.I)
    desc = re.search(
        r"<meta[^>]+name=[\"']description[\"'][^>]+content=[\"']([^\"']+)",
        t, re.I)
    desc2 = re.search(
        r"<meta[^>]+property=[\"']og:description[\"'][^>]+content=[\"']([^\"']+)",
        t, re.I)
    body = re.sub(r"<[^>]+>", " ", t)
    body = re.sub(r"\s+", " ", html.unescape(body)).strip()
    out = ""
    if title:
        out += "TITLE: " + html.unescape(
            re.sub(r"<[^>]+>", " ", title.group(1))).strip() + "\n"
    if desc:
        out += "DESC: " + html.unescape(desc.group(1)) + "\n"
    elif desc2:
        out += "OGDESC: " + html.unescape(desc2.group(1)) + "\n"
    out += "BODY: " + body[:n]
    return out


def fetch(url):
    for u, kind in ((url, "direct"), ("https://r.jina.ai/" + url, "jina")):
        try:
            req = urllib.request.Request(u, headers=HDRS)
            with urllib.request.urlopen(req, timeout=25) as r:
                data = r.read().decode("utf-8", "replace")
            txt = clean(data) if kind == "direct" else data[:800]
            if txt and len(txt.strip()) > 80 and \
                    "Enable JavaScript and cookies" not in txt[:300]:
                return f"[{kind} ok]\n{txt}"
        except Exception as e:
            print(f"  [fail {kind}] {e}")
            time.sleep(1)
    return "[unreachable]"


def members_line(c):
    parts = []
    for m in c["members"]:
        parts.append(f"{m['platform']}:{m['engagement']}"
                     f"/{m.get('comments', 0)}cmts")
    return " + ".join(parts)


for name, sub in TARGETS:
    c = find_cluster(sub)
    if not c:
        print(f"\n### {name}: NOT FOUND")
        continue
    members = [m for m in c["members"] if m["engagement"] >= 40]
    print(f"\n### {name} | peak={c['peak']}")
    print(f"    primary_url={c['url']}")
    print(f"    members>=40: {members_line(c) if members else 'n/a'}")
    print(fetch(c["url"]))
