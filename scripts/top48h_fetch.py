#!/usr/bin/env python3
"""Top articles in a rolling 48h window across HN + Reddit + Lobsters.

Ranking rule (per research-scouting skill): rank by peak single-platform
upvotes/karma; cross-posts of the same story merged into one cluster.

    python3 scripts/top48h_fetch.py --hours 48

Outputs (in cwd):
  <prefix>_links.json      all fetched items (per-platform raw) + merged clusters
Prints the top-N cluster table for the manual editorial pass.
Tags are RECALL-ONLY (word-boundary regex); curation happens by id afterwards.
"""
import argparse
import json
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse

HDRS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"}
SUBS = ["LocalLLaMA", "MachineLearning", "programming", "softwareengineering",
        "webdev", "devops", "rust", "golang"]
REDDIT_HOSTED = ("reddit.com", "redd.it", "i.redd.it", "v.redd.it")

TAG_PATTERNS = {
    "AI/ML": r"\b(ai|llms?|gpt|openai|anthropic|claude|gemini|mistral|llama|deepseek|qwen|"
             r"model|models|agent|agents|agentic|transformer|diffusion|inference|embeddings?|rag|"
             r"mcp|copilot|cursor|vibe|chatgpt|prompt|dataset|benchmark|hugging|pytorch|"
             r"quantiz\w*|world model|asr|fine-?tun\w*|neural|vision|robot\w*|speech|video gen)\b",
    "SWE": r"\b(rust|golang|python|javascript|typescript|compiler|kernel|linux|database|"
            r"postgres\w*|sqlite|git|refactor\w*|codebase|software engineering|debugging|"
            r"programming|framework|testing|wasm|webassembly|concurrency|distributed|"
            r"architecture|kubernetes|docker|sql|cve-\d+|memory safety|garbage collector|"
            r"regex|unicode|profil\w+|monorepo|build system|language server|lsp|frontend|"
            r"backend|http|performance|static analysis|formal verification|c\+\+|zig)\b",
    "DevTools": r"\b(dev ?tools?|cli|editor|ide|vim|neovim|emacs|vs ?code|vscode|terminal|shell|"
                r"tmux|debugger|linter|formatter|package manager|npm|bun|deno|ci/cd|"
                r"github actions|self-hosted|open source|toolchain|gdb|playwright|code review|"
                r"text editor|extension|sdk|api gateway)\b",
}


def get_json(url, tries=3, timeout=30, headers=HDRS):
    last = None
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except Exception as e:
            last = e
            time.sleep(2 + 2 * a)
    raise RuntimeError(f"GET failed {url}: {last}")


def dom(url):
    if not url:
        return ""
    h = urlparse(url).netloc.lower()
    return h[4:] if h.startswith("www.") else h


def tags_for(title, url=""):
    blob = f"{title} {url}".lower()
    return [n for n, p in TAG_PATTERNS.items() if re.search(p, blob)]


def norm_url(u):
    u = (u or "").split("#")[0].rstrip("/").lower()
    return u


def norm_title(t):
    t = (t or "").lower()
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def fetch_hn(cutoff, min_points=30, limit=300):
    # empty query= keeps points ordering (skill: /search + numericFilters)
    filt = urllib.parse.quote(f"created_at_i>{cutoff},points>{min_points}", safe="")
    data = get_json(
        f"https://hn.algolia.com/api/v1/search?tags=story&numericFilters={filt}"
        f"&hitsPerPage={limit}", headers={"User-Agent": "top48h/1.0"})
    out = []
    for h in data.get("hits", []):
        url = h.get("url") or ""
        if not url:
            continue  # Ask HN / text-only posts have no article URL
        out.append({
            "platform": "hn", "id": str(h["objectID"]),
            "title": (h.get("title") or "").strip(), "url": url, "source": dom(url),
            "engagement": h.get("points") or 0, "comments": h.get("num_comments") or 0,
            "created": h.get("created_at"),
            "link": f"https://news.ycombinator.com/item?id={h['objectID']}",
            "tags": tags_for(h.get("title") or "", url),
        })
    return out


def fetch_reddit(cutoff, now, max_pages=3, limit=100):
    out, per_sub = [], {}
    for sub in SUBS:
        posts, before = {}, now
        for _ in range(max_pages):
            u = (f"https://arctic-shift.photon-reddit.com/api/posts/search"
                 f"?subreddit={sub}&after={cutoff}&before={before}"
                 f"&sort=desc&sort_type=created_utc&limit={limit}")
            try:
                data = get_json(u, tries=3).get("data", [])
            except Exception as e:
                print(f"[warn] reddit {sub}: {e}")
                break
            if not data:
                break
            for p in data:
                posts[p["id"]] = p
            if len(data) < limit:
                break
            before = min(int(p2["created_utc"]) for p2 in data) - 1
            time.sleep(1.5)
        per_sub[sub] = len(posts)
        for p in posts.values():
            url = p.get("url") or ""
            if p.get("is_self") or not url:
                continue
            if any(h in url for h in REDDIT_HOSTED):
                continue
            title = (p.get("title") or "").strip()
            out.append({
                "platform": "reddit", "id": p["id"], "subreddit": sub,
                "title": title, "url": url, "source": dom(url),
                "engagement": p.get("score") or 0, "comments": p.get("num_comments") or 0,
                "ratio": p.get("upvote_ratio"), "created": datetime.fromtimestamp(
                    int(p.get("created_utc") or 0), tz=timezone.utc).isoformat(timespec="seconds"),
                "link": "https://reddit.com" + (p.get("permalink") or ""),
                "flair": p.get("link_flair_text"), "tags": tags_for(title, url),
            })
    return out, per_sub


