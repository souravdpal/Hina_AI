"""Bounded web search and page extraction functions for the shared skill bridge."""

from html.parser import HTMLParser
import ipaddress
import re
import socket
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from ddgs import DDGS


ALLOWED_SAFESEARCH = {"on", "moderate", "off"}
ALLOWED_TIMELIMIT = {"d", "w", "m", "y"}
ALLOWED_BACKENDS = {"auto", "all", "bing", "duckduckgo", "google", "brave", "yahoo", "yandex"}
ALLOWED_IMAGE_SIZES = {"Small", "Medium", "Large", "Wallpaper"}
ALLOWED_IMAGE_TYPES = {"photo", "clipart", "gif", "transparent", "line"}
ALLOWED_IMAGE_LAYOUTS = {"Square", "Tall", "Wide"}

MAX_QUERY_LEN = 256
MAX_RESULTS_CAP = 90
IMAGE_BACKENDS = {"auto", "all", "bing", "duckduckgo"}


def _validate_common(query: str, max_results: int, safesearch: str, timelimit: str | None) -> tuple[str, int, str, str | None]:
    if not isinstance(query, str) or not query.strip() or len(query) > MAX_QUERY_LEN:
        raise ValueError(f"Provide a non-empty query of at most {MAX_QUERY_LEN} characters.")
    if not isinstance(max_results, int) or isinstance(max_results, bool) or not (1 <= max_results <= MAX_RESULTS_CAP):
        raise ValueError(f"max_results must be an integer between 1 and {MAX_RESULTS_CAP}.")
    if safesearch not in ALLOWED_SAFESEARCH:
        raise ValueError(f"safesearch must be one of {sorted(ALLOWED_SAFESEARCH)}.")
    if timelimit is not None and timelimit not in ALLOWED_TIMELIMIT:
        raise ValueError(f"timelimit must be None or one of {sorted(ALLOWED_TIMELIMIT)}.")
    return query.strip(), max_results, safesearch, timelimit


import concurrent.futures as _cf
import datetime as _dt
import re as _re
import time as _time
import urllib.parse as _up
import requests as _req
from lxml import html as _lhtml

_SEARCH_CACHE: dict[str, tuple[float, list[dict]]] = {}
_CACHE_TTL = 600.0  # 10 min in-memory cache (zero temp files on disk)
_AUTH_DOMAINS = (
    "wikipedia.org", "github.com", "stackoverflow.com", "developer.mozilla.org",
    "python.org", "tiobe.com", "pypl.github.io", "reuters.com", "apnews.com",
    "bbc.com", "bbc.co.uk", "arxiv.org", "npmjs.com", "pypi.org", "docs.",
)
_RECENCY_HINT = _re.compile(
    r"\b(latest|current|today|now|recent|most|top|best|ranking|index|graph|stats|percentage|price|version|release|news|trend|202[0-9])\b",
    _re.I,
)
_UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"}

def _canon_url(url: str) -> str:
    try:
        u = _up.urlsplit(url.strip())
        q = [(k, v) for k, v in _up.parse_qsl(u.query) if not k.lower().startswith(("utm_", "ref", "fbclid", "gclid"))]
        host = u.netloc.lower().removeprefix("www.")
        return _up.urlunsplit((u.scheme.lower() or "https", host, u.path.rstrip("/"), _up.urlencode(q), ""))
    except Exception:
        return url.strip()

def _domain_of(url: str) -> str:
    try:
        return _up.urlsplit(url).netloc.lower().removeprefix("www.")
    except Exception:
        return ""

def _run_ddgs(q: str, region: str, safe: str, time_cap: str | None, limit: int, backend: str) -> list[dict]:
    try:
        with DDGS() as ddgs:
            raw = list(ddgs.text(query=q, region=region, safesearch=safe, timelimit=time_cap, max_results=limit, backend=backend))
        return [{"title": str(x.get("title", "")), "url": str(x.get("href", "")), "snippet": str(x.get("body", ""))} for x in raw if x.get("href")]
    except Exception:
        return []

