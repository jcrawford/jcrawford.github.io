#!/usr/bin/env python3
"""Third pass: Neon body via jina, KPMG article date/body, Phrack release date."""
import re
import ssl
import urllib.request

ctx = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}


def grab(u, n=250000):
    try:
        req = urllib.request.Request("https://r.jina.ai/" + u, headers=UA)
        with urllib.request.urlopen(req, timeout=90, context=ctx) as r:
            return r.read(n).decode("utf-8", "replace")
    except Exception as e:
        return f"__FAIL__ {e}"


# 1. Neon body via jina
t = grab("https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/")
m = re.search(r"Markdown Content:\s*(.{200,1200})", t, re.S)
print("NEON-JINA:", (m.group(1).replace("\n", " ") if m else t[:600])[:800])
print()

# 2. KPMG article: date + own body (article text after the "Subscribe Sign in" nav)
t = grab("https://europeanbusinessmagazine.com/ai-agents-better-questions-kpmg/")
m = re.search(r"(ai agents|audit|KPMG)[^\n]{100,}" , t, re.I)
print("KPMG-JINA hit:", m.group(0)[:500] if m else "no direct hit")
dates = re.findall(r"(?:Published|published|\bOn\b)?\s*((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+2026)", t)
print("KPMG-JINA dates seen:", dates[:6])
print()

# 3. Phrack homepage / issue index for release date of issue 73
t = grab("https://phrack.org/")
print("PHRACK-HOME:", t.replace("\n", " ")[:900])
