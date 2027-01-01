#!/usr/bin/env python3
"""Harvest recent articles from verified RSS/Atom feeds and HTTP-200 check every URL.

Writes structured, deduplicated, live-verified candidates to data/candidates.json
so neither the cloud GitHub Actions curator nor the local scheduled automation
can ever publish a hallucinated or 404 link.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import html
import json
import os
import re
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
EDITIONS_PATH = ROOT / "data" / "editions.json"
CANDIDATES_PATH = ROOT / "data" / "candidates.json"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-GB,en;q=0.9",
}

BAD_TITLE_MARKERS = (
    "404 not found",
    "page not found",
    "404 - ",
    "error 404",
    "not found |",
    "just a moment...",
    "access denied",
)

FEEDS = [
    # 1. Agentic AI & Legal Engineering
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Legal Engineering 101",
        "default_author": "Elly Meenan",
        "access": "Substack",
        "url": "https://legalengineering101.substack.com/feed",
        "limit": 6,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Google DeepMind",
        "default_author": "Google DeepMind",
        "access": "Open Access",
        "url": "https://deepmind.google/blog/rss.xml",
        "limit": 6,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Microsoft AI",
        "default_author": "Microsoft AI",
        "access": "Open Access",
        "url": "https://microsoft.ai/feed/",
        "limit": 5,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Simon Willison",
        "default_author": "Simon Willison",
        "access": "Open Access",
        "url": "https://simonwillison.net/atom/everything/",
        "limit": 6,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Eugene Yan",
        "default_author": "Eugene Yan",
        "access": "Open Access",
        "url": "https://eugeneyan.com/rss/",
        "limit": 5,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Hamel Husain",
        "default_author": "Hamel Husain",
        "access": "Open Access",
        "url": "https://hamel.dev/index.xml",
        "limit": 5,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "Interconnects",
        "default_author": "Nathan Lambert",
        "access": "Substack",
        "url": "https://www.interconnects.ai/feed",
        "limit": 5,
    },
    {
        "pillar_key": "agentic-legal-eng",
        "sub_regime": "",
        "publication": "One Useful Thing",
        "default_author": "Ethan Mollick",
        "access": "Substack",
        "url": "https://www.oneusefulthing.org/feed",
        "limit": 4,
    },
    # 2. In-House Legal Ops & Buying
    {
        "pillar_key": "in-house-ops",
        "sub_regime": "",
        "publication": "Artificial Lawyer",
        "default_author": "Artificial Lawyer",
        "access": "Open Access",
        "url": "https://www.artificiallawyer.com/feed/",
        "limit": 6,
    },
    {
        "pillar_key": "in-house-ops",
        "sub_regime": "",
        "publication": "Ten Things You Need to Know",
        "default_author": "Sterling Miller",
        "access": "Open Access",
        "url": "https://sterlingmiller2014.wordpress.com/feed/",
        "limit": 6,
    },
    {
        "pillar_key": "in-house-ops",
        "sub_regime": "",
        "publication": "ContractNerds",
        "default_author": "ContractNerds",
        "access": "Open Access",
        "url": "https://contractnerds.com/feed/",
        "limit": 5,
    },
    {
        "pillar_key": "in-house-ops",
        "sub_regime": "",
        "publication": "LawSites",
        "default_author": "Bob Ambrogi",
        "access": "Open Access",
        "url": "https://www.lawnext.com/feed",
        "limit": 6,
    },
    # 3. Regulatory & Contract Depth (Rotating)
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "UK Construction — Building Safety & Regs",
        "publication": "GOV.UK Building Safety Regulator",
        "default_author": "Building Safety Regulator",
        "access": "Open Access",
        "url": "https://www.gov.uk/government/organisations/building-safety-regulator.atom",
        "limit": 5,
    },
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "UK Construction — Building Safety & Regs",
        "publication": "GOV.UK MHCLG",
        "default_author": "GOV.UK",
        "access": "Open Access",
        "url": "https://www.gov.uk/search/news-and-communications.atom?keywords=building+regulations",
        "limit": 5,
    },
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "UK Construction — JCT & Building Safety",
        "publication": "Construction Management",
        "default_author": "Construction Management",
        "access": "Open Access",
        "url": "https://constructionmanagement.co.uk/feed/",
        "limit": 6,
    },
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "AML & Sanctions",
        "publication": "EU Sanctions",
        "default_author": "Maya Lester KC",
        "access": "Open Access",
        "url": "https://www.europeansanctions.com/feed/",
        "limit": 6,
    },
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "Data Protection & GDPR",
        "publication": "EDPB",
        "default_author": "European Data Protection Board",
        "access": "Open Access",
        "url": "https://www.edpb.europa.eu/feed/news_en",
        "limit": 6,
    },
    {
        "pillar_key": "regulatory-contracts",
        "sub_regime": "AI Governance & Regulation",
        "publication": "GOV.UK DSIT",
        "default_author": "DSIT",
        "access": "Open Access",
        "url": "https://www.gov.uk/government/organisations/department-for-science-innovation-and-technology.atom",
        "limit": 5,
    },
    # 4. UK & US Politics (Balanced / Analytical)
    {
        "pillar_key": "politics",
        "sub_regime": "UK Politics",
        "publication": "Institute for Government",
        "default_author": "Institute for Government",
        "access": "Open Access",
        "url": "https://www.instituteforgovernment.org.uk/rss.xml",
        "limit": 6,
    },
    {
        "pillar_key": "politics",
        "sub_regime": "UK Politics",
        "publication": "BBC News Politics",
        "default_author": "BBC News",
        "access": "Open Access",
        "url": "https://feeds.bbci.co.uk/news/politics/rss.xml",
        "limit": 5,
    },
    {
        "pillar_key": "politics",
        "sub_regime": "US Politics",
        "publication": "NPR Politics",
        "default_author": "NPR",
        "access": "Open Access",
        "url": "https://feeds.npr.org/1014/rss.xml",
        "limit": 5,
    },
    {
        "pillar_key": "politics",
        "sub_regime": "US Politics",
        "publication": "Silver Bulletin",
        "default_author": "Nate Silver",
        "access": "Substack",
        "url": "https://www.natesilver.net/feed",
        "limit": 4,
    },
    {
        "pillar_key": "politics",
        "sub_regime": "US Politics",
        "publication": "Politico",
        "default_author": "Politico",
        "access": "Open Access",
        "url": "https://rss.politico.com/politics-news.xml",
        "limit": 4,
    },
    # 5. Manchester United
    {
        "pillar_key": "man-utd",
        "sub_regime": "",
        "publication": "Wilson's World (Substack)",
        "default_author": "Jonathan Wilson",
        "access": "Substack",
        "url": "https://jonawils.substack.com/feed",
        "limit": 5,
    },
    {
        "pillar_key": "man-utd",
        "sub_regime": "",
        "publication": "The Guardian",
        "default_author": "The Guardian Sport",
        "access": "Open Access",
        "url": "https://www.theguardian.com/football/manchester-united/rss",
        "limit": 6,
    },
    {
        "pillar_key": "man-utd",
        "sub_regime": "",
        "publication": "Grace on Football",
        "default_author": "Grace Robertson",
        "access": "Substack",
        "url": "https://graceonfootball.substack.com/feed",
        "limit": 5,
    },
    {
        "pillar_key": "man-utd",
        "sub_regime": "",
        "publication": "The Busby Babe",
        "default_author": "The Busby Babe",
        "access": "Open Access",
        "url": "https://thebusbybabe.sbnation.com/rss/index.xml",
        "limit": 5,
    },
]


class Redirect308Handler(urllib.request.HTTPRedirectHandler):
    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_301


OPENER = urllib.request.build_opener(Redirect308Handler)


def strip_html(raw: str, max_len: int = 420) -> str:
    if not raw:
        return ""
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        text = text[: max_len - 1].rsplit(" ", 1)[0] + "…"
    return text


def local_tag(tag: str) -> str:
    return tag.split("}", 1)[-1].lower() if "}" in tag else tag.lower()


def child_text(elem: ET.Element, *names: str) -> str:
    wanted = {n.lower() for n in names}
    for ch in elem:
        if local_tag(ch.tag) in wanted:
            if ch.text and ch.text.strip():
                return ch.text.strip()
            # Handle Atom author <name>
            for sub in ch:
                if local_tag(sub.tag) == "name" and sub.text and sub.text.strip():
                    return sub.text.strip()
    return ""


def extract_link(elem: ET.Element) -> str:
    for ch in elem:
        if local_tag(ch.tag) == "link":
            href = ch.attrib.get("href", "").strip()
            rel = ch.attrib.get("rel", "alternate").strip().lower()
            if href and rel in ("alternate", ""):
                return href
            if ch.text and ch.text.strip().startswith("http"):
                return ch.text.strip()
    # Fallback to any link href or guid if http
    for ch in elem:
        if local_tag(ch.tag) == "link" and ch.attrib.get("href", "").startswith("http"):
            return ch.attrib["href"].strip()
    guid = child_text(elem, "guid")
    if guid.startswith("http"):
        return guid
    return ""


def format_pub_date(raw: str) -> str:
    if not raw:
        return ""
    raw = raw.strip()
    try:
        parsed = parsedate_to_datetime(raw)
        return parsed.strftime("%-d %B %Y")
    except Exception:
        pass
    try:
        iso = raw.replace("Z", "+00:00")
        parsed = dt.datetime.fromisoformat(iso)
        return parsed.strftime("%-d %B %Y")
    except Exception:
        return raw[:10] if len(raw) >= 10 else raw


def parse_feed(feed_cfg: dict) -> list[dict]:
    req = urllib.request.Request(feed_cfg["url"], headers=HEADERS)
    try:
        with OPENER.open(req, timeout=12) as resp:
            if resp.status != 200:
                print(f"[warn] Feed HTTP {resp.status}: {feed_cfg['publication']}", file=sys.stderr)
                return []
            xml_bytes = resp.read()
    except Exception as exc:
        print(f"[warn] Feed error ({feed_cfg['publication']}): {exc}", file=sys.stderr)
        return []

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        print(f"[warn] Feed XML parse error ({feed_cfg['publication']}): {exc}", file=sys.stderr)
        return []

    entries = [el for el in root.iter() if local_tag(el.tag) in ("item", "entry")]
    out = []
    for entry in entries[: feed_cfg.get("limit", 5)]:
        title = strip_html(child_text(entry, "title"), max_len=200)
        url = extract_link(entry)
        if not title or not url.startswith("http"):
            continue
        author = strip_html(child_text(entry, "creator", "author"), max_len=80) or feed_cfg["default_author"]
        raw_date = child_text(entry, "pubDate", "published", "updated", "date")
        excerpt = strip_html(
            child_text(entry, "description", "summary", "encoded", "content"),
            max_len=420,
        )
        out.append(
            {
                "pillar_key": feed_cfg["pillar_key"],
                "sub_regime": feed_cfg["sub_regime"],
                "title": title,
                "url": url,
                "author": author,
                "publication": feed_cfg["publication"],
                "published_date": format_pub_date(raw_date),
                "access": feed_cfg["access"],
                "excerpt": excerpt,
            }
        )
    return out


def verify_item(item: dict) -> dict | None:
    req = urllib.request.Request(item["url"], headers=HEADERS)
    try:
        with OPENER.open(req, timeout=10) as resp:
            status = resp.status
            final_url = resp.geturl()
            chunk = resp.read(16384).decode("utf-8", "ignore")
    except Exception:
        return None

    if status != 200:
        return None
    if not final_url.startswith("https://"):
        return None
    parsed = urlparse(final_url)
    if not parsed.netloc or parsed.path in ("", "/"):
        return None

    m = re.search(r"<title[^>]*>(.*?)</title>", chunk, flags=re.S | re.I)
    page_title = strip_html(m.group(1), max_len=200).lower() if m else ""
    if any(marker in page_title for marker in BAD_TITLE_MARKERS):
        return None

    verified = dict(item)
    verified["url"] = final_url
    verified["http_status"] = 200
    return verified


def load_existing_urls() -> set[str]:
    if not EDITIONS_PATH.exists():
        return set()
    try:
        data = json.loads(EDITIONS_PATH.read_text(encoding="utf-8"))
        urls = set()
        for ed in data.get("editions", []):
            for art in ed.get("articles", []):
                if art.get("url"):
                    urls.add(art["url"].strip())
        return urls
    except Exception:
        return set()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--include-existing", action="store_true", help="Do not filter out URLs already in data/editions.json")
    parser.add_argument("--output", default=str(CANDIDATES_PATH), help="Output JSON path")
    args = parser.parse_args()

    existing_urls = set() if args.include_existing else load_existing_urls()

    raw_items: list[dict] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for items in pool.map(parse_feed, FEEDS):
            raw_items.extend(items)

    # Deduplicate before HTTP checks
    seen_urls = set(existing_urls)
    deduped: list[dict] = []
    for item in raw_items:
        u = item["url"].strip()
        if u in seen_urls:
            continue
        seen_urls.add(u)
        deduped.append(item)

    verified: list[dict] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for result in pool.map(verify_item, deduped):
            if result is not None:
                verified.append(result)

    # Deduplicate again on final resolved URL
    final_seen = set(existing_urls)
    unique_verified: list[dict] = []
    for item in verified:
        u = item["url"].strip()
        if u in final_seen:
            continue
        final_seen.add(u)
        unique_verified.append(item)

    by_pillar: dict[str, int] = {}
    for item in unique_verified:
        pk = item["pillar_key"]
        by_pillar[pk] = by_pillar.get(pk, 0) + 1

    payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(unique_verified),
        "counts_by_pillar": by_pillar,
        "candidates": unique_verified,
    }

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Verified {len(unique_verified)} HTTP-200 candidates -> {out_path}")
    print(json.dumps(by_pillar, indent=2))


if __name__ == "__main__":
    main()
