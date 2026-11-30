#!/usr/bin/env python3
"""Verify shortlist candidates for the 48h top-10 engagement report.

1. Fetch Lobsters hottest.json (secondary source, cross-post check).
2. For each shortlist URL: direct fetch with browser UA; on failure or a
   JS-wall, retry via r.jina.ai. Print title + text head so summaries are
   grounded in the actual page, not the HN title.
stdlib only; reproducible perresearch-scouting skill.
"""
import json
import re
import time
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

URLS = [
    "https://pwn.ai/upload2shell",
    "https://openai.com/index/perplexity-and-intelligence/",
    "https://z.ai/blog/glm-5.4",
    "https://www.gpupartner.com/blog/beginners-guide-local-ai-inkling-qwen-unsloth",
    "https://betterdatacenterproject.com/2026/11/16/how-ai-is-powered-a-breakdown-of-byop-and-grid-power/",
    "https://openrouter.ai/blog/announcements/data-processing-incidents-on-inference-providers/",
    "https://linebender.org/blog/next-100-guis/",
    "https://www.noemamag.com/the-mythology-of-conscious-ai/",
    "https://jespino.github.io/gopgext/",
    "https://www.jeffgeerling.com/blog/2026/i-joined-the-ntp-pool/",
    "https://www.fosscomics.com/posts/16.%20BSD%20Unix%20Part%206%20-%20The%20Struggle%20for%20Freedom/",
    "https://arxiv.org/abs/2611.21885",
    "https://www.dragos.com/blog/ai-supply-chain-security-canary-tokens",
    "https://eli.thegreenplace.net/2026/notes-on-the-discrete-fourier-transform-dft/",
    "https://herbsutter.com/2026/11/21/c26-is-done-again-trip-report-november-2026-iso-c-standards-meeting-buzios-brazil/",
    "https://www.docker.com/blog/meet-the-new-docker-built-to-run-on-trust/",
    "https://anil.recoil.org/entries/software-too-complex",
    "https://blogs.gentoo.org/mgorny/2026/10/27/the-next-circle-of-security-hell/",
    "https://alperenkeles.com/posts/vocab-for-testing/",
    "https://danielsada.tech/blog/assume-people-are-not-interested-in-your-blog-post/",
    "https://pequalnp.com/",
    "https://tirania.org/blog/archive/2026/Nov-20.html",
    "https://octri.dev/blog/how-redis-was-reporting-pending-messages-that-were-already-deleted-from-its-stream",
]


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


print("=" * 20, "LOBSTERS", "=" * 20)
try:
    lob = json.loads(fetch("https://lobste.rs/hottest.json", timeout=30))
    for item in lob[:15]:
        print(f"{item.get('score')} pts {item.get('comment_count')}c "
              f"[{item.get('created_at', '')[:16]}] {item.get('title')[:80]}")
        print(f"      {item.get('url', '')[:100]}")
except Exception as e:  # noqa: BLE001
    print(f"[lobsters failed: {e}]")

print()
for url in URLS:
    print("=" * 100)
    print("URL:", url)
    body = None
    try:
        body = fetch(url, timeout=30)
    except Exception as e:  # noqa: BLE001
        print("  [direct failed:", e, "]")
    if body is None:
        try:
            body = fetch(f"https://r.jina.ai/{url}", timeout=45)
            if "```" in body[:20000]:
                body = re.sub(r"```.*?```", " ", body, flags=re.S)
            print("  [via r.jina.ai]")
            print("  TITLE:", body.split("\n")[0][:120])
            flat = textify(body)
            print("  HEAD:", flat[:400])
            continue
        except Exception as e:  # noqa: BLE001
            print("  [r.jina.ai failed:", e, "]")
            continue
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", body)
    print("  TITLE:", (m.group(1).strip()[:160] if m else "?"))
    flat = textify(body)
    print("  HEAD:", flat[:400])
    print("  BYTES:", len(body))
