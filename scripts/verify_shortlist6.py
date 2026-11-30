#!/usr/bin/env python3
"""Fetch 3 borderline shortlist pages: bearblog essay, Slopstrap, arXiv abstract."""
import re
import subprocess

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TARGETS = [
    ("bearblog-wrote-yourself", "https://em-online.bearblog.dev/i-can-tell-you-wrote-this-yourself/"),
    ("slopstrap", "https://slopstrap.mikelacher.com/"),
    ("arxiv-abstract", "https://arxiv.org/abs/2611.21885"),
]


def curl(url, timeout=40):
    r = subprocess.run(["curl", "-sL", "-m", str(timeout), "-A", UA, url],
                       capture_output=True, text=True)
    return r.stdout or ""


def jina_read(url):
    txt = curl(f"https://r.jina.ai/{url}", timeout=45)
    m = re.search(r"^Title:\s*(.+)$", txt, re.M)
    title = m.group(1).strip() if m else ""
    body = txt.split("Markdown Content:", 1)[1] if "Markdown Content:" in txt else ""
    body = re.sub(r"\s+", " ", body).strip()
    return title, body


for name, url in TARGETS:
    title, body = jina_read(url)
    print(f"=== {name} len={len(body)}")
    print(f"TITLE: {title[:160]}")
    print(f"TEXT: {body[:1100]}")
    print()
