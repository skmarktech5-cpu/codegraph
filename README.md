# codegraph

Local knowledge graph for Claude Code. Built from scratch — zero network, zero third-party runtime dependencies.

[![CodeQL](https://github.com/skmarktech5-cpu/codegraph/actions/workflows/codeql.yml/badge.svg)](https://github.com/skmarktech5-cpu/codegraph/actions/workflows/codeql.yml)

## What it is

A persistent map of your codebase so Claude reads only what matters. Replaces manual Grep/Glob/Read with graph queries — ask "what breaks if I change X?" and get a ranked file list instead of grepping blind.

## Safety guarantees

- Pure Node.js 22+ built-ins (`node:sqlite`, `node:crypto`, `node:fs`)
- **Zero** npm/pip dependencies at runtime
- **Zero** network calls — auditable with `grep -R "fetch\|http\|net\." src/`
- **Zero** code execution — no `eval`, `child_process`, `exec`, `spawn`
- All SQL is parameterized
- Path containment: every caller-supplied path is resolved inside the declared project root
- Symlinks are skipped during indexing
- No telemetry, analytics, or phone-home
- All data local at `~/.claude/code-graph/<project-hash>.db`

See [SECURITY.md](SECURITY.md) for the full threat model and hardening details.

## Requirements

- Node.js **22 or later** (for stable `node:sqlite`)
- macOS / Linux / Windows

## Install

```bash
git clone https://github.com/skmarktech5-cpu/codegraph.git ~/.claude/tools/codegraph
```

Then register as an MCP server in `~/.mcp.json`:

```json
{
  "mcpServers": {
    "codegraph": {
      "command": "node",
      "args": ["/absolute/path/to/codegraph/src/server.js"],
      "type": "stdio"
    }
  }
}
```

Restart Claude Code and ask it to run `graph_build` on a project.

## Supported languages

- TypeScript / TSX
- JavaScript / JSX / MJS / CJS
- Python

## CLI

```bash
node src/cli.js build <projectPath>                     # full index
node src/cli.js status <projectPath>                    # stats
node src/cli.js review <projectPath> <changedFile>...   # review context
node src/cli.js blast <projectPath> <changedFile>...    # blast radius
node src/cli.js dead <projectPath>                      # find orphan files
```

## MCP tools (8)

| Tool | Purpose |
|---|---|
| `graph_build` | Full index + start file watcher |
| `graph_status` | Stats, entry points, hotspots |
| `graph_review_context` | Best files to read for a change (primary tool) |
| `graph_blast_radius` | All affected files with risk scores |
| `graph_query_symbol` | Find functions/classes by name |
| `graph_file_summary` | One-file structure + dependents |
| `graph_dead_code` | Find orphan files |
| `graph_refresh_file` | Re-parse one file on demand |

## How it works

```
Repository → Walker → Parsers (JS/Py) → SQLite → BFS blast radius → Minimal read set
```

- SHA-256 per file for change detection (skip unchanged on rebuild)
- tsconfig path aliases auto-loaded for resolution
- File watcher debounced at 300ms
- Risk score per dependent: `baseRisk * (1 + log10(1 + fanIn))` where `baseRisk = 1 / (depth + 1)`

## Data location

- Graph DBs: `~/.claude/code-graph/<sha256-of-project-path>.db`
- Each project has its own DB, keyed by absolute path
- Safe to delete; will rebuild on next `graph_build`

## Limits

- Max file size indexed: **2 MB**
- Max tsconfig size: **256 KB**
- Max `changedFiles` per call: **500**
- Max `maxDepth`: **10**

## License

MIT — see [LICENSE](LICENSE).

## Security

See [SECURITY.md](SECURITY.md) for the threat model and how to report issues.
