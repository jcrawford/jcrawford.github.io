#!/usr/bin/env python3
"""Round 2 verification: GitHub API for JS-walled repos + r.jina.ai for the rest."""
import json, urllib.request, re

UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'}

def api(u):
    req = urllib.request.Request(u, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())

for num in (601, 64):
    repo = 'p-e-w/heretic' if num == 601 else 'convex/convex-backend-skill'
    try:
        d = api('https://api.github.com/repos/%s/issues/%d' % (repo, num))
        print("\n===== GH %s#%d: %s" % (repo, num, d['title']))
        print("state=%s comments=%d" % (d['state'], d['comments']))
        print((d.get('body') or '')[:800])
    except Exception as e:
        print("\n===== GH %s#%d FAILED %s" % (repo, num, e))

def jina(u):
    req = urllib.request.Request('https://r.jina.ai/' + u, headers=UA)
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read().decode('utf-8', 'replace')

for k, u in {
    'sabotage_bench': 'https://xinyadu.github.io/blog/claude-code-sabotage.html',
    'deepmind_collapse': 'https://sylvainsaurel.substack.com/p/google-deepmind-just-described-the',
    'formally_verifiable': 'https://blainehansen.me/post/mainstream-verifiable-language/',
}.items():
    try:
        t = re.sub(r'\n{2,}', '\n', jina(u))
        print("\n===== %s (%s)" % (k, u))
        print(t[:800])
    except Exception as e:
        print("\n===== %s FAILED %s" % (k, e))
