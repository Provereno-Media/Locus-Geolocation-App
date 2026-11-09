# Codebase Memory MCP

Refreshed and verified on 2026-11-09. This repository is independently registered
with the existing project ID:

```text
Volumes-Transcend-workspace-projects-osint-provereno-Locus-Geolocation-App-provereno
```

Resolve the checkout with `git rev-parse --show-toplevel`, match its `root_path` in
`list_projects`, and use that exact ID. Refresh with
`index_repository(repo_path=<absolute-root>, name=<ID>, mode="full", persistence=true)`.
The local `.codebase-memory/graph.db.zst` archive is already ignored by `.gitignore`.
No global configuration change, combined parent index or cross-project links are needed.

Verification returned `ready`, 355 nodes and 946 edges. `search_graph` found
`SearchEntryPointFrame`, and `get_code_snippet` returned its source from
`src/components/SearchEntryPointFrame.tsx`. Exact-path coverage had matching metadata;
`src/App.tsx:789` is a partial parse and should be read directly. No files were skipped.
Images, dependencies/build output, Git/graph state and ignored `.env.local` are
excluded; no secret contents were read. Counts can change after documentation refresh.

Use `search_graph` for symbols, `trace_path` for relationships, `get_architecture`
for structure and `get_code_snippet` after discovering a qualified name. Check
`index_status` and `check_index_coverage` for exact cited paths after changes.
Use `rg` for literals/configuration and parser gaps. Report MCP failures and fall
back to current source. Ready/clean diagnostics do not prove complete parsing.

This verifies MCP functionality, not application runtime/build/browser behavior.
Keep private investigations, credentials, exports and graph state out of Git/indexes.
Evidence Workspace and the country catalog remain separate MCP projects.
