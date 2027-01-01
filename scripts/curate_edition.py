#!/usr/bin/env python3
"""Cloud daily curator for The Daily Bookshelf (GitHub Actions).

Reads profile.md, data/editions.json, HTTP-200-verified data/candidates.json,
and multi-week reader taste memory from data/feedback.json.
If GEMINI_API_KEY is configured as a GitHub Actions secret, asks Gemini to pick
5 personalised, non-repeating articles strictly from data/candidates.json, writes
bespoke `why_read` and `takeaways`, re-verifies HTTP 200 on every chosen URL, and
prepends the new edition to data/editions.json.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
PROFILE_PATH = ROOT / "profile.md"
EDITIONS_PATH = ROOT / "data" / "editions.json"
CANDIDATES_PATH = ROOT / "data" / "candidates.json"
FEEDBACK_PATH = ROOT / "data" / "feedback.json"

LONDON_TZ = ZoneInfo("Europe/London")

REQUIRED_PILLARS = {
    "agentic-legal-eng",
    "in-house-ops",
    "regulatory-contracts",
    "politics",
    "man-utd",
}

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
}

GEMINI_MODELS = ("gemini-2.5-pro", "gemini-2.5-flash")


class Redirect308Handler(urllib.request.HTTPRedirectHandler):
    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_301


OPENER = urllib.request.build_opener(Redirect308Handler)


def check_live_200(url: str) -> bool:
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with OPENER.open(req, timeout=10) as resp:
            return resp.status == 200
    except Exception:
        return False


def call_gemini(api_key: str, prompt: str) -> dict:
    body = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.4,
                "responseMimeType": "application/json",
            },
        }
    ).encode("utf-8")

    last_err: Exception | None = None
    for model in GEMINI_MODELS:
        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                result = json.loads(resp.read().decode("utf-8"))
            text = result["candidates"][0]["content"]["parts"][0]["text"]
            text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
            return json.loads(text)
        except Exception as exc:
            last_err = exc
            print(f"[warn] Model {model} failed: {exc}", file=sys.stderr)

    raise RuntimeError(f"All Gemini models failed: {last_err}")


def load_feedback_block() -> str:
    if not FEEDBACK_PATH.exists():
        return "No thumbs up/down feedback recorded yet."
    try:
        fb = json.loads(FEEDBACK_PATH.read_text(encoding="utf-8"))
    except Exception:
        return "No thumbs up/down feedback recorded yet."
    if not fb.get("total_votes"):
        return "No thumbs up/down feedback recorded yet."

    compact = {
        "total_votes": fb.get("total_votes", 0),
        "publication_scores": fb.get("publication_scores", {}),
        "author_scores": fb.get("author_scores", {}),
        "recent_votes_last_30_days": [
            {
                "vote": v.get("vote"),
                "title": v.get("title"),
                "publication": v.get("publication"),
                "author": v.get("author"),
                "pillar_key": v.get("pillar_key"),
                "note": v.get("note", ""),
                "edition_date": v.get("edition_date", ""),
            }
            for v in fb.get("recent_votes", [])[:40]
        ],
        "pillar_notes": fb.get("pillar_notes", {}),
    }
    return (
        "Actively use this multi-week feedback to calibrate today's selection and why_read framing:\n"
        "- Favour publications, authors, depth levels, and angles with positive `up` votes.\n"
        "- Actively deprioritise or avoid publications/authors/styles with `down` votes "
        "(avoid any publication with net <= -2 unless uniquely critical).\n"
        "- Directly heed every written note inside `pillar_notes` and `recent_votes_last_30_days`.\n"
        + json.dumps(compact, ensure_ascii=False, indent=2)
    )


def validate_new_edition(new_ed: dict, editions_data: dict, candidate_urls: set[str], today_iso: str) -> None:
    if new_ed.get("date") != today_iso:
        new_ed["date"] = today_iso
    articles = new_ed.get("articles")
    if not isinstance(articles, list) or len(articles) != 5:
        raise ValueError("Edition must contain exactly 5 articles.")

    existing_urls = {
        (art.get("url") or "").strip()
        for ed in editions_data.get("editions", [])
        for art in ed.get("articles", [])
    }

    seen_pillars = set()
    seen_urls = set()
    deep_count = 0
    light_count = 0

    for idx, art in enumerate(articles, start=1):
        url = (art.get("url") or "").strip()
        if url not in candidate_urls:
            raise ValueError(f"Article #{idx} URL is NOT in verified candidates.json: {url!r}")
        if url in existing_urls or url in seen_urls:
            raise ValueError(f"Article #{idx} URL is duplicated: {url!r}")
        if not check_live_200(url):
            raise ValueError(f"Article #{idx} URL failed live HTTP-200 check: {url!r}")
        seen_urls.add(url)
        seen_pillars.add(art.get("pillar_key"))
        if art.get("depth") == "Deep Dive":
            deep_count += 1
        elif art.get("depth") == "Light Read":
            light_count += 1
        else:
            raise ValueError(f"Article #{idx} invalid depth: {art.get('depth')!r}")
        takeaways = art.get("takeaways")
        if not isinstance(takeaways, list) or not (2 <= len(takeaways) <= 4):
            raise ValueError(f"Article #{idx} must have 2-4 takeaways.")

    if seen_pillars != REQUIRED_PILLARS:
        raise ValueError(f"Missing or duplicate pillar keys: {sorted(seen_pillars)}")
    if deep_count != 3 or light_count != 2:
        raise ValueError(f"Expected 3 Deep Dives and 2 Light Reads, got {deep_count}/{light_count}.")


def main() -> None:
    editions_data = json.loads(EDITIONS_PATH.read_text(encoding="utf-8"))
    candidates_data = json.loads(CANDIDATES_PATH.read_text(encoding="utf-8"))
    profile_text = PROFILE_PATH.read_text(encoding="utf-8")
    feedback_block = load_feedback_block()

    now_london = dt.datetime.now(LONDON_TZ)
    today_iso = now_london.strftime("%Y-%m-%d")
    display_date = now_london.strftime("%A, %-d %B %Y")

    if any(ed.get("date") == today_iso for ed in editions_data.get("editions", [])):
        print(f"Already published for {today_iso}; nothing to do.")
        return

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print(
            "GEMINI_API_KEY secret is not configured — candidates.json was refreshed "
            "with verified HTTP-200 articles, and cloud edition curation was skipped cleanly."
        )
        return

    candidates = candidates_data.get("candidates", [])
    candidate_urls = {c["url"].strip() for c in candidates if c.get("url")}
    recent_focuses = [
        ed.get("regulatory_focus", "")
        for ed in editions_data.get("editions", [])[:4]
        if ed.get("regulatory_focus")
    ]
    next_num = max((int(ed.get("edition_number", 0)) for ed in editions_data.get("editions", [])), default=0) + 1

    grouped: dict[str, list[dict]] = {}
    for c in candidates:
        grouped.setdefault(c["pillar_key"], []).append(c)

    prompt = f"""You are the thoughtful daily editor of "The Daily Bookshelf" for Dylan.

