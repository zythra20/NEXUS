#!/usr/bin/env python3
"""
nexus-graph: Zero-dependency Python AST & import dependency graph sidecar.
Reads JSON on stdin or CLI flags (--workspace, --query) and outputs ranked files & symbols as JSON.
"""
import argparse
import ast
import json
import os
import re
import sys
from typing import Any, Dict, List


TS_IMPORT_RE = re.compile(r"""import\s+.*?\s+from\s+["']([^"']+)["']""")
TS_SYMBOL_RE = re.compile(r"""export\s+(?:async\s+)?(?:function|class|const|interface|type)\s+(\w+)""")


def analyze_workspace(workspace: str, query: str = "", max_files: int = 200) -> Dict[str, Any]:
    workspace = os.path.abspath(workspace)
    query_terms = [t.lower() for t in re.findall(r"[a-zA-Z0-9_]+", query) if len(t) > 1]
    skip_dirs = {".git", "node_modules", "dist", ".nexus", "__pycache__", ".venv"}

    files_analyzed = 0
    symbols: List[Dict[str, Any]] = []
    edges: List[Dict[str, str]] = []
    scored_files: List[Dict[str, Any]] = []

    for root, dirs, files in os.walk(workspace):
        dirs[:] = sorted(d for d in dirs if d not in skip_dirs)
        for fname in sorted(files):
            if files_analyzed >= max_files:
                break
            if not fname.endswith((".py", ".ts", ".tsx", ".js", ".mjs")):
                continue
            full_path = os.path.join(root, fname)
            rel_path = os.path.relpath(full_path, workspace).replace("\\", "/")
            try:
                with open(full_path, "r", encoding="utf-8", errors="ignore") as f:
                    src = f.read()
            except OSError:
                continue

            files_analyzed += 1
            file_syms: List[str] = []
            file_imports: List[str] = []

            if fname.endswith(".py"):
                try:
                    tree = ast.parse(src, filename=rel_path)
                    for node in ast.walk(tree):
                        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                            file_syms.append(node.name)
                            symbols.append({"file": rel_path, "name": node.name, "kind": type(node).__name__})
                        elif isinstance(node, ast.Import):
                            for alias in node.names:
                                file_imports.append(alias.name)
                        elif isinstance(node, ast.ImportFrom) and node.module:
                            file_imports.append(node.module)
                except SyntaxError:
                    pass
            else:
                for m in TS_SYMBOL_RE.finditer(src):
                    sym = m.group(1)
                    file_syms.append(sym)
                    symbols.append({"file": rel_path, "name": sym, "kind": "export"})
                for m in TS_IMPORT_RE.finditer(src):
                    file_imports.append(m.group(1))

            for imp in file_imports:
                edges.append({"from": rel_path, "to": imp})

            score = 0
            lower_path = rel_path.lower()
            lower_src = src.lower()
            for term in query_terms:
                if term in lower_path:
                    score += 3
                if any(term in s.lower() for s in file_syms):
                    score += 2
                if term in lower_src:
                    score += 1

            scored_files.append({"path": rel_path, "score": score, "symbols": file_syms[:20]})

    scored_files.sort(key=lambda x: (-x["score"], x["path"]))
    return {
        "source": "python-sidecar",
        "files_analyzed": files_analyzed,
        "symbols": symbols[:200],
        "edges": edges[:500],
        "ranked_files": scored_files[:25],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="NEXUS Python AST Graph Sidecar")
    parser.add_argument("--workspace", default=".")
    parser.add_argument("--query", default="")
    args = parser.parse_args()
    result = analyze_workspace(args.workspace, args.query)
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
