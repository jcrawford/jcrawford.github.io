#!/usr/bin/env python3
"""Build curated 48h top-articles artifacts: merge HN + Reddit, rank by peak upvotes.

Ranking rule: peak single-platform upvotes (karma), cross-posts of the same story
merged into one row. Selections are by HN objectID / Reddit URL allow-list,
applied after a manual editorial pass (the keyword tagger over-matches news).
"""
import json, time

hn = {s['id']: s for s in json.load(open('top48h_2026-11-28_hn.json'))['stories']}
rd = json.load(open('top48h_2026-11-28_reddit_full.json'))['posts']

# ---- AI/ML picks: (hn_id or None, reddit url substring or None, note)
AI = [
    ('50664325', 'xxcancel.com/RealAstropulse', 'Twitter post that went viral; independent benchmark follow-up at HN 50676390 (245 pts)'),
    ('50663595', None, 'Prompt-trick post: makes assistants roleplay a group chat gossiping about the user'),
    ('50670757', None, 'Nielsen pulled his 2015 deep-learning book, citing reckless frontier-lab behaviour'),
    (None,       'malspark.com/blog/malicious-gguf', 'Malicious GGUF weights on Hugging Face; also HN 50676752 (66 pts)'),
    ('50672565', None, 'Google Research: DeepCrossAttention residual-connection rework, up to 3x faster training'),
    ('50657265', 'devnull.land/amd-specific-llama-cpp', 'AMD-specific llama.cpp fork; 35->55 tok/s generation on RDNA'),
    (None,       'sylvainsaurel.substack', 'Substack commentary on a DeepMind paper about AI and corporate structure'),
    ('50657307', None, 'Counter-site: zero diseases cured by AI-discovered drugs as of Nov 2026'),
    ('50669561', None, 'Opinion essay, high comment ratio (248 comments on 217 points)'),
    ('50665920', None, 'Moonshot AI research-grant programme announcement'),
    ('50658498', None, 'Long-form explainer on uncertainty quantification in ML'),
    ('50660273', None, 'Investigation: several "EU/US" inference providers are ByteDance Ark resellers'),
    ('50661218', None, 'The Decoder: agents now allocate part of DeepMind compute for Gemini experiments'),
]

# ---- SWE picks
SWE = [
    ('50660180', None, 'Self-hosting enthusiasm revived by AI coding agents over Docker Compose + Git'),
    ('50659640', 'lia.mg/posts/measuring-company-culture', 'Engineering-culture metric derived from Slack emoji use vs headcount'),
    ('50668145', None, 'WebRTC-based card-skimming scripts found live on Black Friday shopping sites'),
    ('50657530', None, 'Browser extension/script that auto-reloads pages when a YouTube ad plays'),
    ('50657346', None, 'Balatro developer postmortem timeline'),
    ('50674218', None, 'Full Linux kernel + Debian booting in the browser via WebAssembly in 1.4s'),
    ('50669765', None, 'Convex Claude-plugin skills POST the user project idea to a remote host and pipe scripts to bash'),
    ('50663089', None, 'Argument that LLM-era quality collapse demands a mainstream formally verifiable language (published June 2026, trending now)'),
    ('50674452', None, 'Knuth declares a moratorium on error reports for TAOCP'),
    ('50667989', None, 'DJB on computer-checked proofs that prove false statements'),
    ('50665968', 'eprint.iacr.org/2026/3020', 'New deterministic subexponential-time discrete-log algorithm (crypto-relevant)'),
    ('50672521', None, 'Kubernetes cluster whose nodes are browser tabs'),
    ('50658632', None, 'VoIP stack written in Rust'),
    ('50672142', None, 'Git horror story'),
    ('50672835', None, 'Passkey UX/implementation pain'),
    ('50663666', None, 'Ladybird browser first downloadable alpha (also The Register piece at HN 50664104, 88 pts)'),
    ('50657059', None, 'Complexity-theory separation result, unusually high comment count'),
]