def fetch_lobsters(cutoff_dt, pages=2):
    out = []
    for page in range(1, pages + 1):
        try:
            data = get_json(f"https://lobste.rs/hottest.json?page={page}", tries=2)
        except Exception as e:
            print(f"[warn] lobsters page {page}: {e}")
            break
        items = data if isinstance(data, list) else data.get("data", [])
        if not items:
            break
        for it in items:
            url = it.get("url") or ""
            if not url:
                continue
            title = (it.get("title") or "").strip()
            out.append({
                "platform": "lobsters", "id": it.get("short_id"), "title": title,
                "url": url, "source": dom(url), "engagement": it.get("score") or 0,
                "comments": it.get("comment_count") or 0, "created": it.get("created_at"),
                "link": f"https://lobste.rs/s/{it.get('short_id')}",
                "tags": tags_for(title, url),
            })
    return out


def cluster(items):
    clusters, by_url, by_title = [], {}, {}
    for it in sorted(items, key=lambda x: -x["engagement"]):
        nk, tk = norm_url(it["url"]), norm_title(it["title"])
        c = by_url.get(nk) or by_title.get(tk)
        if c:
            c["members"].append(it)
            c["platforms"][it["platform"]] = max(c["platforms"].get(it["platform"], 0),
                                                 it["engagement"])
        else:
            c = {"title": it["title"], "url": it["url"], "source": it["source"],
                 "platforms": {it["platform"]: it["engagement"]},
                 "peak": it["engagement"], "primary_platform": it["platform"],
                 "members": [it], "tags": it["tags"]}
            clusters.append(c)
            by_url.setdefault(nk, c)
            by_title.setdefault(tk, c)
    # peak = max single-platform engagement; primary platform = the member with it
    for c in clusters:
        top = max(c["members"], key=lambda m: m["engagement"])
        c["peak"] = top["engagement"]
        c["primary_platform"] = top["platform"]
        c["members"].sort(key=lambda m: -m["engagement"])
    clusters.sort(key=lambda c: -c["peak"])
    return clusters


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hours", type=int, default=48)
    ap.add_argument("--min-points", type=int, default=30)
    ap.add_argument("--reddit-floor", type=int, default=10)
    ap.add_argument("--out-prefix", default=None)
    ap.add_argument("--show", type=int, default=120)
    args = ap.parse_args()

    now = int(time.time())
    cutoff = now - args.hours * 3600
    prefix = args.out_prefix or f"top48h_{datetime.now(timezone.utc):%Y-%m-%d}"

    hn = fetch_hn(cutoff, args.min_points)
    print(f"[ok] HN: {len(hn)} stories with article URLs, >{args.min_points} pts")
    reddit, per_sub = fetch_reddit(cutoff, now)
    reddit = [r for r in reddit if r["engagement"] >= args.reddit_floor]
    print(f"[ok] Reddit: {len(reddit)} link posts >= {args.reddit_floor} karma; "
          f"per_sub={per_sub}")
    lob = fetch_lobsters(datetime.fromtimestamp(cutoff, tz=timezone.utc))
    print(f"[ok] Lobsters: {len(lob)} stories")

    items = hn + reddit + lob
    clusters = cluster(items)

    meta = {
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "window_hours": args.hours,
        "cutoff_utc": datetime.fromtimestamp(cutoff, tz=timezone.utc).isoformat(timespec="seconds"),
        "min_points_hn": args.min_points,
        "reddit_floor": args.reddit_floor,
        "counts": {"hn": len(hn), "reddit": len(reddit), "lobsters": len(lob)},
        "reddit_per_subreddit": per_sub,
        "total_items": len(items),
        "clusters": len(clusters),
    }
    json.dump({**meta, "hn_raw": hn, "reddit_raw": reddit, "lobsters_raw": lob,
               "ranked": clusters}, open(f"{prefix}_links.json", "w"),
              indent=2, ensure_ascii=False)
    print(f"[ok] {len(items)} items, {len(clusters)} clusters -> {prefix}_links.json\n")

    print(f"=== TOP {args.show} CLUSTERS (rank by peak single-platform upvotes) ===")
    for i, c in enumerate(clusters[:args.show], 1):
        plats = " / ".join(f"{k}:{v}" for k, v in sorted(c["platforms"].items(),
                                                         key=lambda kv: -kv[1]))
        mem = next(m for m in c["members"] if m["engagement"] == c["peak"])
        age_h = ""
        try:
            t = mem.get("created") or ""
            dt = datetime.fromisoformat(t.replace("Z", "+00:00"))
            age_h = f" ~{(now * 1.0 - dt.timestamp()) / 3600:.0f}h"
        except Exception:
            pass
        flag = ""
        d = (c["source"] or "").lower()
        if "github.com" in d or "gist.github" in d:
            flag = " [REPO]"
        if "twitter.com" in d or "x.com" in d or "threads.net" in d:
            flag = " [SOCIAL]"
        if any(img in d for img in ("imgur", "youtube", "youtu.be", "medium.com")):
            flag += " [MEDIA]"
        t = c["title"].replace("|", r"\|")[:95]
        cm = mem.get("comments", 0)
        print(f"{i:3d}. [{c['peak']:>5}] {plats:<22} cmts:{cm:<4}{age_h:<5} "
              f"{','.join(c['tags']) or '-':<18}{flag:<9} "
              f"{(c['source'] or '?')[:30]:<30} {t}")


if __name__ == "__main__":
    main()