def _run_ddg_html(q: str, limit: int) -> list[dict]:
    try:
        r = _req.post("https://html.duckduckgo.com/html/", data={"q": q}, headers=_UA, timeout=6)
        if r.status_code != 200:
            return []
        tree = _lhtml.fromstring(r.text)
        out = []
        for node in tree.cssselect(".result")[:limit]:
            a = node.cssselect(".result__a")
            if not a:
                continue
            href = a[0].get("href", "")
            if "uddg=" in href:
                href = _up.parse_qs(_up.urlsplit(href).query).get("uddg", [href])[0]
            sn = node.cssselect(".result__snippet")
            out.append({
                "title": " ".join(a[0].text_content().split()),
                "url": href,
                "snippet": " ".join(sn[0].text_content().split()) if sn else "",
            })
        return out
    except Exception:
        return []

def _run_wikipedia(q: str, limit: int = 3) -> list[dict]:
    try:
        r = _req.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": q, "format": "json", "srlimit": limit},
            headers=_UA, timeout=5,
        )
        if r.status_code != 200:
            return []
        out = []
        for it in r.json().get("query", {}).get("search", []):
            title = it.get("title", "")
            if not title:
                continue
            snip = _re.sub(r"<[^>]+>", "", it.get("snippet", ""))
            url = f"https://en.wikipedia.org/wiki/{_up.quote(title.replace(' ', '_'))}"
            out.append({"title": f"{title} — Wikipedia", "url": url, "snippet": " ".join(snip.split())})
        return out
    except Exception:
        return []

def _score_hit(item: dict, tokens: set[str], year: int) -> float:
    text = f"{item['title']} {item['snippet']}".lower()
    dom = _domain_of(item["url"])
    score = sum(2.0 for t in tokens if t in text)
    score += sum(1.0 for t in tokens if t in item["title"].lower())
    if str(year) in text:
        score += 3.5
    elif str(year - 1) in text:
        score += 1.5
    elif _re.search(r"\b20(?:1[0-9]|2[0-3])\b", text) and _RECENCY_HINT.search(text):
        score -= 2.0
    if dom.endswith((".gov", ".edu")) or any(d in dom for d in _AUTH_DOMAINS):
        score += 2.5
    if len(item["snippet"]) < 30:
        score -= 1.0
    return score

def search_text(
    query: str,
    max_results: int = 10,
    region: str = "us-en",
    safesearch: str = "moderate",
    timelimit: str | None = None,
    backend: str = "all",
) -> dict:
    """Parallel multi-engine web search with recency anchor, dedupe, authority ranking, and compact snippets."""
    try:
        clean_query, limit, safe, time_cap = _validate_common(query, max_results, safesearch, timelimit)
        year = _dt.datetime.now().year
        cache_key = f"{clean_query.lower()}|{region}|{time_cap or ''}|{limit}"
        now = _time.monotonic()
        # Evict expired cache entries automatically
        for k in [k for k, (ts, _) in _SEARCH_CACHE.items() if now - ts > _CACHE_TTL]:
            _SEARCH_CACHE.pop(k, None)
        if cache_key in _SEARCH_CACHE:
            cached = _SEARCH_CACHE[cache_key][1]
            return {"ok": True, "query": clean_query, "count": len(cached), "cached": True, "results": cached}

        queries = [clean_query]
        if _RECENCY_HINT.search(clean_query) and not _re.search(r"\b202[0-9]\b", clean_query):
            queries.append(f"{clean_query} {year}")

        tasks = []
        with _cf.ThreadPoolExecutor(max_workers=5) as ex:
            tasks.append(ex.submit(_run_ddgs, clean_query, region, safe, time_cap, limit, backend))
            tasks.append(ex.submit(_run_ddgs, queries[-1], region, safe, time_cap, limit, "lite"))
            tasks.append(ex.submit(_run_ddg_html, queries[-1], limit))
            tasks.append(ex.submit(_run_wikipedia, clean_query, 3))
            if len(queries) > 1:
                tasks.append(ex.submit(_run_ddgs, queries[1], region, safe, time_cap, limit, "html"))
            gathered = []
            for fut in _cf.as_completed(tasks, timeout=9):
                try:
                    gathered.extend(fut.result())
                except Exception:
                    pass

        # Canonical dedupe + score + token-lean snippet trim
        seen: set[str] = set()
        deduped: list[dict] = []
        for it in gathered:
            url = it.get("url", "").strip()
            title = " ".join(str(it.get("title", "")).split())
            if not url or not title or not url.startswith(("http://", "https://")):
                continue
            cu = _canon_url(url)
            if cu in seen:
                continue
            seen.add(cu)
            snip = " ".join(str(it.get("snippet", "")).split())
            if len(snip) > 260:
                snip = snip[:257].rstrip() + "…"
            deduped.append({"title": title, "url": url, "domain": _domain_of(url), "snippet": snip})

        tokens = {t for t in _re.findall(r"[a-z0-9]{3,}", clean_query.lower())}
        ranked = sorted(deduped, key=lambda x: _score_hit(x, tokens, year), reverse=True)[:limit]
        if ranked:
            _SEARCH_CACHE[cache_key] = (now, ranked)
        return {"ok": True, "query": clean_query, "count": len(ranked), "results": ranked}
    except Exception as error:
        return {"ok": False, "error": str(error)}


