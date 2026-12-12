# NEXUS Python Sidecars (`T-026`)

Optional Python 3.11+ sidecars invoked by `@nexus/core`'s `SidecarClient` with automatic TypeScript graceful fallback when Python is unavailable or disabled:

- `nexus_graph/cli.py`: AST/import dependency analyzer (`--workspace <dir> --query <text>`).
- `nexus_eval/cli.py`: Deterministic scenario & A/B token delta evaluator (stdin JSON -> stdout JSON).
