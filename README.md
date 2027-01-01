# The Daily Bookshelf

A personalised, optically calm daily reading room curated for **Dylan** — hosted on GitHub Pages with **HTTP-200 link verification** built into the pipeline so broken links never reach the shelf.

## What’s on the Shelf Each Day (5 Volumes)
**I. Deep Dives (3 heavier reads)**
1. **Agentic AI & Legal Engineering** — agent architecture, evals, security oversight, and hands-on legal engineering.
2. **In-House Legal Ops & Buying** — how corporate legal departments run, govern, buy, and maintain automated workflows.
3. **Regulatory & Contract Depth (rotating)** — UK construction law (Building Safety Regulator & JCT), data protection (UK Data Act / GDPR), AI governance (AIGP), and AML & sanctions.

**II. Lighter Reads (2 crisp reads)**
4. **UK & US Politics** — calm, empirical, non-partisan analysis.
5. **Manchester United** — tactical, deeply reported football writing.

## Zero-404 Daily Pipeline
- `scripts/fetch_candidates.py` — harvests recent articles from verified RSS/Atom feeds and performs a real HTTP GET check on every single URL, rejecting 404s, redirects to homepages, and error titles, then writes live-verified candidates to `data/candidates.json`.
- `scripts/curate_edition.py` — runs in GitHub Actions every morning at **06:45 UTC**. When a `GEMINI_API_KEY` repository secret is configured, it curates 5 fresh, non-repeating articles strictly from `data/candidates.json`, re-verifies HTTP 200 on every chosen URL, prepends the new edition to `data/editions.json`, and commits directly to `main` (triggering GitHub Pages automatically — even when your Mac is off).
- `.github/workflows/daily-bookshelf.yml` — scheduled daily workflow (`06:45 UTC` + manual `workflow_dispatch`).
