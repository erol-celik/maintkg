"""Altın + gümüş setten (8.076 kayıt) bilgi grafı.

Düğüm: küçük harfe ve basit tekile indirgenmiş ifade + üst tür (ör. "engine" / PhysicalObject).
Kenar: uzman ya da doğrulanmış ilişki; ağırlık = ilişkinin geçtiği kayıt sayısı.
Her ekipman için bir profil çıkarılır: sorunlar, yapılan işler, parçaları, bağlı olduğu bütün,
ve aynı kayıtta birlikte geçen "sorun -> iş" çiftleri.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict

from .data import ROOT, Record, load

OUT = ROOT / "web" / "data" / "graph.json"
KEEP_S = {"needs", "does", "has", "is", "was", "loss", "bus", "gas", "brass", "glass", "chassis", "cross", "lens", "series", "axis", "status", "hydraulics", "electrics"}


def singular(word: str) -> str:
    if word in KEEP_S or len(word) <= 3 or word.endswith(("ss", "us", "is")):
        return word
    if word.endswith("ies") and len(word) > 4:
        return word[:-3] + "y"
    if word.endswith(("ches", "shes", "xes", "sses")):
        return word[:-2]
    return word[:-1] if word.endswith("s") else word


def normalize(tokens: list[str], kind: str) -> str:
    words = [w for w in tokens if w != "<id>"]
    if words and kind != "Property":
        words[-1] = singular(words[-1])
    return " ".join(words)


def collect(records: list[tuple[str, Record]]) -> tuple:
    """Ham sayımlar: düğüm geçişleri, kenarlar (ağırlık + örnek), ekipman profilleri, örnek kayıtlar."""
    mentions = Counter()  # (ad, tür) -> kayıt sayısı
    edges = defaultdict(lambda: {"n": 0, "examples": []})
    profile = defaultdict(lambda: defaultdict(Counter))
    examples = defaultdict(list)
    for source, r in records:
        names = [(normalize(r.tokens[s:e], t), t) for s, e, t in r.entities]
        for node in set(names):
            if node[0]:
                mentions[node] += 1
                if node[1] == "PhysicalObject" and len(examples[node[0]]) < 5:
                    examples[node[0]].append(r.text.replace("<id> ", ""))
        problems, works = defaultdict(set), defaultdict(set)
        for h, t, rel in set(r.relations):
            if h >= len(names) or t >= len(names) or not names[h][0] or not names[t][0]:
                continue
            (hn, ht), (tn, tt) = names[h], names[t]
            key = (hn, ht, rel, tn, tt)
            edge = edges[key]
            edge["n"] += 1
            if len(edge["examples"]) < 3:
                edge["examples"].append(r.text.replace("<id> ", ""))
            if tt == "PhysicalObject" and rel in ("hasPatient", "hasAgent"):
                group = {"State": "problems", "Process": "problems", "Activity": "work"}.get(ht)
                if group:
                    profile[tn][group][hn] += 1
                    (problems if group == "problems" else works)[tn].add(hn)
            if rel == "hasPart" and ht == tt == "PhysicalObject":
                profile[hn]["parts"][tn] += 1
                profile[tn]["part_of"][hn] += 1
            if rel == "isA" and ht == tt == "PhysicalObject":
                profile[hn]["is_a"][tn] += 1
                profile[tn]["kinds"][hn] += 1
        for obj in problems:
            for p in problems[obj]:
                for w in works.get(obj, ()):
                    profile[obj]["fixes"][f"{p} → {w}"] += 1

    return mentions, edges, profile, examples


def build(records: list[tuple[str, Record]], min_count: int = 3, top_k: int = 8) -> dict:
    mentions, edges, profile, examples = collect(records)
    objects = {name: n for (name, kind), n in mentions.items() if kind == "PhysicalObject" and n >= min_count}
    ranked = sorted(objects, key=lambda k: (-objects[k], k))
    out_objects = {}
    for name in ranked:
        p = profile.get(name, {})
        out_objects[name] = {
            "records": objects[name],
            **{g: p[g].most_common(top_k) for g in ("problems", "work", "fixes", "parts", "part_of", "kinds", "is_a") if g in p},
            "examples": examples[name][:4],
        }
    kinds = Counter(kind for (_, kind) in mentions)
    rel_counts = Counter()
    for (_, _, rel, _, _), e in edges.items():
        rel_counts[rel] += e["n"]
    top_edges = sorted(edges.items(), key=lambda kv: -kv[1]["n"])[:60]
    return {
        "records": len(records),
        "sources": dict(Counter(src for src, _ in records)),
        "nodes": len(mentions),
        "nodes_by_type": dict(kinds.most_common()),
        "edges": len(edges),
        "relation_mentions": dict(rel_counts.most_common()),
        "objects": out_objects,
        "top_edges": [{"head": h, "head_type": ht, "rel": rel, "tail": t, "tail_type": tt, **e} for (h, ht, rel, t, tt), e in top_edges],
    }


def main() -> dict:
    records = [("gold", r) for r in load("gold")] + [("silver", r) for r in load("silver")]
    graph = build(records)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(graph, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{graph['records']} kayıt, {graph['nodes']} düğüm, {graph['edges']} kenar, {len(graph['objects'])} ekipman profili -> {OUT}")
    return graph


if __name__ == "__main__":
    main()
