#!/usr/bin/env python3
"""Second verification pass: Neon body, KPMG piece, Ignite models, Phrack 73."""
import re
import ssl
import urllib.request

ctx = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}


def grab(u, n=200000):
    try:
        req = urllib.request.Request(u, headers=UA)
        with urllib.request.urlopen(req, timeout=35, context=ctx) as r:
            return r.read(n).decode("utf-8", "replace")
    except Exception as e:
        try:
            req = urllib.request.Request("https://r.jina.ai/" + u, headers=UA)
            with urllib.request.urlopen(req, timeout=50, context=ctx) as r:
                return r.read(n).decode("utf-8", "replace")
        except Exception as e2:
            return f"__FAIL__ {e} / jina: {e2}"


def clean(t):
    t = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", t)
    t = re.sub(r"<[^>]+>", " ", t)
    return re.sub(r"\s+", " ", t).strip()


# 1. Gemini 4 Neon: real body content (skip css junk — grab middle slice)
t = clean(grab("https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/"))
m = re.search(r"(Introducing Gemini 4 Neon.{200,900})", t)
print("NEON:", (m.group(1) if m else "NOT FOUND")[:700])

# 2. KPMG audit-trial piece: date + body
t = clean(grab("https://europeanbusinessmagazine.com/ai-agents-better-questions-kpmg/"))
print("KPMG:", t[:700])

# 3. Ignite: enumerate the seven models
t = clean(grab("https://microsoft.ai/news/microsoft-ignite-2026/"))
m = re.search(r"(MAI[\w\- ]+.{0,400})", t)
print("IGNITE:", (m.group(1) if m else t[:400])[:600])

# 4. Phrack 73 via jina (menu-walled directly)
t = clean(grab("https://r.jina.ai/https://phrack.org/issues/73/introduction_md"))
i = t.lower().find("introduction")
print("PHRACK73:", t[i:i + 700] if i >= 0 else t[:700])
