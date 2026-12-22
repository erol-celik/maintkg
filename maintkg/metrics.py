"""Ölçüm: varlık = sınırlar + tür; ilişki = tür + iki varlığın sınırları (varlık türüne bakılmaz)."""

from __future__ import annotations

from collections import Counter

from .data import Record


def entity_keys(r: Record) -> set[tuple]:
    return {(s, e, t) for s, e, t in r.entities}


def relation_keys(r: Record) -> set[tuple]:
    out = set()
    for h, t, rel in r.relations:
        if h < len(r.entities) and t < len(r.entities):
            hs, he, _ = r.entities[h]
            ts, te, _ = r.entities[t]
            out.add((hs, he, ts, te, rel))
    return out


def prf(tp: int, fp: int, fn: int) -> dict:
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    return {"p": round(100 * p, 2), "r": round(100 * r, 2), "f1": round(100 * (2 * p * r / (p + r) if p + r else 0.0), 2),
            "tp": tp, "fp": fp, "fn": fn}


def evaluate(gold: list[Record], pred: list[Record]) -> dict:
    """Mikro P/R/F1 ve sınıf bazında F1."""
    totals = {"entity": Counter(), "relation": Counter()}
    by_type = {"entity": {}, "relation": {}}
    exact = 0
    for g, p in zip(gold, pred, strict=True):
        for kind, keys in (("entity", entity_keys), ("relation", relation_keys)):
            gk, pk = keys(g), keys(p)
            totals[kind].update(tp=len(gk & pk), fp=len(pk - gk), fn=len(gk - pk))
            label = (lambda k: k[2]) if kind == "entity" else (lambda k: k[4])
            for k in gk | pk:
                c = by_type[kind].setdefault(label(k), Counter())
                c["tp" if k in gk and k in pk else "fp" if k in pk else "fn"] += 1
        exact += entity_keys(g) == entity_keys(p) and relation_keys(g) == relation_keys(p)
    return {
        "entity": prf(totals["entity"]["tp"], totals["entity"]["fp"], totals["entity"]["fn"]),
        "relation": prf(totals["relation"]["tp"], totals["relation"]["fp"], totals["relation"]["fn"]),
        "entity_by_type": {k: prf(v["tp"], v["fp"], v["fn"]) for k, v in sorted(by_type["entity"].items())},
        "relation_by_type": {k: prf(v["tp"], v["fp"], v["fn"]) for k, v in sorted(by_type["relation"].items())},
        "exact_records": exact,
        "records": len(gold),
    }


def entity_errors(gold: list[Record], pred: list[Record]) -> dict:
    """Varlık hatalarının türleri: sınır, tür, hem sınır hem tür, kaçırılan, fazladan."""
    out = Counter()
    for g, p in zip(gold, pred, strict=True):
        gk, pk = entity_keys(g), entity_keys(p)
        for s, e, t in pk - gk:
            overlap = [x for x in gk if x[0] < e and s < x[1]]
            if any((x[0], x[1]) == (s, e) for x in overlap):
                out["wrong type"] += 1
            elif any(x[2] == t for x in overlap):
                out["wrong boundary"] += 1
            elif overlap:
                out["wrong boundary and type"] += 1
            else:
                out["spurious"] += 1
        for s, e, t in gk - pk:
            if not any(x[0] < e and s < x[1] for x in pk):
                out["missed"] += 1
    return dict(out)
