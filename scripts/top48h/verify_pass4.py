#!/usr/bin/env python3
"""Pass 4: last data points - Reddit permalink for GLM-5.4, Dragos HN id,
Ars Technica URL validation, GL.iNet body text, Noema publish date."""
import json
import re
import time
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
REPO = "/home/jcrawford/Projects/jcrawford.github.io/scripts/top48h"


def fetch(url, timeout=45, retries=2, backoff=3):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(backoff)
    raise RuntimeError(last)


def textify(html):
    html = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html)
    t = re.sub(r"(?s)<[^>]+>", " ", html)
    t = re.sub(r"&nbsp;|&#8217;|&rsquo;|&#8211;|&ndash;|&#39;|&amp;", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip()


rd = json.load(open(f"{REPO}/reddit_48h_links.json"))
hn = json.load(open(f"{REPO}/hn_48h_links.json"))

print("### GLM-5.4 reddit permalink")
for p in rd["posts"]:
    if "glm-5.4" in p["url"] and p["karma"] > 100:
        print(f"  karma={p['karma']} comments={p['comments']} permalink={p['permalink']}")

print("### Dragos canary HN id")
for s in hn["stories"]:
    if "canary" in s["title"].lower():
        print(f"  {s['upvotes']} pts {s['comments']}c #{s['id']} {s['title'][:80]}")
        print(f"      {s['url']}")

print("### Ars Technica URL check")
try:
    req = urllib.request.Request(
        "https://arstechnica.com/security/2026/11/a-leaky-ai-supply-chain-is-exposing-secret-user-data-at-an-alarming-rate/",
        headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        html = r.read().decode("utf-8", "replace")
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:160] if m else "?"))
    dm = re.search(r'datePublished"?\s*:\s*"([^"]+)"', html)
    print("  datePublished:", dm.group(1) if dm else "?")
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "] -> trying r.jina.ai")
    try:
        body = fetch("https://r.jina.ai/https://arstechnica.com/security/2026/11/a-leaky-ai-supply-chain-is-exposing-secret-user-data-at-an-alarming-rate/", timeout=45)
        print("  TITLE:", body.split("\n")[0][:160])
        print("  HEAD:", textify(body)[:400])
    except Exception as e2:  # noqa: BLE001
        print("  [jina failed:", e2, "]")

print("### GL.iNet body middle")
try:
    html = fetch("https://www.gl-inet.com/en-us/blogs/blog/glinet-security-notice-2026-11-20/",
                 timeout=30)
    flat = textify(html)
    i = flat.find("Security Notice 2026-11-20", 200)
    print("  BODY:", flat[i:i + 700] if i > 0 else flat[:700])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print("### Noema date")
try:
    html = fetch("https://www.noemamag.com/the-mythology-of-conscious-ai/", timeout=30)
    dm = re.search(r'datePublished"?\s*:\s*"([^"]+)"', html)
    am = re.search(r'<meta[^>]+property="article:published_time"[^>]+content="([^"]+)"', html)
    print("  datePublished:", dm.group(1) if dm else (am.group(1) if am else "?"))
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print("### Beginner's guide + betterdatacenter cross-subreddit check")
for p in rd["posts"]:
    if "gpupartner" in p["url"] or "betterdatacenter" in p["url"]:
        print(f"  [{p['subreddit']}] karma={p['karma']} {p['title'][:60]} {p['permalink']}")