READER PROFILE:
{profile_text}

DYLAN'S READING FEEDBACK & MULTI-WEEK TASTE MEMORY:
{feedback_block}

TODAY:
- edition_number: {next_num}
- date: "{today_iso}"
- display_date: "{display_date}"
- Recent regulatory focuses to AVOID repeating immediately: {json.dumps(recent_focuses)}

STRICT RULE:
Select EXACTLY 5 articles — one from each pillar_key (`agentic-legal-eng`, `in-house-ops`, `regulatory-contracts`, `politics`, `man-utd`).
You MUST copy each article's exact `url` verbatim from the VERIFIED CANDIDATES list below. Never modify, shorten, or invent a URL.
Prioritise substantive, thoughtful, non-hype, non-partisan pieces matching Dylan's taste.
For `man-utd`, prefer tactical/analytical essays (e.g. Jonathan Wilson, Grace on Football, analytical Guardian/Busby Babe pieces) over quick match-news blurbs.
For `politics`, prefer calm institutional or empirical analysis (e.g. Institute for Government, NPR, BBC analysis, Silver Bulletin) over partisan hot takes.

VERIFIED CANDIDATES (all HTTP-200 checked):
{json.dumps(grouped, ensure_ascii=False, indent=2)}

Return ONLY valid JSON matching this exact shape:
{{
  "edition_number": {next_num},
  "date": "{today_iso}",
  "display_date": "{display_date}",
  "regulatory_focus": "<concise label matching the chosen regulatory-contracts article>",
  "editors_note": "<2-3 warm, thoughtful sentences tying today's 5 volumes together>",
  "articles": [
    {{
      "id": "ed{next_num}-1",
      "pillar": "Agentic AI & Legal Engineering",
      "pillar_key": "agentic-legal-eng",
      "depth": "Deep Dive",
      "spine_short_title": "<2-4 words>",
      "spine_color": "#234238",
      "title": "<exact title from candidate>",
      "author": "<author from candidate>",
      "publication": "<publication from candidate>",
      "published_date": "<published_date from candidate>",
      "read_time_mins": 10,
      "access": "<Open Access or Substack or Paywalled>",
      "url": "<EXACT verbatim URL from candidate>",
      "why_read": "<bespoke 2-3 sentences tailored directly to Dylan's legal engineering transition, AIGP, feedback history, or knowledge gaps>",
      "takeaways": ["<concrete takeaway 1>", "<concrete takeaway 2>", "<concrete takeaway 3>"]
    }},
    {{ "id": "ed{next_num}-2", "pillar": "In-House Legal Ops & Buying", "pillar_key": "in-house-ops", "depth": "Deep Dive", "spine_color": "#1F3247", ... }},
    {{ "id": "ed{next_num}-3", "pillar": "Regulatory & Contract Depth", "pillar_key": "regulatory-contracts", "depth": "Deep Dive", "spine_color": "#5A232D", ... }},
    {{ "id": "ed{next_num}-4", "pillar": "UK & US Politics", "pillar_key": "politics", "depth": "Light Read", "spine_color": "#8C5A2B", ... }},
    {{ "id": "ed{next_num}-5", "pillar": "Manchester United", "pillar_key": "man-utd", "depth": "Light Read", "spine_color": "#7A1E24", ... }}
  ]
}}
"""

    new_ed = call_gemini(api_key, prompt)
    validate_new_edition(new_ed, editions_data, candidate_urls, today_iso)

    editions_data["editions"].insert(0, new_ed)
    editions_data["last_updated"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    EDITIONS_PATH.write_text(json.dumps(editions_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Published Edition #{next_num} ({today_iso}) — {new_ed['regulatory_focus']}")


if __name__ == "__main__":
    main()
