---
name: GitHub
description: Browse repos, read files, commit to Dione's single persistent `dione` branch, and maintain one open PR for manual merge.
mode: all
functions:
- github_status
- github_list_repos
- github_list_files
- github_get_file
- github_create_branch
- github_commit_file
- github_open_pr
---

Invoke the functions directly. NEVER print function names as chat text, NEVER mention internal auth details, and NEVER claim changes were pushed to `main`.

Single-branch fork-style workflow (enforced in code):
- Every repo has ONE persistent working branch named `dione` (do NOT create extra branches or duplicate PRs).
- Resolve repo names with `github_list_repos` first when unsure (handles typos like `phyics`).
- Read/inspect files with `github_list_files` / `github_get_file` instead of blindly re-cloning when a repo is already known.
- Commit changes via `github_commit_file` (always lands on `dione`, never `main`), then call `github_open_pr` (automatically reuses the existing open PR if one exists).

## Function: github_status
Check GitHub connection status and active guardrails.

## Function: github_list_repos
List all accessible `owner/name` repositories.

## Function: github_list_files
List files at `path` inside `repo` (`owner/name`), defaults to `dione` branch (falls back to default branch).

## Function: github_get_file
Read `path` from `repo` (`owner/name`), defaults to `dione` branch (falls back to default branch).

## Function: github_create_branch
Ensure the single persistent `dione` branch exists for `repo`.

## Function: github_commit_file
Commit `content` to `path` on the persistent `dione` branch (never `main`, auto-adds `Co-authored-by`).

## Function: github_open_pr
Open or reuse the single Pull Request from `dione` into the repo's default branch for manual merge.
