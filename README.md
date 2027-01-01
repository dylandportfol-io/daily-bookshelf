# The Daily Bookshelf

A personalised, optically calm daily reading room curated for **Dylan** — hosted on GitHub Pages with **HTTP-200 link verification** and a **multi-week 👍 / 👎 feedback loop** built into both the cloud and local curators.

## What’s on the Shelf Each Day (5 Volumes)
**I. Deep Dives (3 heavier reads)**
1. **Agentic AI & Legal Engineering** — agent architecture, evals, security oversight, and hands-on legal engineering.
2. **In-House Legal Ops & Buying** — how corporate legal departments run, govern, buy, and maintain automated workflows.
3. **Regulatory & Contract Depth (rotating)** — UK construction law (Building Safety Regulator & JCT), data protection (UK Data Act / GDPR), AI governance (AIGP), and AML & sanctions.

**II. Lighter Reads (2 crisp reads)**
4. **UK & US Politics** — calm, empirical, non-partisan analysis.
5. **Manchester United** — tactical, deeply reported football writing.

## Zero-404 Daily Pipeline & Feedback Loop
- `scripts/fetch_candidates.py` — harvests recent articles from verified RSS/Atom feeds and performs a real HTTP GET check on every single URL, writing live-verified candidates to `data/candidates.json`.
- `scripts/sync_feedback.py` — reads Dylan's owner-authored `reader-feedback` GitHub Issues (ignoring all other users) and compiles all-time `publication_scores`, `author_scores`, 30-day `recent_votes`, and `pillar_notes` into `data/feedback.json`.
- `scripts/curate_edition.py` — runs daily in GitHub Actions (**06:45 UTC**), passing `data/feedback.json` and `data/candidates.json` to Gemini so tomorrow's and future weeks' editions actively learn from your ratings while staying strictly locked to HTTP-200 verified URLs.
- `.github/workflows/daily-bookshelf.yml` — scheduled daily cloud workflow (`06:45 UTC` + manual `workflow_dispatch`).