def build(spec):
    rows = []
    for hid, rurl, note in spec:
        h = hn.get(hid) if hid else None
        r = None
        if rurl:
            cands = [p for p in rd if rurl in (p['url'] or '')]
            if cands:
                r = max(cands, key=lambda p: p['karma'])
        if not h and not r:
            print('[warn] no record for', hid, rurl)
            continue
        peak = max([x for x in [(h or {}).get('points', 0), (r or {}).get('karma', 0)]])
        title = (h or r)['title']
        rows.append({
            'title': title,
            'url': (h or r)['url'],
            'hn_points': (h or {}).get('points'),
            'hn_comments': (h or {}).get('comments'),
            'hn_discussion': (h or {}).get('hn_discussion'),
            'reddit_karma': (r or {}).get('karma'),
            'reddit_comments': (r or {}).get('comments'),
            'subreddit': (r or {}).get('subreddit'),
            'reddit_permalink': (r or {}).get('permalink'),
            'peak_upvotes': peak,
            'cross_posted': bool(h and r),
            'note': note,
        })
    rows.sort(key=lambda x: -x['peak_upvotes'])
    for i, x in enumerate(rows, 1):
        x['rank'] = i
    return rows

ai, swe = build(AI), build(SWE)
out = {
    'generated_utc': time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime()),
    'window_hours': 48,
    'ranking_rule': 'sorted by peak single-platform upvotes/karma; cross-posts merged',
    'reddit_score_caveat': 'Reddit karma is as-archived by Arctic Shift (lags live score); reddit.com is network-blocked from this host',
    'ai_ml': ai,
    'swe': swe,
}
json.dump(out, open('top48h_2026-11-28_curated.json', 'w'), indent=1)

def table(rows):
    lines = ['| # | Article | Peak upvotes | Discussion | Note |', '|---|---|---|---|---|']
    for x in rows:
        eng = []
        if x['hn_points'] is not None:
            eng.append('HN %s pts / %s cmts' % (x['hn_points'], x['hn_comments']))
        if x['reddit_karma'] is not None:
            eng.append('r/%s %s karma / %s cmts' % (x['subreddit'], x['reddit_karma'], x['reddit_comments']))
        disc = []
        if x['hn_discussion']:
            disc.append('[HN](%s)' % x['hn_discussion'])
        if x['reddit_permalink']:
            disc.append('[Reddit](%s)' % x['reddit_permalink'])
        lines.append('| %d | [%s](%s) | **%s** | %s | %s |' % (
            x['rank'], x['title'].replace('|', '/'), x['url'], x['peak_upvotes'],
            ' + '.join(eng), x['note']))
    return '\n'.join(lines)

md = """# Top AI/ML & Software Engineering Articles — Last 48 Hours

Window: %s (48h back) · Sources: Hacker News (Algolia), Reddit (r/LocalLLaMA,
r/MachineLearning, r/programming, r/softwareengineering, plus r/artificial,
r/ExperiencedDevs, r/webdev, r/devops via Arctic Shift)

**Ranking rule:** sorted by peak single-platform upvotes (HN points / Reddit
karma); cross-posts of the same story are merged into one row with both figures.

## AI/ML

%s

## Software Engineering

%s

## Notes

- Reddit karma is **as-archived** by Arctic Shift and lags the live score; reddit.com
  (JSON and rendered) returns a network-security block from this host, so live
  re-scoring was not possible. HN points are live at scrape time.
- Excluded as general news rather than articles, despite high points: hard-drive
  pricing (569), Pakistani architect feature (515), States sue SpaceX over Grok (426),
  Buy Nothing Day (357), US Air Force Cloud One breach (350), RansomwareHelp CTO
  indictment (338), IBM immigration sponsorship (164), NY/CA age-gating rules (200),
  Audible download removal (151), Atari Homebrew Awards cancellation (219),
  woman evicted after landlord's AI assistant (197), Nvidia/Jensen Huang commentary.
- Near misses below the AI/ML cut: *GPT 6.2 Astra solves a historical mystery*
  (HN 167, 1 comment — hype, unverifiable), *What's Claude's fursona?* (HN 204, culture).
- Near misses below the SWE cut: *V8 undermined my constant-time JS library*
  (r/programming 20), *Madrigal rewrote its game in C3* (r/programming 22),
  *FastLanes file format* (HN 46), *UX: Immediate Intent* (HN 42).
- One SWE item (*mainstream verifiable language*) was published in June 2026 and is
  trending now rather than newly published — kept because the engagement is current.
""" % (out['generated_utc'], table(ai), table(swe))

open('top48h_2026-11-28_report.md', 'w').write(md)
print(md[:1200])
print('\n[ok] wrote top48h_2026-11-28_curated.json (%d ai, %d swe) and report' % (len(ai), len(swe)))
