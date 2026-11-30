# 🪐 Top 10 Articles — Last 48h (AI/ML, Software Engineering, DevTools)

**Generated:** 2026-11-21 15:00 UTC · Window: 2026-11-19 15:00 → 2026-11-21 15:00 UTC
**Sources:** Hacker News (Algolia API, 112 stories ≥30 pts) + Reddit (Arctic Shift archive: r/LocalLLaMA, r/MachineLearning, r/programming, r/softwareengineering, r/devops — 74 posts)

**Ranking rule:** sorted by peak single-platform upvotes/karma, cross-posts of the same story merged into one row (secondary platform counts shown). All summaries verified against the actual page content (via r.jina.ai reader), not just titles.

| # | Title | Combined engagement | HN | Reddit | Source |
|---|-------|--------------------:|----|--------|--------|
| 1 | Inkling 2 Mini — Thinking Machines | ~1,641 | 1,147 pts / 217 c | 1,360 + 434 karma (HF releases) | thinkingmachines.ai |
| 2 | Frostbite: CPU architecture designed end-to-end by AI | 654 pts / 341 c | 654 | — | architectlabs.com |
| 3 | Claude solves two open problems in black-hole physics | 560 pts / 270 c | 560 | — | anthropic.com |
| 4 | Signal: Restricting AI agents from capturing data | 557 pts / 328 c | 557 | — | signal.org |
| 5 | Language Models Can Rewrite Their Own Weights | 443 pts / 128 c | 443 | — | arxiv.org |
| 6 | PostgreSQL 19 released | ~430 | 390 pts / 29 c | 73 karma (Pyrefly release unrelated; pg_repack 179 pts separate) | postgresql.org |
| 7 | We promoted developers into architects without informing them | ~497 | 505 pts / 281 c | — | manidoraisamy.com |
| 8 | If you stop writing code, you also get worse at reviewing it | ~573 | 365 pts / 176 c | 208 karma / 27 c | cekrem.github.io |
| 9 | "Fuck your AI safeguards" | 611 pts / 249 c | 611 | — | ounapuu.ee |
| 10 | DreamCoder: coding harness + IDE from the Mastering Emacs author | 247 pts / 99 c | 247 | — | masteringemacs.org |

---

## Detailed list

