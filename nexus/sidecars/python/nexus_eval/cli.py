#!/usr/bin/env python3
"""
nexus-eval: Zero-dependency Python evaluation & trajectory comparison sidecar.
Reads JSON payload from stdin:
  { "scenarios": [{ "id": "...", "expected_status": "...", "actual_status": "...", "baseline_tokens": 100, "candidate_tokens": 80 }] }
Outputs deterministic pass-rate and delta metrics as JSON.
"""
import json
import sys
from typing import Any, Dict, List


def evaluate_scenarios(payload: Dict[str, Any]) -> Dict[str, Any]:
    scenarios: List[Dict[str, Any]] = payload.get("scenarios", [])
    results: List[Dict[str, Any]] = []
    passed = 0
    total_baseline_tokens = 0
    total_candidate_tokens = 0

    for sc in scenarios:
        sc_id = str(sc.get("id", "unknown"))
        expected = sc.get("expected_status")
        actual = sc.get("actual_status")
        ok = expected == actual
        if ok:
            passed += 1
        b_tok = int(sc.get("baseline_tokens", 0) or 0)
        c_tok = int(sc.get("candidate_tokens", 0) or 0)
        total_baseline_tokens += b_tok
        total_candidate_tokens += c_tok
        results.append({
            "id": sc_id,
            "passed": ok,
            "expected_status": expected,
            "actual_status": actual,
            "token_delta": c_tok - b_tok,
        })

    total = len(scenarios)
    pass_rate = (passed / total) if total > 0 else 1.0
    return {
        "source": "python-sidecar",
        "total": total,
        "passed": passed,
        "failed": total - passed,
        "pass_rate": round(pass_rate, 4),
        "token_delta": total_candidate_tokens - total_baseline_tokens,
        "scenarios": results,
    }


def main() -> int:
    raw = sys.stdin.read().strip()
    payload = json.loads(raw) if raw else {}
    result = evaluate_scenarios(payload)
    sys.stdout.write(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
