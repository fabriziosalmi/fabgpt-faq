#!/usr/bin/env python3
"""Gate T13: validate scenes.json (atomic animated SVG scene registry).

Checks:
  S1 schema: every scene has valid entry_id in faq.json, valid archetype,
     2-5 nodes with non-empty labels, no dangling `ask` targets (optional).
  S2 no long dashes (T12 dashcheck parity) in any user-visible scene string.
"""
import json
import sys
from pathlib import Path
from dashcheck import violations_in_text

ROOT = Path(__file__).parent
ARCHETYPES = {
    "PipelineFlow",
    "CompareSplit",
    "ArchitectureStack",
    "DecisionRouter",
    "TimelineSequence",
    "ConceptSpotlight",
}


def main():
    spath = ROOT / "scenes.json"
    if not spath.exists():
        print("FAIL  S1 scenes.json missing")
        sys.exit(1)
    scenes = json.loads(spath.read_text(encoding="utf-8"))
    faq = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    valid_ids = {e["id"] for e in faq["entries"]}

    errs = []
    dash_errs = 0
    for eid, sc in scenes.items():
        if eid not in valid_ids:
            errs.append(f"unknown entry id '{eid}'")
        arch = sc.get("archetype")
        if arch not in ARCHETYPES:
            errs.append(f"{eid}: invalid archetype '{arch}'")
        nodes = sc.get("nodes") or []
        if not (2 <= len(nodes) <= 5):
            errs.append(f"{eid}: nodes count {len(nodes)} not in 2..5")
        for i, nd in enumerate(nodes):
            if not nd.get("label"):
                errs.append(f"{eid}.nodes[{i}]: missing label")
            for k in ("label", "sub", "badge", "ask"):
                v = nd.get(k)
                if v and violations_in_text(v):
                    dash_errs += 1
                    errs.append(f"{eid}.nodes[{i}].{k}: long dash violation")
        for k in ("title", "caption", "footnote"):
            v = sc.get(k)
            if v and violations_in_text(v):
                dash_errs += 1
                errs.append(f"{eid}.{k}: long dash violation")

    n = len(scenes)
    if errs:
        for e in errs[:20]:
            print("  FAIL:", e)
        print(f"FAIL  S1 scenes: {len(errs)} errors across {n} scenes")
        sys.exit(1)
    print(f"PASS  S1 scenes schema & integrity: {n}/{n} (100.0%, need 100%)")
    print(f"PASS  S2 scenes no long dashes: {n}/{n} (100.0%, need 100%)")
    print("SCENECHECK: PASS")


if __name__ == "__main__":
    main()