**1. [Introducing Inkling 2 Mini](https://thinkingmachines.ai/news/inkling-2-mini/)**
   • Source: thinkingmachines.ai
   • Engagement: **1,147 HN pts / 217 comments** + **~1,794 Reddit karma** across r/LocalLLaMA release threads (1,360 for the HF weights, 434 for the uncensored re-upload; GGUF quants + llama.cpp support also hit the sub)
   • Summary: Thinking Machines released Inkling 2 Mini, a looped transformer (middle layers run 3× per token) that tops every open-weights model under 100B total params on agentic-coding benchmarks like DeepSWE v1.1 (48.2%) while running fast enough for a laptop.

**2. [Frostbite: A new CPU architecture discovered, designed and verified by AI](https://architectlabs.com/blog/frostbite)**
   • Source: architectlabs.com
   • Engagement: **654 HN pts / 341 comments**
   • Summary: Architect Labs says its AI systems co-designed hardware and software to produce Frostbite, a general-purpose CPU with a novel instruction set built on interaction nets, outperforming human-made designs.

**3. [Fuck Your AI Safeguards](https://ounapuu.ee/posts/2026/11/19/unsafeguards/)**
   • Source: ounapuu.ee
   • Engagement: **611 HN pts / 249 comments**
   • Summary: A senior engineer recounts how Claude Code found and fixed a real security hole in his own product but got blocked by the platform's Cyber Verification Program safeguards, arguing the gates punish legitimate owners.

**4. [Claude solves two open problems in the physics of black holes](https://www.anthropic.com/research/claude-black-hole-physics)**
   • Source: anthropic.com
   • Engagement: **560 HN pts / 270 comments**
   • Summary: Anthropic reports Claude completed a 20-year-old unsolved black-hole calculation (a transition that persists without definite spacetime shape) and found the exact limit of a technique used to test quantum-gravity theories, with preprints published.

**5. [Restricting AI agents in mobile operating systems platforms from capturing data](https://signal.org/blog/protecting-your-privacy/)**
   • Source: signal.org
   • Engagement: **557 HN pts / 328 comments**
   • Summary: Signal is blocking OS-level AI assistants (iOS 27 and Android agentic systems) from capturing user Signal data in screenshots/memory, extending the screenshot-blocking approach it used against Windows Recall.

**6. [We promoted developers into architects without informing them](https://manidoraisamy.com/developer-to-architect.html)**
   • Source: manidoraisamy.com
   • Engagement: **505 HN pts / 281 comments**
   • Summary: A debugging session on a Google Forms addon revealed that vibe-coded logging had quietly captured user emails — a real-world case for the argument that companies need explicit architecture stewardship now that AI writes so much code.

**7. [Language Models Can Rewrite Their Own Weights](https://arxiv.org/abs/2611.21885)**
   • Source: arxiv.org
   • Engagement: **443 HN pts / 128 comments**
   • Summary: A paper describes "self-rewriting," where an open 27B model diagnoses its own failures and edits its own weights with no gradients or training run, gaining 6.6 points on unseen problems and repairing a damaged copy of itself to 80%+ accuracy.

**8. [If you stop writing code, you also get worse at reviewing it](https://cekrem.github.io/posts/if-you-stop-writing-code-you-also-get-worse-at-reviewing-it/)**
   • Source: cekrem.github.io
   • Engagement: **365 HN pts / 176 comments** + **208 Reddit karma / 27 comments** (r/programming)
   • Summary: Arguing that skill atrophy applies to code review too, the author contends developers who stop writing code lose the judgment to evaluate it — the anti-"architect who doesn't code" essay, landing at peak AI-harness anxiety.

**9. [PostgreSQL 19](https://www.postgresql.org/docs/release/19.0/)**
   • Source: postgresql.org
   • Engagement: **390 HN pts / 29 comments** (plus a related 179-pt HN thread on the built-in pg_repack / Snowflake engineering writeup)
   • Summary: PostgreSQL 19 ships a native REPACK command (with CONCURRENTLY variants for non-blocking bloat cleanup), the pg_plan_advice extension for planner control, and more; released 2026-11-19.

**10. [DreamCoder: Coding harness and IDE from the author of Mastering Emacs](https://www.masteringemacs.org/article/announcing-dreamcoder)**
   • Source: masteringemacs.org
   • Engagement: **247 HN pts / 99 comments**
   • Summary: Mickey Petersen (Mastering Emacs) announced DreamCoder, a new coding harness/IDE aimed at agentic workflows, notable for the author's long-standing Emacs philosophy meeting the AI-coding-harness wave.

---

## Excluded as out of scope (general news / math / non-article)

The task asked for AI/ML, software engineering, and developer-tool **articles**. These scored higher by raw HN points but are general news, off-domain, or non-article posts — excluded per the ranking rules, flagged here so nothing is silently dropped:

- **GRH proof saga** — "Levent Alpöge claims proof of the Generalized Riemann Hypothesis" (2,757 pts / 1,933 c), the Masullo announcement (2,257 / 1,066), Terry Tao's Navier–Stokes/GRH post (490), Scott Aaronson's take (320), "Re: Riemann" (205): mathematics, not AI/ML/SWE, though the Aaronson post brushes AI.
- **Anthropic's Nasdaq debut** (1,135 / 2,310) and Nasdaq sell-off follow-ups (400 / 719): financial news.
- **Pancreatic cancer halted by virus injection** (879): medical news.
- **"I'll never buy Framework hardware again"** (804 / 598): consumer-hardware complaint, not dev tools.
- **UK/Apple secret encryption order** (690): policy news.
- **"If you can't explain something in simple terms"** (673): 2017 repost, excluded by the 48h publish rule.
- **Carnival Cruises sulphur oxide** (535, 2019 repost) and **The 98% Slot Machine** (341): general essay/non-tech.
- **Google vs GrapheneOS** (499): Mastodon statement post, not an article.
- **OpenSSL EVP_EncodeBlock() CVE-2026-121481 (CVSS 9.8)** (367 / 340): a GitHub pull request, not a published article.
- **Mozilla: no non-WebKit browsers on iOS** (363): adjacent advocacy/policy — near-miss for SWE, could swap in at #9 if you prefer it over DreamCoder.
- **Reddit AI-moderation drama** ("I can tell you wrote this yourself," 421 / 410; ICLR AI-generated reviews, 88 karma): flagged as near-miss; the bearblog essay is a personal anecdote, the ICLR item a text post.
- **Slopstrap** (389 / 69): a parody/joke CSS framework site — fun, but not a substantive article.
- **r/LocalLLaMA Tencent Hy4 AMA** (272 karma / 404 c): Reddit text post, not an article.

## Near-misses (just below the cut)

- [Why there are still no non-WebKit browsers on iOS](https://blog.mozilla.org/en/mozilla/internet-policy/apple-ios-browser-engine-rules/) — 363 pts / 216 c
- [Gemini 4 Neon is the new #1 on the Models Engineering Index](https://git-aarvin.github.io/mei/) — 371 pts / 243 c (community benchmark page, borderline "article")
- [Pete Warden on local AI, open models, voice interfaces, the future of hardware](https://thedataexchange.media/pete-warden-moonshine/) — 270 pts / 248 c
- [Postgres 19 Repack: Faster, Built-In Table Bloat Cleanup](https://www.snowflake.com/en/blog/engineering/postgres-19-repack-table-bloat/) — 179 pts / 50 c (already folded into the Postgres 19 row)
- [Airbnb handles 80,000 chats a day with Alibaba's open-weight Qwen](https://maccus.fr/en/chinese-ai-models-house-report/) — 157 karma / r/LocalLLaMA
