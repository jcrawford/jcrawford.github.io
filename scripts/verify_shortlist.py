#!/usr/bin/env python3
"""Verify shortlist article pages: fetch + extract headline/body for summaries."""
import re
import ssl
import urllib.request

ctx = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}


def grab(u, n=140000):
    try:
        req = urllib.request.Request(u, headers=UA)
        with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
            return r.read(n).decode("utf-8", "replace")
    except Exception as e:
        try:
            req = urllib.request.Request("https://r.jina.ai/" + u, headers=UA)
            with urllib.request.urlopen(req, timeout=45, context=ctx) as r:
                return r.read(n).decode("utf-8", "replace")
        except Exception as e2:
            return f"__FAIL__ {e} / jina: {e2}"


def clean(t):
    t = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", t)
    t = re.sub(r"<[^>]+>", " ", t)
    return re.sub(r"\s+", " ", t).strip()


TARGETS = [
    ("BERLIN", "https://nicolasbouliane.com/blog/death-by-ai"),
    ("PHRACK73", "https://phrack.org/issues/73/introduction_md"),
    ("EBR", "https://energy-based-reasoners.github.io/"),
    ("SLOWCHRON", "https://www.slowchronicle.com/posts/llm-assisted-reverse-engineering"),
    ("CARBON", "https://kernel.dev/blog/why-is-gemini-4-carbon-taking-so-long/"),
    ("KAPTEKO", "https://kapteko.com/15-million-webservers/"),
    ("POSTHOG", "https://newsletter.posthog.com/p/decision-models"),
    ("NEON", "https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/"),
]

for name, u in TARGETS:
    txt = clean(grab(u))
    print(f"===== {name}: {u}")
    if name == "BERLIN":
        m = re.search(r"update[^.]{0,300}", txt, re.I)
        print("  update-ctx:", (m.group(0) if m else "none"))
    if name == "PHRACK73":
        i = txt.find("Introduction")
        print("  body:", txt[i:i + 500] if i >= 0 else txt[:500])
        continue
    print("  body:", txt[:450])
