#!/usr/bin/env python3
"""Verify shortlist article claims before writing summaries (cron-safe: file, not heredoc).

For each shortlisted URL: fetch via r.jina.ai (survives JS/cookie walls), fallback
direct curl. Prints title + first paragraph so summaries match actual content.
"""
import concurrent.futures
import re
import subprocess

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TARGETS = [
    ("inkling-2-mini", "https://thinkingmachines.ai/news/inkling-2-mini/"),
    ("frostbite", "https://architectlabs.com/blog/frostbite"),
    ("ai-safeguards", "https://ounapuu.ee/posts/2026/11/19/unsafeguards/"),
    ("claude-blackholes", "https://www.anthropic.com/research/claude-black-hole-physics"),
    ("signal-ai-agents", "https://signal.org/blog/protecting-your-privacy/"),
    ("architects", "https://manidoraisamy.com/developer-to-architect.html"),
    ("lm-rewrite-weights", "https://arxiv.org/abs/2611.21885"),
    ("postgres19", "https://www.postgresql.org/docs/release/19.0/"),
    ("openssl-cve", "https://github.com/openssl/openssl/pull/33652"),
    ("reviewing", "https://cekrem.github.io/posts/if-you-stop-writing-code-you-also-get-worse-at-reviewing-it/"),
]


def curl(url, timeout=40):
    r = subprocess.run(["curl", "-sL", "-m", str(timeout), "-A", UA, url],
                       capture_output=True, text=True)
    return r.stdout or ""


def jina_read(url):
    txt = curl(f"https://r.jina.ai/{url}", timeout=45)
    title = ""
    m = re.search(r"^Title:\s*(.+)$", txt, re.M)
    if m:
        title = m.group(1).strip()
    body = ""
    if "Markdown Content:" in txt:
        body = txt.split("Markdown Content:", 1)[1]
    body = re.sub(r"\s+", " ", body).strip()
    return title, body


def direct_read(url):
    txt = curl(url, timeout=30)
    title = ""
    m = re.search(r"<title[^>]*>(.*?)</title>", txt, re.S | re.I)
    if m:
        title = re.sub(r"\s+", " ", m.group(1)).strip()
        title = re.sub(r"&[a-z]+;", " ", title)
    body = re.sub(r"<script.*?</script>|<style.*?</style>", " ", txt,
                  flags=re.S | re.I)
    body = re.sub(r"<[^>]+>", " ", body)
    body = re.sub(r"\s+", " ", body).strip()
    return title, body


def check(name, url):
    title, body = jina_read(url)
    route = "jina"
    if len(body) < 200:
        title, body = direct_read(url)
        route = "direct"
    ok = len(body) >= 200
    print(f"=== {name} [{route}] {'OK' if ok else 'THIN'} len={len(body)}")
    print(f"TITLE: {title[:160]}")
    print(f"TEXT: {body[:900]}")
    print()


def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        futs = [ex.submit(check, n, u) for n, u in TARGETS]
        for f in futs:
            f.result()


if __name__ == "__main__":
    main()
