#!/usr/bin/env python3
"""Fetch first N chars of article text via r.jina.ai to verify summaries."""
import urllib.request, sys, re

URLS = {
 'selfhost': 'https://janlukas.blog/posts/ai-self-hosting',
 'groupchat': 'https://construct22.com/',
 'nielsen': 'https://neuralnetworksanddeeplearning.com/',
 'deepcross': 'https://research.google/blog/supercharging-transformer-residual-connections/',
 'heretic': 'https://github.com/p-e-w/heretic/issues/601',
 'unkernel': 'https://unkernel.dev',
 'convex': 'https://github.com/convex/convex-backend-skill/issues/64',
 'kimi': 'https://www.kimi.ai/news/kimi-for-science-program',
 'diseases': 'https://diseasescuredbyai.com/',
 'amd': 'https://devnull.land/amd-specific-llama-cpp',
}

def get(u):
    req = urllib.request.Request('https://r.jina.ai/' + u,
        headers={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read().decode('utf-8', 'replace')

for k, u in URLS.items():
    try:
        t = get(u)
        t = re.sub(r'\n{2,}', '\n', t)
        print("\n===== %s (%s)" % (k, u))
        print(t[:900])
    except Exception as e:
        print("\n===== %s FAILED: %s" % (k, e))