def search_images(
    query: str,
    max_results: int = 10,
    region: str = "wt-wt",
    safesearch: str = "moderate",
    timelimit: str | None = None,
    size: str | None = None,
    type_image: str | None = None,
    layout: str | None = None,
    backend: str = "all",
) -> dict:
    """Search for direct full-resolution image URLs and image metadata."""
    try:
        clean_query, limit, safe, time_cap = _validate_common(query, max_results, safesearch, timelimit)
        if size is not None and size not in ALLOWED_IMAGE_SIZES:
            raise ValueError(f"size must be None or one of {sorted(ALLOWED_IMAGE_SIZES)}.")
        if type_image is not None and type_image not in ALLOWED_IMAGE_TYPES:
            raise ValueError(f"type_image must be None or one of {sorted(ALLOWED_IMAGE_TYPES)}.")
        if layout is not None and layout not in ALLOWED_IMAGE_LAYOUTS:
            raise ValueError(f"layout must be None or one of {sorted(ALLOWED_IMAGE_LAYOUTS)}.")
        if backend not in IMAGE_BACKENDS:
            raise ValueError(f"backend must be one of {sorted(IMAGE_BACKENDS)}.")

        with DDGS() as ddgs:
            raw = list(
                ddgs.images(
                    query=clean_query,
                    region=region,
                    safesearch=safe,
                    timelimit=time_cap,
                    size=size,
                    type_image=type_image,
                    layout=layout,
                    max_results=limit,
                    backend=backend,
                )
            )
        results = [
            {
                "title": item.get("title", ""),
                "image": item.get("image", ""),
                "thumbnail": item.get("thumbnail", ""),
                "source_url": item.get("url", ""),
                "width": item.get("width"),
                "height": item.get("height"),
            }
            for item in raw
            if item.get("image")
        ]
        return {"ok": True, "query": clean_query, "count": len(results), "results": results}
    except Exception as error:
        return {"ok": False, "error": str(error)}


