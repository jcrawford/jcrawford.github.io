#!/usr/bin/env python3
"""Verify top-48h shortlist articles: fetch via r.jina.ai (fallback direct),
print first ~550 chars of extracted text for editorial review."""
import re
import sys
import urllib.request

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TARGETS = [
    "https://violetpixel.com/blog/2026-11-17-we-need-smart-people-who-give-a-shit/",
    "https://www.inside-db.com/",
    "https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/",
    "https://microsoft.ai/news/microsoft-ignite-2026/",
    "https://ounapuu.ee/posts/2026/11/19/unsafeguards/",
    "https://www.anthropic.com/research/claude-black-hole-physics",
    "https://europeanbusinessmagazine.com/ai-agents-better-questions-kpmg/",
    "https://www.wiz.io/blog/nginx-http2-rce-vulnerabilities",
    "https://element.io/blog/how-the-european-commission-rolled-out-matrix-to-more-than-40-000-staff/",
    "https://www.postgresql.org/about/news/postgresql-19-released-3449/",
    "https://cekrem.github.io/posts/if-you-stop-writing-code-you-also-get-worse-at-reviewing-it/",
    "https://kapteko.com/15-million-webservers/",
    "https://verialabs.com/ruby2shell/",
    "https://www.php.net/releases/8.6/en.php",
    "https://em-online.bearblog.dev/i-can-tell-you-wrote-this-yourself/",
    "https://architectlabs.com/blog/frostbite",
    "https://zerodha.tech/blog/high-performance-distributed-blob-storage/",
]

NOISE = re.compile(r"\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|!\[[^\]]*\]\([^)]*\)")


def get(url, timeout=40):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def clean(md):
    md = NOISE.sub(" ", md)
    md = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", md)      # links -> text
    md = re.sub(r"[#*_>|`]+", " ", md)
    md = re.sub(r"[ \t]+", " ", md)
    md = re.sub(r"\n\s*\n+", "\n", md)
    return md.strip()


def probe(url):
    text = None
    via = None
    for via_mode, probe_url in (("jina", f"https://r.jina.ai/{url}"), ("direct", url)):
        try:
            text = get(probe_url)
            via = via_mode
            break
        except Exception as e:  # noqa: BLE001
            print(f"  ({via_mode} fail: {type(e).__name__})")
    if not text:
        return "UNREACHABLE"
    body = clean(text)
    return f"[via {via}] {body[:550]}"


def main():
    for url in TARGETS:
        print("=" * 100)
        print(url)
        try:
            print(probe(url))
        except Exception as e:  # noqa: BLE001
            print(f"ERROR {e}")
    print("=" * 100)


if __name__ == "__main__":
    sys.exit(main())
