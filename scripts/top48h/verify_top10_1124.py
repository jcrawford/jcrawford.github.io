#!/usr/bin/env python3
"""Verify the 2026-11-24 top-10 shortlist: fetch each page's text
(direct, r.jina.ai fallback) and print enough content to write honest
one-sentence summaries. stdlib only."""
import json
import os
import time
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TARGETS = [
    ("GLM-5.4", "https://z.ai/blog/glm-5.4"),
    ("Arm site discontinued", "https://arm.jonpalmisc.com/"),
    ("Local AI beginner guide", "https://www.gpupartner.com/blog/beginners-guide-local-ai-inkling-qwen-unsloth"),
    ("Perplexity and Intelligence", "https://openai.com/index/perplexity-and-intelligence/"),
    ("Xnulinux", "https://github.com/AFK-surf/xnulinux"),
    ("Stalwart Exchange replacement", "https://stalw.art/blog/microsoft-exchange-replacement/"),
    ("2035 Came Early", "https://fzakaria.com/2026/11/23/2035-came-early"),
    ("LLM agents parent companies", "https://michaelharley.net/posts/2026/11/01/llm-agents-work-for-their-parent-companies-not-for-you/"),
    ("VP != VNP", "https://github.com/anthropics/formal-math/tree/main/vp-vnp"),
    ("GPUI own repo", "https://github.com/zed-industries/gpui"),
    ("Agent swarm P vs NP", "https://pequalnp.com/"),
    ("NariQ Qwen3.8-27B", "https://huggingface.co/nari-labs/Qwen3.8-27B-NariQ-GGUF"),
]


def fetch(url, timeout=40):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def fetch_smart(url):
    try:
        return fetch(url), "direct"
    except Exception as e:  # noqa: BLE001
        try:
            return fetch("https://r.jina.ai/" + url), f"jina ({e.__class__.__name__})"
        except Exception as e2:  # noqa: BLE001
            return None, f"FAILED direct={e.__class__.__name__} jina={e2.__class__.__name__}"


def textify(html):
    # crude but enough to read the argument of a page
    import re
    html = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", html, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", html)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def main():
    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "verify_top10_1124_results.json")
    results = []
    for label, url in TARGETS:
        body, mode = fetch_smart(url)
        excerpt = textify(body)[:1500] if body else ""
        results.append({"label": label, "url": url, "mode": mode, "excerpt": excerpt})
        print("=" * 100)
        print(f"[{label}] via {mode}: {url}")
        print(excerpt[:1200] if excerpt else "(no text)")
        time.sleep(1)
    with open(out_path, "w") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    print(f"[ok] results -> {out_path}")


if __name__ == "__main__":
    main()
