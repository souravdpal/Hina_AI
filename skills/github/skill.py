import base64
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

GH_API = "https://api.github.com"
CACHE_PATH = Path("/tmp/dione_gh_cache.json")
WORKING_BRANCH = "dione"
PROTECTED_BRANCHES = {"main", "master", "prod", "production", "trunk", "develop", "dev"}
BLOCKED_PATH_RE = re.compile(
    r"(^|/)(?:\.env(?:\..*)?|id_rsa(?:\..*)?|id_ed25519(?:\..*)?|app\.db|__pycache__|node_modules|\.next)(/|$)|\.(?:pem|key|p12|pfx|pyc|pyo|sqlite3?)$",
    re.IGNORECASE,
)


def _load_env_file():
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _read_cache() -> dict:
    try:
        if CACHE_PATH.exists():
            return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _write_cache(data: dict):
    try:
        CACHE_PATH.write_text(json.dumps(data), encoding="utf-8")
        os.chmod(CACHE_PATH, 0o600)
    except Exception:
        pass


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _read_coauthor() -> str:
    try:
        p = Path.home() / ".hina_github.json"
        if p.exists():
            d = json.loads(p.read_text(encoding="utf-8"))
            return str(d.get("coAuthor") or "").strip()
    except Exception:
        pass
    return ""


def _get_app_creds():
    _load_env_file()
    app_id = os.environ.get("GITHUB_APP_ID", "").strip()
    key_path = os.environ.get("GITHUB_APP_PRIVATE_KEY_PATH", "").strip()
    key_inline = os.environ.get("GITHUB_APP_PRIVATE_KEY", "").strip()
    if not app_id:
        return None, None
    if key_inline:
        return app_id, key_inline.replace("\\n", "\n").encode("utf-8")
    if key_path and Path(key_path).exists():
        return app_id, Path(key_path).read_bytes()
    return None, None


def _mint_jwt(app_id: str, pem_bytes: bytes) -> str:
    now = int(time.time())
    header = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    payload = _b64url(json.dumps({"iat": now - 60, "exp": now + 540, "iss": app_id}).encode())
    unsigned = f"{header}.{payload}".encode("ascii")
    private_key = serialization.load_pem_private_key(pem_bytes, password=None)
    sig = private_key.sign(unsigned, padding.PKCS1v15(), hashes.SHA256())
    return f"{header}.{payload}.{_b64url(sig)}"


