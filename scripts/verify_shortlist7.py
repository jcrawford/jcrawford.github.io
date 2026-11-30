#!/usr/bin/env python3
"""Get the full arXiv abstract for 2611.21885 without piping to an interpreter."""
import re
import subprocess

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

r = subprocess.run(
    ["curl", "-sL", "-m", "40", "-A", UA,
     "https://r.jina.ai/https://arxiv.org/abs/2611.21885"],
    capture_output=True, text=True)
txt = r.stdout or ""
body = txt.split("Markdown Content:", 1)[1] if "Markdown Content:" in txt else txt
m = re.search(r"> Abstract:(.*?)(?:Subjects:|$)", body, re.S)
if m:
    abstract = re.sub(r"\s+", " ", m.group(1)).strip()
    print("ABSTRACT:", abstract[:1600])
else:
    idx = body.find("Abstract:")
    print("RAW:", re.sub(r"\s+", " ", body[idx:idx + 1800]) if idx >= 0 else body[:1800])
