#!/usr/bin/env python3
"""Top articles last 48h across AI/ML, SWE, devtools.

Sources: HN (Algolia window query), Reddit (Arctic Shift archive).
Writes raw artifacts to scripts/top48h/ then prints compact digests.
Reproducible per research-scouting skill; stdlib only.
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "top48h")
os.makedirs(OUT, exist_ok=True)
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

NOW = int(time.time())
CUTOFF = NOW - 48 * 3600

TAG_PATTERNS = [
    ("AI/ML", re.compile(r"\b(llm|gpt|ai|a\.i\.|artificial.intelligence|machine.learning|deep"
                         r".learning|neural|agent|transformer|diffusion|openai|anthropic|claude"
                         r"|gemini|llama|mistral|deepseek|qwen|inference|dataset|benchmark|slop"
                         r"|copilot|chatbot|prompt|embedding|rag\b|fine.?tun|gpu|context.window"
                         r"|model.context|superintelligence|agi\b)", re.I)),
    ("SWE", re.compile(r"\b(programming|code|coding|compiler|debugg|refactor|monorepo|git\b|github"
                       r"|rust|golang|zig|scala|typescript|javascript|python|php|laravel|c\+\+|c#"
                       r"|database|sql|postgres|sqlite|distributed|concurrency|memory.safety|kernel"
                       r"|posix|api\b|http|browser|css|html|performance|unicode|protocol|algorithm"
                       r"|math|history.of|unix|observability|regression.test|security|vulnerab"
                       r"|exploit|cve\b|privacy|encryption|tls\b|cpu|arm\b|x86|simd|assembly|wasm"
                       r"|webassembly|sre|linux|bpf|systemd|freebsd|operating.system)", re.I)),
    ("DevTools", re.compile(r"\b(devtools|developer.?tools|ide\b|editor|vscode|cursor|jetbrains"
                            r"|neovim|zsh|bash|shell|terminal|devops|docker|kubernetes|k8s"
                            r"|terraform|cloudflare|vercel|netlify|aws\b|serverless|telemetry"
                            r"|logging|metrics|tracing|monitoring|build.system|package.manager"
                            r"|npm\b|pip\b|cargo\b|bundler|esbuild|vite\b|webpack|deploy"
                            r"|deployment|hosting|self.?host|ci\b|cd\b)", re.I)),
]


def fetch(url, timeout=45, retries=3, backoff=4):
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as e:  # noqa: BLE001
            last_err = e
            time.sleep(backoff * (attempt + 1))
    raise RuntimeError(f"fetch failed after {retries}: {url} -> {last_err}")


def tag(text):
    out = []
    for name, rx in TAG_PATTERNS:
        if rx.search(text):
            out.append(name)
    return out or ["Other"]


def make_post(sub, p):
    """Normalise an Arctic Shift post into the artifact record."""
    url = p.get("url") or ""
    return {
        "subreddit": sub,
        "title": p.get("title") or "",
        "url": url,
        "source": (urllib.parse.urlparse(url).netloc.lower().replace("www.", "")
                   if url else sub),
        "karma": p.get("score") or 0,
        "comments": p.get("num_comments") or 0,
        "ratio": p.get("upvote_ratio"),
        "created_utc": p.get("created_utc"),
        "created": (datetime.fromtimestamp(p["created_utc"], timezone.utc).isoformat()
                    if p.get("created_utc") else ""),
        "age_hours": round((NOW - (p.get("created_utc") or NOW)) / 3600, 1),
        "flair": p.get("link_flair_text") or "",
        "permalink": f"https://www.reddit.com{p.get('permalink') or ''}",
    }


def reddit_main():
    subs = ["LocalLLaMA", "MachineLearning", "programming",
            "softwareengineering", "devops"]
    out = {"scraped_at": datetime.now(timezone.utc).isoformat(),
           "window_hours": 48, "source": "arctic-shift.photon-reddit.com",
           "per_subreddit": {}, "count": 0, "posts": []}
    for sub in subs:
        api = ("https://arctic-shift.photon-reddit.com/api/posts/search"
               f"?subreddit={sub}&after={CUTOFF}&before={NOW}"
               "&sort=desc&sort_type=created_utc&limit=100")
        data = None
        for attempt in range(4):
            try:
                payload = json.loads(fetch(api, timeout=60))
                data = payload.get("data") or []
                break
            except Exception as e:  # noqa: BLE001
                print(f"  [warn] {sub} attempt {attempt + 1}: {e}")
                time.sleep(6)
        data = data or []
        link_posts = [p for p in data
                      if p.get("url") and not re.search(r"reddit\.com|redd\.it", p["url"])]
        text_top = [p for p in data
                    if (p.get("url") or "").startswith("https://www.reddit.com/")]
        text_top.sort(key=lambda p: p.get("score") or 0, reverse=True)
        out["per_subreddit"][sub] = {
            "fetched": len(data),
            "link_posts_48h": len(link_posts),
            "text_posts_saved": min(len(text_top), 3),
        }
        for p in link_posts:
            rec = make_post(sub, p)
            out["posts"].append(rec)
        for p in text_top[:3]:
            rec = make_post(sub, p)
            rec["is_text_post"] = True
            rec["selftext_head"] = (p.get("selftext") or "")[:400]
            out["posts"].append(rec)
    out["count"] = len(out["posts"])
    with open(os.path.join(OUT, "reddit_48h_links.json"), "w") as f:
        json.dump(out, f, indent=2)
    print(f"[ok] Reddit: {out['count']} posts saved")
    for sub, info in out["per_subreddit"].items():
        print(f"  {sub}: fetched={info['fetched']} links={info['link_posts_48h']}"
              f" text_saved={info['text_posts_saved']}")
    # digest: top 25 reddit records by karma
    ranked = sorted(out["posts"], key=lambda r: r["karma"], reverse=True)
    for r in ranked[:25]:
        flag = "TEXT" if r.get("is_text_post") else "link"
        print(f"{r['karma']:>5} {r['comments']:>4}c [{r['subreddit']}|{flag}] {r['title'][:76]}")
        print(f"      {r['url'][:108]}")
    return out


def hn_main():
    q = ("https://hn.algolia.com/api/v1/search?tags=story"
         f"&numericFilters=created_at_i%3E{CUTOFF},points%3E30&hitsPerPage=300")
    hits = json.loads(fetch(q))["hits"]
    out = {"generated_utc": datetime.now(timezone.utc).isoformat(),
           "window_hours": 48, "cutoff_epoch": CUTOFF, "min_points": 30,
           "total_stories": len(hits), "stories": []}
    for h in hits:
        url = h.get("url") or f"https://news.ycombinator.com/item?id={h['objectID']}"
        title = h.get("title") or ""
        story = {"id": str(h["objectID"]), "title": title,
                 "upvotes": h.get("points") or 0,
                 "comments": h.get("num_comments") or 0,
                 "posted_utc": h.get("created_at", ""),
                 "hn_discussion": f"https://news.ycombinator.com/item?id={h['objectID']}",
                 "tags": tag(title)}
        story["url"] = url
        story["source"] = (urllib.parse.urlparse(url).netloc.lower().replace("www.", "")
                           or "news.ycombinator.com")
        out["stories"].append(story)
    with open(os.path.join(OUT, "hn_48h_links.json"), "w") as f:
        json.dump(out, f, indent=2)
    print(f"[ok] HN: {len(hits)} stories >=30 pts in 48h")
    for s in out["stories"][:60]:
        t = ",".join(s["tags"])[:28]
        print(f"{s['upvotes']:>5} {s['comments']:>4}c [{t:28}] {s['title'][:82]}")
        print(f"      {s['url'][:110]}")
    return out


if __name__ == "__main__":
    hn_main()
    reddit_main()