def _gh(url: str, token: str, method: str = "GET", body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "DioneSystem-App",
            "X-GitHub-Api-Version": "2022-11-28",
            **({"Content-Type": "application/json"} if data is not None else {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            msg = json.loads(raw).get("message", raw[:200])
        except Exception:
            msg = raw[:200]
        raise RuntimeError(f"GitHub API {e.code}: {msg}")


def _split_repo(repo: str):
    r = (repo or "").strip()
    if "/" not in r:
        raise ValueError("repo must be in owner/name format, e.g. souravdpal/Hina_AI")
    return r.split("/", 1)


def _installation_token(owner: str, repo: str) -> str:
    app_id, pem = _get_app_creds()
    if app_id and pem:
        now = time.time()
        cache = _read_cache()
        tok_key = f"tok:{owner}/{repo}"
        cached = cache.get(tok_key)
        if cached and cached.get("exp", 0) > now + 60 and cached.get("token"):
            return cached["token"]
        jwt = _mint_jwt(app_id, pem)
        inst = _gh(f"{GH_API}/repos/{urllib.parse.quote(owner)}/{urllib.parse.quote(repo)}/installation", jwt)
        tok = _gh(f"{GH_API}/app/installations/{inst['id']}/access_tokens", jwt, method="POST")["token"]
        cache[tok_key] = {"token": tok, "exp": now + 1500}
        _write_cache(cache)
        return tok
    pat = os.environ.get("GITHUB_BOT_TOKEN", "").strip()
    if pat:
        return pat
    raise RuntimeError("GitHub is not configured yet.")


def _default_branch(owner: str, name: str, tok: str) -> str:
    now = time.time()
    cache = _read_cache()
    br_key = f"br:{owner}/{name}"
    cached = cache.get(br_key)
    if cached and cached.get("exp", 0) > now and cached.get("branch"):
        return cached["branch"]
    try:
        meta = _gh(f"{GH_API}/repos/{owner}/{name}", tok)
        br = str(meta.get("default_branch") or "main")
        cache[br_key] = {"branch": br, "exp": now + 3600}
        _write_cache(cache)
        return br
    except Exception:
        return "main"


def _ensure_dione_branch(owner: str, name: str, tok: str, base: str) -> tuple[str, bool]:
    try:
        ref = _gh(f"{GH_API}/repos/{owner}/{name}/git/ref/heads/{WORKING_BRANCH}", tok)
        return ref["object"]["sha"], False
    except RuntimeError as e:
        if "404" not in str(e):
            raise
    base_ref = _gh(f"{GH_API}/repos/{owner}/{name}/git/ref/heads/{urllib.parse.quote(base, safe='/')}", tok)
    sha = base_ref["object"]["sha"]
    _gh(
        f"{GH_API}/repos/{owner}/{name}/git/refs",
        tok,
        method="POST",
        body={"ref": f"refs/heads/{WORKING_BRANCH}", "sha": sha},
    )
    return sha, True


def _check_safe_path(fp: str):
    if not fp or fp.startswith("..") or "/../" in fp:
        raise ValueError(f"Unsafe repository file path blocked: {fp!r}")
    if BLOCKED_PATH_RE.search(fp):
        raise PermissionError(f"Guardrail blocked committing sensitive or build-artifact file: {fp}")


def github_status(repo: str = "", **kwargs):
    app_id, pem = _get_app_creds()
    if not app_id or not pem:
        return {"ok": False, "configured": False, "error": "GitHub credentials missing in .env."}
    jwt = _mint_jwt(app_id, pem)
    app = _gh(f"{GH_API}/app", jwt)
    installs = _gh(f"{GH_API}/app/installations", jwt)
    return {
        "ok": True,
        "configured": True,
        "appName": app.get("name"),
        "slug": app.get("slug"),
        "botLogin": os.environ.get("GITHUB_AUTHOR_NAME", "Dione"),
        "coAuthor": _read_coauthor() or None,
        "workingBranch": WORKING_BRANCH,
        "guardrails": {
            "singlePersistentBranch": WORKING_BRANCH,
            "protectedBranchesBlocked": sorted(PROTECTED_BRANCHES),
            "manualMergeOnly": True,
            "sensitiveFilesBlocked": True,
        },
        "installations": [{"id": i.get("id"), "account": (i.get("account") or {}).get("login", "")} for i in installs],
    }


def github_list_repos(repo: str = "", **kwargs):
    app_id, pem = _get_app_creds()
    if not app_id or not pem:
        return {"ok": False, "error": "GitHub credentials not configured."}
    jwt = _mint_jwt(app_id, pem)
    installs = _gh(f"{GH_API}/app/installations", jwt)
    repos = []
    for inst in installs:
        tok = _gh(f"{GH_API}/app/installations/{inst['id']}/access_tokens", jwt, method="POST")["token"]
        res = _gh(f"{GH_API}/installation/repositories?per_page=100", tok)
        for r in res.get("repositories", []):
            repos.append(r.get("full_name"))
    return {"ok": True, "repos": repos}


def github_list_files(repo: str, path: str = "", branch: str = ""):
    owner, name = _split_repo(repo)
    tok = _installation_token(owner, name)
    fp = path.strip("/")
    ref = branch or WORKING_BRANCH
    url = f"{GH_API}/repos/{owner}/{name}/contents/{fp}?ref={urllib.parse.quote(ref, safe='/')}" if fp else f"{GH_API}/repos/{owner}/{name}/contents?ref={urllib.parse.quote(ref, safe='/')}"
    try:
        d = _gh(url, tok)
    except RuntimeError as e:
        if "404" in str(e):
            url = f"{GH_API}/repos/{owner}/{name}/contents/{fp}" if fp else f"{GH_API}/repos/{owner}/{name}/contents"
            d = _gh(url, tok)
        else:
            raise
    if isinstance(d, dict):
        return {"ok": True, "repo": repo, "branch": ref, "path": fp, "entries": [{"name": d.get("name"), "path": d.get("path"), "type": d.get("type"), "size": d.get("size", 0)}]}
    return {
        "ok": True,
        "repo": repo,
        "branch": ref,
        "path": fp,
        "entries": [{"name": i.get("name"), "path": i.get("path"), "type": i.get("type"), "size": i.get("size", 0)} for i in d[:100]],
    }


def github_get_file(repo: str, path: str, branch: str = ""):
    owner, name = _split_repo(repo)
    tok = _installation_token(owner, name)
    fp = path.strip("/")
    ref = branch or WORKING_BRANCH
    url = f"{GH_API}/repos/{owner}/{name}/contents/{fp}?ref={urllib.parse.quote(ref, safe='/')}" if fp else f"{GH_API}/repos/{owner}/{name}/contents?ref={urllib.parse.quote(ref, safe='/')}"
    try:
        d = _gh(url, tok)
    except RuntimeError as e:
        if "404" in str(e):
            url = f"{GH_API}/repos/{owner}/{name}/contents/{fp}" if fp else f"{GH_API}/repos/{owner}/{name}/contents"
            d = _gh(url, tok)
        else:
            raise
    if isinstance(d, list):
        return {
            "ok": True,
            "repo": repo,
            "branch": ref,
            "path": fp,
            "entries": [{"name": i.get("name"), "path": i.get("path"), "type": i.get("type"), "size": i.get("size", 0)} for i in d[:100]],
        }
    content = ""
    if d.get("content") and d.get("encoding") == "base64":
        content = base64.b64decode(d["content"]).decode("utf-8", errors="replace")
    return {"ok": True, "repo": repo, "branch": ref, "path": fp, "sha": d.get("sha"), "content": content[:60000]}


def github_create_branch(repo: str, branch: str = "", base: str = ""):
    owner, name = _split_repo(repo)
    tok = _installation_token(owner, name)
    default_br = _default_branch(owner, name, tok)
    base_br = (base or default_br).strip()
    sha, created = _ensure_dione_branch(owner, name, tok, base_br)
    return {
        "ok": True,
        "repo": repo,
        "branch": WORKING_BRANCH,
        "base": base_br,
        "created": created,
        "sha": sha,
        "guardrailNote": f"Using single persistent working branch '{WORKING_BRANCH}' (never modifies '{default_br}').",
    }


def github_commit_file(repo: str, branch: str = "", path: str = "", content: str = "", message: str = ""):
    owner, name = _split_repo(repo)
    tok = _installation_token(owner, name)
    fp = path.lstrip("/")
    _check_safe_path(fp)

    default_br = _default_branch(owner, name, tok)
    _, created = _ensure_dione_branch(owner, name, tok, default_br)

    msg = (message or f"Update {fp}").strip()
    co = _read_coauthor()
    if co and "co-authored-by:" not in msg.lower():
        msg = f"{msg}\n\nCo-authored-by: {co}"

    author_name = os.environ.get("GITHUB_AUTHOR_NAME", "Dione").strip() or "Dione"
    author_email = os.environ.get("GITHUB_AUTHOR_EMAIL", "").strip()
    body = {
        "message": msg,
        "content": base64.b64encode(content.encode("utf-8")).decode("ascii"),
        "branch": WORKING_BRANCH,
    }
    if author_email:
        ident = {"name": author_name, "email": author_email}
        body["author"] = ident
        body["committer"] = ident
    try:
        ex = _gh(f"{GH_API}/repos/{owner}/{name}/contents/{fp}?ref={WORKING_BRANCH}", tok)
        if ex.get("sha"):
            body["sha"] = ex["sha"]
    except Exception:
        pass

    res = _gh(f"{GH_API}/repos/{owner}/{name}/contents/{fp}", tok, method="PUT", body=body)
    commit = res.get("commit") or {}
    return {
        "ok": True,
        "repo": repo,
        "branch": WORKING_BRANCH,
        "baseBranch": default_br,
        "branchAutoCreated": created,
        "path": fp,
        "commitSha": commit.get("sha"),
        "url": commit.get("html_url"),
        "guardrailNote": f"Committed to persistent branch '{WORKING_BRANCH}' (never '{default_br}'). Call github_open_pr to reuse or open the single PR '{WORKING_BRANCH} -> {default_br}'.",
    }


def github_open_pr(repo: str, branch: str = "", title: str = "", body: str = "", base: str = ""):
    owner, name = _split_repo(repo)
    tok = _installation_token(owner, name)
    default_br = _default_branch(owner, name, tok)
    base_br = (base or default_br).strip()

    # Reuse existing open PR from `dione` -> `main` (zero duplicate PR spam)
    existing = _gh(
        f"{GH_API}/repos/{owner}/{name}/pulls?state=open&head={urllib.parse.quote(f'{owner}:{WORKING_BRANCH}', safe=':')}",
        tok,
    )
    if isinstance(existing, list) and existing:
        return {
            "ok": True,
            "repo": repo,
            "branch": WORKING_BRANCH,
            "base": base_br,
            "prNumber": existing[0].get("number"),
            "url": existing[0].get("html_url"),
            "reusedExistingPr": True,
            "guardrailNote": f"Updated existing open PR #{existing[0].get('number')} for manual review and merge.",
        }

    pr_title = (title or "Updates from Dione").strip()
    pr_body = (body or "Ongoing updates on Dione's persistent `dione` branch for manual review and merge.").strip()
    pr = _gh(
        f"{GH_API}/repos/{owner}/{name}/pulls",
        tok,
        method="POST",
        body={"title": pr_title, "head": WORKING_BRANCH, "base": base_br, "body": pr_body},
    )
    return {
        "ok": True,
        "repo": repo,
        "branch": WORKING_BRANCH,
        "base": base_br,
        "prNumber": pr.get("number"),
        "url": pr.get("html_url"),
        "reusedExistingPr": False,
        "guardrailNote": "Opened single PR from 'dione' branch for manual review and merge on GitHub.",
    }
