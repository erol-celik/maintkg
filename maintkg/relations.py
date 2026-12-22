"""Varlık çiftlerinden ilişki çıkarımı: ortak özellikler ve iki ilişki modeli (sayım tablosu ve lojistik regresyon)."""

from __future__ import annotations

from collections import Counter, defaultdict

from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import LogisticRegression

from .data import Record

NONE = "none"


def gap_bucket(n: int) -> str:
    return str(n) if n < 3 else "3+"


def pairs(entities: list[tuple[int, int, str]]):
    """Kayıttaki sıralı her varlık çifti (i önce gelir)."""
    order = sorted(range(len(entities)), key=lambda k: (entities[k][0], entities[k][1]))
    for a in range(len(order)):
        for b in range(a + 1, len(order)):
            yield order[a], order[b]


def pair_label(r: Record, i: int, j: int) -> str:
    for h, t, rel in r.relations:
        if (h, t) == (i, j):
            return f">{rel}"
        if (h, t) == (j, i):
            return f"<{rel}"
    return NONE


def add_relation(rels: list, i: int, j: int, label: str) -> None:
    if label == NONE:
        return
    rel = label[1:]
    rels.append((i, j, rel) if label[0] == ">" else (j, i, rel))


class CountRelations:
    """Eğitim setinden sayılan tablo: (tür i, tür j, aradaki mesafe) -> en sık etiket."""

    def fit(self, data: list[Record]) -> "CountRelations":
        table: dict[tuple, Counter] = defaultdict(Counter)
        for r in data:
            for i, j in pairs(r.entities):
                table[self.key(r, i, j)][pair_label(r, i, j)] += 1
        self.table = {k: c.most_common(1)[0][0] for k, c in table.items()}
        return self

    @staticmethod
    def key(r: Record, i: int, j: int) -> tuple:
        a, b = r.entities[i], r.entities[j]
        return a[2], b[2], gap_bucket(max(0, b[0] - a[1])), nested(a, b)

    def predict(self, r: Record) -> list:
        rels = []
        for i, j in pairs(r.entities):
            add_relation(rels, i, j, self.table.get(self.key(r, i, j), NONE))
        return rels


def nested(a: tuple, b: tuple) -> bool:
    return (a[0] <= b[0] and b[1] <= a[1]) or (b[0] <= a[0] and a[1] <= b[1])


def pair_features(r: Record, i: int, j: int) -> dict:
    a, b = r.entities[i], r.entities[j]
    words = lambda e: " ".join(r.tokens[e[0]:e[1]])
    between = r.tokens[a[1]:b[0]]
    f = {"types": f"{a[2]}>{b[2]}", "gap": gap_bucket(len(between)), f"ta={a[2]}": 1, f"tb={b[2]}": 1,
         "wa=" + words(a): 1, "wb=" + words(b): 1, "head_a=" + r.tokens[a[1] - 1]: 1, "head_b=" + r.tokens[b[1] - 1]: 1,
         "adjacent": int(not between), "nested": int(nested(a, b)), "n_between_entities": sum(1 for e in r.entities if a[1] <= e[0] and e[1] <= b[0])}
    for w in between[:6]:
        f["between=" + w] = 1
    if b[1] < len(r.tokens):
        f["after_b=" + r.tokens[b[1]]] = 1
    return f


class LogisticRelations:
    """Varlık çifti sınıflandırıcısı (lojistik regresyon)."""

    def __init__(self, c: float = 2.0):
        self.c = c

    def fit(self, data: list[Record]) -> "LogisticRelations":
        X, y = [], []
        for r in data:
            for i, j in pairs(r.entities):
                X.append(pair_features(r, i, j))
                y.append(pair_label(r, i, j))
        self.vec = DictVectorizer()
        self.model = LogisticRegression(C=self.c, max_iter=2000)
        self.model.fit(self.vec.fit_transform(X), y)
        return self

    def predict(self, r: Record) -> list:
        ps = list(pairs(r.entities))
        if not ps:
            return []
        labels = self.model.predict(self.vec.transform([pair_features(r, i, j) for i, j in ps]))
        rels = []
        for (i, j), label in zip(ps, labels):
            add_relation(rels, i, j, label)
        return rels
