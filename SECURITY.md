# Security Policy

## Supported Versions

Only the `main` branch receives security fixes.

## Reporting a Vulnerability

Please **do not** file public GitHub issues for security problems.

Report privately via GitHub Security Advisories:
<https://github.com/skmarktech5-cpu/codegraph/security/advisories/new>

Include:
- a description of the issue
- steps to reproduce (ideally a minimal project or input)
- the affected file/line in `src/`
- the impact you observed

You should get an acknowledgement within 7 days. Fixes for confirmed issues are typically shipped within 14 days for high-severity and 30 days for medium-severity findings.

## Threat model

codegraph is a **local-only** tool:

- Runs as a Node.js process on the user's machine.
- Communicates with Claude Code over stdio (JSON-RPC). No network sockets.
- Reads source files of projects the user points it at.
- Writes SQLite databases under `~/.claude/code-graph/`.

There is no remote attacker surface. The considered threats are:

1. A malicious/compromised project is indexed → must not escape its root, must not exhaust resources, must not execute code.
2. A caller passes crafted tool arguments → must not traverse outside the project root, must not DoS the host.

## Hardening in place

- **Zero runtime dependencies** — pure Node 22+ built-ins (`node:sqlite`, `node:crypto`, `node:fs`). No npm packages fetched at install or run time.
- **Zero network** — no `fetch`, `http`, `https`, or `net` imports. Auditable with `grep -R "http\|fetch\|net\." src/`.
- **Zero code execution** — no `eval`, `Function()`, `child_process`, `exec`, `spawn`. Auditable with `grep -R "eval\|Function\|child_process\|exec\|spawn" src/`.
- **Parameterized SQL only** — all queries use `prepare()` with `?` placeholders. No string interpolation into SQL.
- **Path containment** — every caller-supplied `filePath` is resolved inside the declared `projectPath` and rejected if it escapes (`..`, absolute paths outside root, symlinks).
- **Symlink skip** — the walker skips symbolic links and verifies each real path stays inside the project root.
- **File size cap** — 2 MB per source file (skipped silently above).
- **tsconfig size cap** — 256 KB.
- **Bounded regexes** — all parser regexes use explicit quantifier upper bounds to cap ReDoS worst-case time.
- **Input clamps** — `maxDepth` ≤ 10, `changedFiles` ≤ 500 entries, `limit` ≤ 1000, `name` ≤ 200 chars.
- **Ignored directories** — `node_modules`, `.git`, `.env*`, `.venv`, build outputs, etc. are never walked.
- **Transactional writes** — all DB writes wrapped in `BEGIN ... COMMIT` with `ROLLBACK` on error.
- **Per-project isolation** — each project gets its own SQLite file keyed by `sha256(projectPath)`.

## What codegraph does NOT do

- It does **not** read `.env`, `.git`, or any ignored directory.
- It does **not** send telemetry, analytics, or any outbound network traffic.
- It does **not** execute or `require()` project code — it only parses text with regex.
- It does **not** write to any path outside `~/.claude/code-graph/`.

## Reviewing the code yourself

The whole server is ~900 lines of plain JavaScript. Recommended audit order:

1. `src/server.js` — MCP tool definitions, input validation, path containment
2. `src/scanner.js` — file walker with symlink + containment checks
3. `src/builder.js` — tsconfig parsing, transactional indexing
4. `src/db.js` — SQL statements (all parameterized)
5. `src/parsers/*.js` — regex-based parsers with bounded quantifiers
6. `src/watcher.js` — fs.watch event handling with containment
7. `src/mcp.js` — JSON-RPC protocol handler
