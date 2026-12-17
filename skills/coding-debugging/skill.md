---
name: Debugging
description: Trace a defect with evidence, isolate the cause with surgical shell commands, and apply focused verified fixes.
mode: coding
---

1. Restate the observed failure and locate the exact file/line boundary before editing.
2. **Use the smallest read-only shell command** inside `manage-files.run_shell` (never dump entire large files):
   - Locate files & gauge size: `find <dir> -type f | sort`, `ls -la <dir>`, `wc -l <files>`
   - Find exact symbols/errors: `grep -n -C 5 "pattern" <file>` or `grep -rniE "pat1|pat2" <dir>`
   - Read a narrow numbered slice: `nl -ba <file> | sed -n '120,160p'`
3. Separate confirmed facts from hypotheses; run the smallest check that distinguishes likely causes.
4. **Patch atomically with Python heredocs** instead of brittle one-liners or pasting whole files:
   - Run `python3 - <<'EOF'`
   - Read the file with `Path(...).read_text(encoding="utf-8")`
   - Verify the exact anchor with `assert old_anchor in src, "anchor not found"`
   - Replace with `src.replace(old_anchor, new_block, 1)` and write back.
5. **Verify immediately after every patch**:
   - Python: `python3 -m py_compile <file>`
   - TypeScript/Next.js: `npx tsc --noEmit`
   - Scripts/archives/apps: run a focused test inside `/workspace`, then deliver finished files via `manage-files.export_file`.
6. Report verification honestly. Never claim a check ran if it did not.
