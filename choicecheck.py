#!/usr/bin/env python3
"""Gate T22: the three choices under an answer (choices.json).

Every answer has exactly three, each leads to one thing that exists and is not the answer
itself, no two lead to the same place, and a label is short enough for one row on a phone.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).parent
LABEL_MAX = 40
KINDS = ("entry", "tool", "command")


def problems(choices, entries, commands):
    exists = {"entry": entries.__contains__, "command": commands.__contains__,
              "tool": lambda t: (ROOT / "tools" / t / "index.html").is_file()}
    bad = []
    for src, three in choices.items():
        if src not in entries:
            bad.append(f"{src}: no such answer")
        if len(three) != 3:
            bad.append(f"{src}: {len(three)} choices")
        seen = set()
        for c in three:
            kinds = [k for k in KINDS if k in c]
            label = c.get("label", "")
            if len(kinds) != 1 or set(c) != {"label", *kinds}:
                bad.append(f"{src}: {c} does not lead to one thing")
                continue
            to = (kinds[0], c[kinds[0]])
            if not exists[to[0]](to[1]):
                bad.append(f"{src}: {to[0]} {to[1]} does not exist")
            if to == ("entry", src):
                bad.append(f"{src}: leads to itself")
            if to in seen:
                bad.append(f"{src}: {to[1]} twice")
            seen.add(to)
            if not 0 < len(label) <= LABEL_MAX:
                bad.append(f"{src}: a label of {len(label)} characters, at most {LABEL_MAX}")
    return bad


def main():
    load = lambda f: json.loads((ROOT / f).read_text(encoding="utf-8"))
    entries = {e["id"] for e in load("faq.json")["entries"]}
    commands = {c["id"] for c in load("commands.json")["cards"]}
    choices = load("choices.json")["choices"]
    a, b = sorted(entries)[:2]
    ok = [{"label": "x", "entry": b}, {"label": "y", "command": sorted(commands)[0]}, {"label": "z", "tool": "calcolatore-subnet"}]
    wrong = {"unknown answer": {"no-such-id": ok}, "two choices": {a: ok[:2]}, "unknown target": {a: ok[:2] + [{"label": "z", "entry": "no-such-id"}]},
             "unknown tool": {a: ok[:2] + [{"label": "z", "tool": "no-such-tool"}]}, "itself": {a: ok[:2] + [{"label": "z", "entry": a}]},
             "same place twice": {a: ok[:2] + [ok[0]]}, "long label": {a: ok[:2] + [{"label": "z" * 41, "tool": "calcolatore-subnet"}]},
             "no target": {a: ok[:2] + [{"label": "z"}]}, "two targets": {a: ok[:2] + [{"label": "z", "entry": b, "tool": "calcolatore-subnet"}]}}
    blind = [name for name, c in wrong.items() if len(problems(c, entries, commands)) != 1]
    if problems({a: ok}, entries, commands):
        blind.append("a right list is refused")
    bad = problems(choices, entries, commands) if choices else ["choices.json is empty"]
    for line in bad:
        print("  " + line)
    for name in blind:
        print(f"  the gate does not see: {name}")
    print(f"{'FAIL' if blind else 'PASS'}  T22 self-test: {len(wrong) + 1 - len(blind)}/{len(wrong) + 1}")
    print(f"{'FAIL' if bad else 'PASS'}  T22 choices: {len(choices)} answers, {len(bad)} problems")
    return 1 if bad or blind else 0


if __name__ == "__main__":
    sys.exit(main())
