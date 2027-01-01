#!/usr/bin/env python3
"""Compile Dylan's thumbs up/down reading feedback from GitHub Issues into data/feedback.json.

Security:
- Strictly filters issues to `creator == "dylandportfol-io"` and `user.login == "dylandportfol-io"`.
- Ignores pull requests and any issue lacking a valid `up`/`down` vote + `https://` URL.

Multi-week taste memory:
- Computes all-time `publication_scores` and `author_scores`.
- Keeps `recent_votes` from the last 30 days (up to 40 entries).
- Keeps `pillar_notes` grouped by `pillar_key` (up to 20 written notes per pillar).
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEEDBACK_PATH = ROOT / "data" / "feedback.json"

REPO = "dylandportfol-io/daily-bookshelf"
OWNER = "dylandportfol-io"
LABEL = "reader-feedback"


def fetch_owner_issues() -> list[dict]:
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "daily-bookshelf-bot",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    issues: list[dict] = []
    page = 1
    while page <= 5:
        url = (
            f"https://api.github.com/repos/{REPO}/issues"
            f"?labels={LABEL}&creator={OWNER}&state=all&per_page=100&page={page}"
        )
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                batch = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            print(f"[warn] Could not fetch feedback issues (page {page}): {exc}", file=sys.stderr)
            break
        if not isinstance(batch, list) or not batch:
            break
        issues.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return issues


def parse_issue_body(body: str) -> dict | None:
    if not body:
        return None

    m = re.search(r"<!--\s*FEEDBACK_JSON\s*(.*?)\s*FEEDBACK_JSON\s*-->", body, flags=re.S)
    if m:
        try:
            parsed = json.loads(m.group(1).strip())
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass

    # Fallback line parser for manual edits
    data: dict[str, str] = {}
    for line in body.splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        key = k.strip().lower()
        val = v.strip()
        if key in ("url", "vote", "note", "title", "author", "publication", "pillar", "pillar_key", "date"):
            data[key] = val
    return data if data else None


def tally(items: dict[str, dict[str, int]], key: str, vote: str) -> None:
    k = (key or "").strip()
    if not k:
        return
    entry = items.setdefault(k, {"up": 0, "down": 0, "net": 0})
    entry[vote] += 1
    entry["net"] = entry["up"] - entry["down"]


def main() -> None:
    raw_issues = fetch_owner_issues()

    # Keep only genuine owner-authored issues (no PRs, no outside users)
    owner_issues = [
        iss
        for iss in raw_issues
        if "pull_request" not in iss
        and (iss.get("user") or {}).get("login", "").lower() == OWNER.lower()
    ]

    # Sort ascending so the latest vote on any URL overrides earlier votes
    owner_issues.sort(key=lambda x: x.get("created_at") or "")

    latest_by_url: dict[str, dict] = {}
    for iss in owner_issues:
        parsed = parse_issue_body(iss.get("body") or "")
        if not parsed:
            continue
        url = str(parsed.get("url") or "").strip()
        vote = str(parsed.get("vote") or "").strip().lower()
        if vote not in ("up", "down") or not url.startswith("https://"):
            continue

        created_at = str(parsed.get("updated_at") or iss.get("created_at") or "")
        latest_by_url[url] = {
            "url": url,
            "vote": vote,
            "note": str(parsed.get("note") or "").strip()[:280],
            "title": str(parsed.get("title") or iss.get("title") or "").strip(),
            "author": str(parsed.get("author") or "").strip(),
            "publication": str(parsed.get("publication") or "").strip(),
            "pillar_key": str(parsed.get("pillar_key") or "").strip(),
            "pillar": str(parsed.get("pillar") or "").strip(),
            "edition_date": str(parsed.get("edition_date") or "").strip(),
            "updated_at": created_at,
            "issue_number": iss.get("number"),
        }

    all_votes = sorted(latest_by_url.values(), key=lambda v: v.get("updated_at") or "", reverse=True)

    cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    recent_votes = [v for v in all_votes if (v.get("updated_at") or "") >= cutoff][:40]

    publication_scores: dict[str, dict[str, int]] = {}
    author_scores: dict[str, dict[str, int]] = {}
    pillar_notes: dict[str, list[dict]] = {}

    for v in all_votes:
        tally(publication_scores, v.get("publication", ""), v["vote"])
        tally(author_scores, v.get("author", ""), v["vote"])
        if v.get("note"):
            pk = v.get("pillar_key") or "general"
            bucket = pillar_notes.setdefault(pk, [])
            if len(bucket) < 20:
                bucket.append(
                    {
                        "date": (v.get("updated_at") or "")[:10],
                        "vote": v["vote"],
                        "title": v.get("title", ""),
                        "publication": v.get("publication", ""),
                        "note": v["note"],
                    }
                )

    compiled = {
        "updated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "owner": OWNER,
        "total_votes": len(all_votes),
        "publication_scores": publication_scores,
        "author_scores": author_scores,
        "pillar_notes": pillar_notes,
        "recent_votes": recent_votes,
        "all_votes": all_votes,
    }

    FEEDBACK_PATH.parent.mkdir(parents=True, exist_ok=True)
    FEEDBACK_PATH.write_text(json.dumps(compiled, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Synced {len(all_votes)} reader-feedback vote(s) -> {FEEDBACK_PATH}")


if __name__ == "__main__":
    main()
