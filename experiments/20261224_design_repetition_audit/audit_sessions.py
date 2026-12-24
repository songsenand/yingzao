#!/usr/bin/env python3
"""Audit three long DSH sessions for avoidable repetition.

Reads the local DSH v4 session logs (zstd-compressed JSONL).  It only computes
counts and durations; it does not modify anything in the sessions or the
examples.  Run:

    python3 experiments/20261224_design_repetition_audit/audit_sessions.py \
        --out experiments/20261224_design_repetition_audit/summary.json
"""
from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

SESSIONS = {
    "turbofan": {
        "id": "session-747a5985-1535-4e25-85a1-803a903e56df",
        "title": "分阶段实现涡扇剖视图",
    },
    "hand_crank": {
        "id": "session-339292c5-49c6-4735-ba40-ff98cb2c126e",
        "title": "手摇发电机实现与实测",
    },
    "planetary": {
        "id": "session-0effb7ae-76af-463f-a8ee-a99fe4e9fced",
        "title": "按 PROMPT.md 分阶段实现并实测验证",
    },
}
BASE = Path.home() / ".dsh" / "sessions" / "--home-songsenand-Project-ToyMarker--"


def classify_error(text: str) -> str:
    if "timed out" in text:
        return "timeout"
    if (
        "schema validation" in text
        or "invalid arguments" in text
        or "invalid-input" in text
    ):
        return "invalid-input"
    if "[brief-gate]" in text:
        return "brief-gate"
    if "sealed contract" in text or "contract-tampered" in text:
        return "sealed-contract"
    if "at most 8" in text:
        return "batch-limit"
    return "other"


def load_events(session_id: str) -> list[dict]:
    path = BASE / session_id / "session.v4.jsonl.zstd"
    raw = subprocess.run(["zstdcat", str(path)], capture_output=True, check=True).stdout
    return [json.loads(line) for line in raw.splitlines() if line.strip()]


def audit(key: str, meta: dict) -> dict:
    events = load_events(meta["id"])
    calls = {}
    for event in events:
        if event["type"] == "tool/call":
            calls[event["data"]["callId"]] = {
                **event["data"],
                "time": event["time"],
            }

    results_by_call = {}
    for event in events:
        if event["type"] == "tool/result":
            message = event["data"]["message"]
            call_id = message.get("toolCallId")
            if call_id in calls:
                calls[call_id]["result_time"] = event["time"]
                calls[call_id]["is_error"] = bool(message.get("isError"))
                calls[call_id]["error_text"] = " ".join(
                    block.get("text", "")
                    for block in message.get("content", [])
                    if block.get("type") == "text"
                )
                results_by_call[call_id] = message

    steps = Counter()
    input_tokens = output_tokens = total_tokens = 0
    turns = defaultdict(
        lambda: {"steps": 0, "step_seconds": 0.0, "total_tokens": 0}
    )
    step_starts = {}
    step_seconds = 0.0
    for event in events:
        data = event.get("data", {})
        if event["type"] == "step/start":
            step_starts[(data.get("turn"), data.get("step"))] = event["time"]
        elif event["type"] == "step/end":
            key_step = (data.get("turn"), data.get("step"))
            if key_step in step_starts:
                seconds = (event["time"] - step_starts[key_step]) / 1000
                step_seconds += seconds
                turns[data.get("turn")]["step_seconds"] += seconds
        elif event["type"] == "assistant/message":
            usage = event.get("usage") or data.get("usage") or {}
            input_tokens += usage.get("inputTokens", 0)
            output_tokens += usage.get("outputTokens", 0)
            total_tokens += usage.get("totalTokens", 0)
            turns[data.get("turn")]["steps"] += 1
            turns[data.get("turn")]["total_tokens"] += usage.get("totalTokens", 0)

    error_categories = Counter()
    timeout_seconds = 0.0
    timeout_rows = []
    for call in calls.values():
        if not call.get("is_error"):
            continue
        text = call.get("error_text", "")
        category = classify_error(text)
        error_categories[category] += 1
        if category == "timeout":
            elapsed = (call["result_time"] - call["time"]) / 1000
            timeout_seconds += elapsed
            timeout_rows.append(
                {
                    "tool": call["name"],
                    "turn": call.get("turn"),
                    "step": call.get("step"),
                    "elapsed_min": round(elapsed / 60, 1),
                    "message": text.splitlines()[0][:160],
                }
            )

    tool_counts = Counter(call["name"] for call in calls.values())
    action_counts = defaultdict(Counter)
    harness_bash = 0
    for call in calls.values():
        try:
            args = json.loads(call["arguments"])
        except Exception:
            args = {}
        if call["name"] == "cad_assembly":
            action_counts["cad_assembly"][args.get("action")] += 1
        elif call["name"] == "cad_deliver":
            action_counts["cad_deliver"][args.get("action")] += 1
        elif call["name"] == "cad_see":
            action_counts["cad_see"][args.get("action")] += 1
        if call["name"] == "bash":
            command = args.get("command", "")
            if "dsh-cad-harness" in command:
                harness_bash += 1

    images = []
    for call in calls.values():
        if call["name"] != "read_image":
            continue
        try:
            args = json.loads(call["arguments"])
        except Exception:
            args = {}
        images.append(args.get("file_path") or args.get("image_path") or args.get("path"))
    image_counts = Counter(images)

    wall_seconds = (
        max(e["time"] for e in events if e.get("time"))
        - min(e["time"] for e in events if e.get("time"))
    ) / 1000
    n_steps = sum(turns[t]["steps"] for t in turns)
    return {
        "id": meta["id"],
        "title": meta["title"],
        "path": str(BASE / meta["id"] / "session.v4.jsonl.zstd"),
        "span_hours": round(wall_seconds / 3600, 2),
        "step_hours": round(step_seconds / 3600, 2),
        "steps": n_steps,
        "tool_calls": sum(tool_counts.values()),
        "tool_counts": dict(tool_counts),
        "tokens": {
            "input_uncached": input_tokens,
            "output": output_tokens,
            "total": total_tokens,
            "total_per_step": round(total_tokens / max(n_steps, 1)),
            "uncached_per_step": round((input_tokens + output_tokens) / max(n_steps, 1)),
        },
        "tool_errors": dict(error_categories),
        "timeouts": {
            "count": len(timeout_rows),
            "elapsed_minutes": round(timeout_seconds / 60, 1),
            "rows": timeout_rows,
        },
        "read_image": {
            "calls": len(images),
            "unique": len(set(images)),
            "top": [
                {"path": path, "count": count}
                for path, count in image_counts.most_common(5)
            ],
        },
        "harness_bash_calls": harness_bash,
        "cad_actions": {k: dict(v) for k, v in action_counts.items()},
        "turns": {
            str(turn): {
                "steps": values["steps"],
                "step_hours": round(values["step_seconds"] / 3600, 2),
                "total_tokens_m": round(values["total_tokens"] / 1_000_000, 1),
            }
            for turn, values in sorted(turns.items())
        },
        "llm_retries": dict(
            Counter(
                event["data"].get("failure", {}).get("code")
                for event in events
                if event["type"] == "llm/retry"
            )
        ),
        "compactions": sum(
            1 for event in events if event["type"] == "compaction/summary"
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    summary = {key: audit(key, meta) for key, meta in SESSIONS.items()}
    text = json.dumps(summary, ensure_ascii=False, indent=2)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
