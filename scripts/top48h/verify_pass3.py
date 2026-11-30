#!/usr/bin/env python3
"""Pass 3: exact metrics for final rows + last content checks + Ars URL resolution."""
import json
import re
import time
import urllib.parse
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
    t = re.sub(r"&nbsp;|&#8217;|&rsquo;|&#39;|&amp;", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip()


# --- exact metrics for candidate rows -------------------------------------
hn = json.load(open(f"{REPO}/hn_48h_links.json"))
rd = json.load(open(f"{REPO}/reddit_48h_links.json"))
KEYS = ["Anthropic power", "Perplexity and Intelligence", "Beginner's Guide to Local",
        "GLM-5.4", "Data Processing Incidents", "Masullo", "17M lines", "next 100 Rust",
        "GL.iNet", "Mythology of Conscious", "NTP Pool", "Upload2shell", "Upload2Shell",
        "BSD Unix Part 6", "Blood in the machine", "disaster for the climate",
        "C++26 is done", "too complex for humans", "next circle of security",
        "Rewrite Their Own Weights", "Sarvam", "Terraform with AWS Emulator",
        "New Docker", "gender-Asymmetric", "Vocabulary for Testing", "operating auth"]
stories = sorted(hn["stories"], key=lambda s: s["upvotes"], reverse=True)
print("=== exact HN metrics ===")
for k in KEYS:
    for s in stories:
        if k.lower() in s["title"].lower():
            print(f"{s['upvotes']:>5} {s['comments']:>4}c [{s['posted_utc'][5:16]}] "
                  f"#{s['id']} {s['title'][:76]}")
            print(f"      {s['url'][:105]}")
            break
print()
print("=== exact Reddit metrics (top non-HF/reddit urls) ===")
for p in sorted(rd["posts"], key=lambda x: x["karma"], reverse=True):
    if p["karma"] >= 30 and "huggingface" not in p["url"]:
        print(f"{p['karma']:>5} {p['comments']:>4}c [{p['subreddit']}|{p['created'][5:16]}] "
              f"{p['title'][:70]}")
        print(f"      {p['url'][:105]}")

print()
print("=== Lobsters: full record for Ars canary + canary story check ===")
try:
    lob = json.loads(fetch("https://lobste.rs/hottest.json", timeout=30))
    for it in lob:
        t = (it.get("title") or "").lower()
        if "canary" in t or "supply chain" in t or "yaml" in t or "signal" in t:
            print(json.dumps({k: it.get(k) for k in
                              ("title", "url", "short_id_url", "score", "comment_count",
                               "created_at", "tags")}, indent=1))
except Exception as e:  # noqa: BLE001
    print("[lobsters failed:", e, "]")

print()
print("=== Baez verify ===")
try:
    html = fetch("https://johncarlosbaez.wordpress.com/2026/11/22/masullo-on-the-riemann-hypothesis/",
                 timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:350])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("=== GL.iNet verify ===")
try:
    html = fetch("https://www.gl-inet.com/en-us/blogs/blog/glinet-security-notice-2026-11-20/",
                 timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:350])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("=== OpenAI essay body (paras) ===")
try:
    html = fetch("https://openai.com/index/perplexity-and-intelligence/", timeout=45)
    flat = textify(html)
    i = flat.find("Perplexity and Intelligence By")
    print("  BODY:", flat[i:i + 700])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("=== OpenRouter body ===")
try:
    html = fetch("https://openrouter.ai/blog/announcements/data-processing-incidents-on-inference-providers/",
                 timeout=45)
    flat = textify(html)
    i = flat.find("Provider security announcements")
    print("  BODY:", flat[i:i + 700])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")