class _PageText(HTMLParser):
    """Keep readable text blocks, headings, and a small set of useful links."""

    _skip_tags = {"script", "style", "noscript", "svg", "nav", "footer", "header", "form", "iframe"}
    _block_tags = {"p", "li", "h1", "h2", "h3", "h4", "blockquote", "article", "section"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.block_depth = 0
        self.current: list[str] = []
        self.blocks: list[str] = []
        self.title = ""
        self.in_title = False
        self.title_parts: list[str] = []
        self.links: list[tuple[str, str]] = []
        self.link_text: list[str] | None = None
        self.link_url = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in self._skip_tags:
            self.skip_depth += 1
        if self.skip_depth:
            return
        if tag == "title":
            self.in_title = True
        if tag in self._block_tags:
            if self.current:
                self._flush()
            self.block_depth += 1
        if tag == "a" and attrs.get("href"):
            self.link_text = []
            self.link_url = attrs["href"]

    def handle_endtag(self, tag):
        if self.skip_depth:
            if tag in self._skip_tags:
                self.skip_depth = max(0, self.skip_depth - 1)
            return
        if tag == "title":
            self.in_title = False
            self.title = " ".join("".join(self.title_parts).split())[:300]
        if tag == "a" and self.link_text is not None:
            label = " ".join("".join(self.link_text).split())
            if label and self.link_url:
                self.links.append((label[:160], self.link_url[:2048]))
            self.link_text = None
            self.link_url = ""
        if tag in self._block_tags and self.block_depth:
            self.block_depth -= 1
            self._flush()

    def handle_data(self, data):
        if self.skip_depth:
            return
        clean = " ".join(data.split())
        if not clean:
            return
        if self.in_title:
            self.title_parts.append(clean)
        if self.block_depth:
            self.current.append(clean)
        elif len(clean) > 35:
            self.current.append(clean)
            self._flush()
        if self.link_text is not None:
            self.link_text.append(clean)

    def _flush(self):
        text = " ".join(" ".join(self.current).split())
        if len(text) >= 35 and (not self.blocks or text != self.blocks[-1]):
            self.blocks.append(text[:1800])
        self.current.clear()


def _validate_fetch_url(raw_url: str) -> str:
    if not isinstance(raw_url, str) or len(raw_url) > 2048:
        raise ValueError("url must be an HTTP or HTTPS URL up to 2048 characters.")
    parts = urlsplit(raw_url.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password:
        raise ValueError("Only public HTTP and HTTPS pages can be fetched.")
    host = parts.hostname.lower().rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local")):
        raise ValueError("Private and local website addresses are blocked.")
    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            addresses = [ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host, parts.port or (443 if parts.scheme == "https" else 80), type=socket.SOCK_STREAM)]
        except OSError as error:
            raise ValueError(f"Could not resolve website host: {error}") from error
    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("Private and local website addresses are blocked.")
    return parts.geturl()


class _PublicRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_fetch_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _rank_page_blocks(blocks: list[str], focus: str, limit: int) -> list[dict]:
    terms = {term.lower() for term in re.findall(r"[\w'-]{3,}", focus)}
    ranked = []
    for order, block in enumerate(blocks):
        words = {word.lower() for word in re.findall(r"[\w'-]{3,}", block)}
        score = len(terms & words) / max(1, len(terms)) if terms else 0
        ranked.append((score, order, block))
    if terms:
        ranked = [item for item in ranked if item[0] > 0]
    ranked.sort(key=lambda item: (-item[0], item[1]))
    return [{"text": block, "relevance": round(score, 3)} for score, _, block in ranked[:limit]]


def fetch_site(url: str, focus: str = "", max_chars: int = 4000, max_links: int = 8) -> dict:
    """Fetch one public page and return only focused, bounded text and links."""
    try:
        target = _validate_fetch_url(url)
        if not isinstance(focus, str) or len(focus) > 500:
            raise ValueError("focus must be 500 characters or fewer.")
        if not isinstance(max_chars, int) or isinstance(max_chars, bool) or not 500 <= max_chars <= 8000:
            raise ValueError("max_chars must be between 500 and 8000.")
        if not isinstance(max_links, int) or isinstance(max_links, bool) or not 0 <= max_links <= 20:
            raise ValueError("max_links must be between 0 and 20.")

        opener = build_opener(_PublicRedirects())
        request = Request(target, headers={"User-Agent": "Mozilla/5.0 (compatible; HinaPageReader/1.0)", "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9"})
        try:
            response = opener.open(request, timeout=7)
        except HTTPError as error:
            response = error
        with response:
            final_url = _validate_fetch_url(response.geturl())
            if getattr(response, "status", 200) != 200:
                raise ValueError(f"Website returned HTTP {response.status}.")
            content_type = response.headers.get_content_type().lower()
            if content_type not in {"text/html", "application/xhtml+xml", "text/plain"}:
                raise ValueError(f"This page returned {content_type}; only HTML and plain text are supported.")
            body = response.read(1_500_001)
            if len(body) > 1_500_000:
                body = body[:1_500_000]
            charset = response.headers.get_content_charset() or "utf-8"
        source = body.decode(charset, errors="replace")
        parser = _PageText()
        parser.feed(source)
        parser._flush()
        extracts = _rank_page_blocks(parser.blocks, focus, 80)
        selected: list[dict] = []
        used = 0
        for item in extracts:
            text = item["text"][:max_chars - used]
            if not text:
                break
            selected.append({**item, "text": text})
            used += len(text)
            if used >= max_chars:
                break
        links = []
        for label, href in parser.links:
            absolute = urljoin(final_url, href)
            if urlsplit(absolute).scheme in {"http", "https"}:
                links.append({"label": label, "url": absolute})
            if len(links) >= max_links:
                break
        return {"ok": True, "url": final_url, "title": parser.title, "focus": focus.strip()[:500], "extracts": selected, "links": links, "characters": used, "truncated": bool(parser.blocks and (len(selected) < len(extracts) or used >= max_chars))}
    except Exception as error:
        return {"ok": False, "error": str(error)}


def search_news(
    query: str,
    max_results: int = 10,
    region: str = "wt-wt",
    safesearch: str = "moderate",
    timelimit: str | None = None,
    backend: str = "auto",
) -> dict:
    """Search recent news articles with source, date, URL, and summary."""
    try:
        clean_query, limit, safe, time_cap = _validate_common(query, max_results, safesearch, timelimit)
        with DDGS() as ddgs:
            raw = list(
                ddgs.news(
                    query=clean_query,
                    region=region,
                    safesearch=safe,
                    timelimit=time_cap,
                    max_results=limit,
                    backend=backend,
                )
            )
        results = [
            {
                "title": item.get("title", ""),
                "url": item.get("url", ""),
                "source": item.get("source", ""),
                "date": item.get("date", ""),
                "snippet": item.get("body", ""),
                "image": item.get("image", ""),
            }
            for item in raw
        ]
        return {"ok": True, "query": clean_query, "count": len(results), "results": results}
    except Exception as error:
        return {"ok": False, "error": str(error)}


def search_videos(
    query: str,
    max_results: int = 10,
    region: str = "wt-wt",
    safesearch: str = "moderate",
    timelimit: str | None = None,
    backend: str = "auto",
) -> dict:
    """Search for videos with URL, publisher, duration, and description."""
    try:
        clean_query, limit, safe, time_cap = _validate_common(query, max_results, safesearch, timelimit)
        with DDGS() as ddgs:
            raw = list(
                ddgs.videos(
                    query=clean_query,
                    region=region,
                    safesearch=safe,
                    timelimit=time_cap,
                    max_results=limit,
                    backend=backend,
                )
            )
        results = [
            {
                "title": item.get("title", ""),
                "url": item.get("content", ""),
                "publisher": item.get("publisher", ""),
                "duration": item.get("duration", ""),
                "published": item.get("published", ""),
                "description": item.get("description", ""),
            }
            for item in raw
        ]
        return {"ok": True, "query": clean_query, "count": len(results), "results": results}
    except Exception as error:
        return {"ok": False, "error": str(error)}


def search_books(
    query: str,
    max_results: int = 10,
    backend: str = "auto",
) -> dict:
    """Search for books with title, author, publisher, and URL."""
    try:
        clean_query, limit, _, _ = _validate_common(query, max_results, "moderate", None)
        with DDGS() as ddgs:
            raw = list(
                ddgs.books(
                    query=clean_query,
                    max_results=limit,
                    backend=backend,
                )
            )
        results = [
            {
                "title": item.get("title", ""),
                "author": item.get("author", ""),
                "publisher": item.get("publisher", ""),
                "info": item.get("info", ""),
                "url": item.get("url", ""),
                "thumbnail": item.get("thumbnail", ""),
            }
            for item in raw
        ]
        return {"ok": True, "query": clean_query, "count": len(results), "results": results}
    except Exception as error:
        return {"ok": False, "error": str(error)}
