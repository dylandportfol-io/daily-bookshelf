# The Daily Bookshelf

A personalised, optically calm daily reading room curated for **Dylan** — hosted on GitHub Pages and refreshed every morning at **07:00 London time**.

## What’s on the Shelf Each Day (5 Volumes)
**I. Deep Dives (3 heavier reads)**
1. **Agentic AI & Legal Engineering** — agent architecture, evals, stress-testing workflows, and hands-on legal engineering.
2. **In-House Legal Ops & Buying** — how corporate legal departments run, procure, govern, and adopt automated workflows.
3. **Regulatory & Contract Depth (rotating)** — UK construction law (JCT 2024 & Building Safety), AI governance (AIGP), AML & sanctions, and data protection / cross-border transactions.

**II. Lighter Reads (2 crisp reads)**
4. **UK & US Politics** — calm, empirical, non-partisan analysis.
5. **Manchester United** — tactical, deeply reported football writing.

## Architecture
- `index.html`, `styles.css`, `app.js` — zero-build static web app with interactive cloth-bound book spines, three reading-room themes (`Paper`, `Sepia`, `Evening`), pillar filters, persistent read progress (`localStorage`), and a browsable past-editions archive.
- `data/editions.json` — full structured reading archive (latest edition first).
- `profile.md` — Dylan’s Reader Profile & Editorial Charter used by the daily morning curation automation.
