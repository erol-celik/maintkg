"""Demo haritası: bütün ekipmanlar tek ekranda (web/data/map.json).

Yerleşim önceden hesaplanır, böylece harita her açılışta aynı görünür ve tarayıcı hesap yapmaz.
Açılış animasyonu için her ekipmanın ilk kez kaçıncı notta geçtiği ve örnek notlar da yazılır
(notlar sabit tohumla karıştırılır; veri dosyası alfabetik sıralı olduğu için).
"""

from __future__ import annotations

import json
import math
import random

import networkx as nx
import numpy as np

from .data import ROOT, Record, load
from .graph import collect, normalize

OUT = ROOT / "web" / "data" / "map.json"
WIDTH, HEIGHT = 1600, 820
LINKS = ("hasPart", "isA", "contains")


def radius(records: int) -> float:
    return 2.2 + 0.95 * math.sqrt(records)


def layout(full: nx.Graph, seed: int = 7) -> dict[str, tuple[float, float]]:
    main = max(nx.connected_components(full), key=len)
    g = nx.Graph()
    g.add_nodes_from((n, d) for n, d in full.nodes(data=True) if n in main)
    g.add_edges_from((a, b, d) for a, b, d in full.edges(data=True) if a in main)
    names = list(g)
    pos = nx.spring_layout(g, k=3.2 / math.sqrt(len(g)), iterations=300, weight="w", seed=seed)
    xy = np.array([pos[n] for n in names], dtype=float)
    # Merkezdeki yığılmayı açmak için eksenler sıralamaya yaklaştırılır (yarı yarıya), sonra çakışmalar giderilir.
    for a, size in ((0, WIDTH), (1, HEIGHT)):
        v = xy[:, a]
        rank = v.argsort().argsort() / (len(v) - 1)
        xy[:, a] = (0.45 * (v - v.min()) / (v.max() - v.min()) + 0.55 * rank) * size
    r = np.array([radius(g.nodes[n]["n"]) for n in names]) + 3.5
    for _ in range(250):
        d = xy[:, None] - xy[None]
        dist = np.hypot(d[..., 0], d[..., 1]) + np.eye(len(names)) * 1e9
        gap = r[:, None] + r[None] - dist
        push = np.where(gap > 0, gap / 2 / np.maximum(dist, 1e-6), 0)
        if not (gap > 0.5).any():
            break
        xy += (d * push[..., None]).sum(1) * 0.6
    xy -= xy.min(0)
    xy *= np.array([WIDTH, HEIGHT]) / xy.max(0)
    rng = np.random.default_rng(seed)  # ana parçaya bağlanmayan (az geçen) ekipmanlar en boş noktalara konur
    for n in full:
        if n not in main:
            c = rng.uniform((0, 0), (WIDTH, HEIGHT), (400, 2))
            best = c[np.hypot(*(c[:, None] - xy[None]).transpose(2, 0, 1)).min(1).argmax()]
            names.append(n)
            xy = np.vstack([xy, best])
    return {n: (round(float(x), 1), round(float(y), 1)) for n, (x, y) in zip(names, xy)}


def build(records: list[tuple[str, Record]], min_count: int = 3, sample: int = 90, seed: int = 11) -> dict:
    mentions, edges, _, _ = collect(records)
    keep = {n: c for (n, t), c in mentions.items() if t == "PhysicalObject" and c >= min_count}
    g = nx.Graph()
    for n, c in sorted(keep.items(), key=lambda kv: (-kv[1], kv[0])):
        g.add_node(n, n=c)
    for (a, ta, rel, b, tb), e in sorted(edges.items()):
        if rel in LINKS and ta == tb == "PhysicalObject" and a != b and a in keep and b in keep:
            w = g[a][b]["n"] if g.has_edge(a, b) else 0
            g.add_edge(a, b, n=w + e["n"], w=math.sqrt(w + e["n"]))
    pos = layout(g)

    order = list(range(len(records)))
    random.Random(seed).shuffle(order)
    first: dict[str, int] = {}
    stream = []
    for k, i in enumerate(order):
        r = records[i][1]
        names = [normalize(r.tokens[s:e], t) for s, e, t in r.entities if t == "PhysicalObject"]
        for n in names:
            if n in keep:
                first.setdefault(n, k)
        text = r.text.replace("<id> ", "").lstrip("- ").strip()
        hit = next((n for n in names if n in keep), None)
        if hit and "<" not in text and 12 <= len(text) <= 42 and len(stream) < sample and k >= len(stream) * len(records) / sample:
            stream.append([text, hit, k])
    index = {n: i for i, n in enumerate(g)}
    return {
        "notes": len(records), "width": WIDTH, "height": HEIGHT,
        "nodes": [[n, g.nodes[n]["n"], *pos[n], first[n]] for n in g],
        "links": [[index[a], index[b], d["n"]] for a, b, d in g.edges(data=True)],
        "stream": stream,
    }


def main() -> None:
    records = [("gold", r) for r in load("gold")] + [("silver", r) for r in load("silver")]
    data = build(records)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"harita: {len(data['nodes'])} ekipman, {len(data['links'])} bağlantı, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
