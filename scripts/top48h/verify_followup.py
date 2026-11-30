#!/usr/bin/env python3
"""Follow-up verification pass: resolve unknown URLs, wall checks, HN cross-checks."""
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
    t = re.sub(r"&nbsp;?", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip()


def hn_search(query, hours=48):
    import time as _t
    cut = int(_t.time()) - hours * 3600
    q = ("https://hn.algolia.com/api/v1/search_by_date?query="
         + urllib.parse.quote(query)
         + f"&tags=story&numericFilters=created_at_i%3E{cut}&hitsPerPage=10")
    try:
        hits = json.loads(fetch(q, timeout=30))["hits"]
        for h in hits:
            print(f"    HN hit: {h.get('points')}pts {h.get('num_comments')}c "
                  f"#{h['objectID']} [{h.get('created_at', '')[:16]}] {h.get('title')[:70]}")
            print(f"              {h.get('url')}")
    except Exception as e:  # noqa: BLE001
        print(f"    [hn_search failed: {e}]")


# 1. Pull the real record for the posts where I guessed URLs
hn = json.load(open(f"{REPO}/hn_48h_links.json"))
by_id = {s["id"]: s for s in hn["stories"]}
for sid in ["50601823", "50597959"]:
    s = by_id.get(sid, {})
    print(f"REC #{sid}: {s.get('upvotes')}pts {s.get('comments')}c title={s.get('title')}")
    print(f"           url={s.get('url')}")

print()
print("### 1. anil.recoil.org real url + verify")
url1 = by_id["50601823"]["url"]
try:
    html = fetch(url1, timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [direct failed:", e, "] -> jina")
    try:
        body = fetch(f"https://r.jina.ai/{url1}", timeout=45)
        print("  TITLE:", body.split("\n")[0][:140])
        print("  HEAD:", textify(body)[:400])
    except Exception as e2:  # noqa: BLE001
        print("  [jina failed:", e2, "]")

print()
print("### 2. z.ai/blog/glm-5.4 via r.jina.ai")
try:
    body = fetch("https://r.jina.ai/https://z.ai/blog/glm-5.4", timeout=60)
    print("  TITLE:", body.split("\n")[0][:140])
    print("  HEAD:", textify(body)[:450])
except Exception as e:  # noqa: BLE001
    print("  [jina failed:", e, "]")

print()
print("### 3. micjm.com 'Yes, 17M lines of Lean is a lot'")
try:
    html = fetch("https://micjm.com/blog/yes-17m-lines-of-lean-is-a-lot/", timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("### 4. HN cross-check: Signal privacy post")
hn_search("signal serious about protecting your privacy")
print()
print("### 5. HN cross-check: GitHub Actions invalid YAML")
hn_search("github actions accepts invalid yaml")
print()
print("### 6. HN cross-check: Ars leaky AI supply chain canary")
hn_search("leaky AI supply chain secret user data")
print()
print("### 7. Ars Technica canary article verify")
try:
    html = fetch("https://arstechnica.com/security/2026/11/a-leaky-ai-supply-chain-is-exposing-secret-user-data-at-an-inference-provider/", timeout=45)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:150] if m else "?"))
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [direct failed: ", e, "]")
    try:
        body = fetch("https://r.jina.ai/https://arstechnica.com/security/2026/11/a-leaky-ai-supply-chain-is-exposing-secret-user-data-at-an-inference-provider/", timeout=45)
        print("  TITLE:", body.split("\n")[0][:150])
        print("  HEAD:", textify(body)[:400])
    except Exception as e2:  # noqa: BLE001
        print("  [jina failed:", e2, "]")

print()
print("### 8. yossarian.net TIL post verify")
try:
    html = fetch("https://yossarian.net/til/post/github-actions-accepts-invalid-yaml/", timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("### 9. signal.org post verify")
try:
    html = fetch("https://signal.org/blog/protecting-your-privacy/", timeout=30)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", html)
    print("  TITLE:", (m.group(1).strip()[:140] if m else "?"))
    print("  HEAD:", textify(html)[:400])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")

print()
print("### 10. Dragos blog date check (is the company post itself in-window?)")
try:
    html = fetch("https://www.dragos.com/blog/ai-supply-chain-security-canary-tokens/", timeout=30)
    m = re.findall(r"(?i)(published[^<]{0,40}|datePublished[^,]{0,60})", html)
    print("  date hints:", m[:4])
except Exception as e:  # noqa: BLE001
    print("  [failed:", e, "]")
