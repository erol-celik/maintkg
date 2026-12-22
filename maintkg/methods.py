"""Üç çıkarım yöntemi. Hepsi belirteç listesi alır, Record (varlıklar + ilişkiler) döndürür."""

from __future__ import annotations

import time
from collections import Counter, defaultdict

from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import LogisticRegression

from .data import Record
from .nesting import NestingRule
from .relations import CountRelations, LogisticRelations


class DictionaryMethod:
    """1. Sözlük + öğrenilmiş kural tablosu. En uzun eşleşme; bir ifade eğitimde çoğunlukla varlıksa sözlüğe girer."""

    name = "Dictionary + rules"
    key = "dictionary"

    def fit(self, data: list[Record], min_precision: float = 0.5) -> "DictionaryMethod":
        as_entity: dict[tuple, Counter] = defaultdict(Counter)
        for r in data:
            for s, e, t in r.entities:
                as_entity[tuple(r.tokens[s:e])][t] += 1
        lengths = {len(k) for k in as_entity}
        seen: Counter = Counter()
        for r in data:
            for n in lengths:
                for s in range(len(r.tokens) - n + 1):
                    k = tuple(r.tokens[s:s + n])
                    if k in as_entity:
                        seen[k] += 1
        self.lexicon = {k: c.most_common(1)[0][0] for k, c in as_entity.items() if sum(c.values()) / seen[k] >= min_precision}
        self.max_len = max(len(k) for k in self.lexicon)
        self.relations = CountRelations().fit(data)
        self.nesting = NestingRule().fit(data)
        return self

    def predict(self, tokens: list[str]) -> Record:
        ents, s = [], 0
        while s < len(tokens):
            for n in range(min(self.max_len, len(tokens) - s), 0, -1):
                t = self.lexicon.get(tuple(tokens[s:s + n]))
                if t:
                    ents.append((s, s + n, t))
                    s += n
                    break
            else:
                s += 1
        r = Record(tokens, self.nesting.expand(ents, tokens))
        r.relations = self.relations.predict(r)
        return r


def shape(w: str) -> str:
    if w.startswith("<"):
        return "SPECIAL"
    if w.isdigit():
        return "DIGIT"
    if not w.isalnum():
        return "PUNCT"
    return "MIXED" if any(ch.isdigit() for ch in w) else "WORD"


def token_features(tokens: list[str], i: int) -> dict:
    w = tokens[i]
    f = {"bias": 1, "w=" + w: 1, "shape=" + shape(w): 1, "suf3=" + w[-3:]: 1, "suf2=" + w[-2:]: 1, "pre3=" + w[:3]: 1,
         "len>3": int(len(w) > 3), "pos=" + ("first" if i == 0 else "last" if i == len(tokens) - 1 else "mid"): 1}
    for d in (-2, -1, 1, 2):
        j = i + d
        v = tokens[j] if 0 <= j < len(tokens) else ("<s>" if j < 0 else "</s>")
        f[f"w{d:+d}={v}"] = 1
    f[f"bigram-1={tokens[i - 1] if i else '<s>'}|{w}"] = 1
    f[f"bigram+1={w}|{tokens[i + 1] if i + 1 < len(tokens) else '</s>'}"] = 1
    return f


def bio(r: Record) -> list[str]:
    tags = ["O"] * len(r.tokens)
    for s, e, t in sorted(r.entities, key=lambda x: (x[0], -(x[1] - x[0]))):
        if all(tags[k] == "O" for k in range(s, e)):  # iç içe varlıklarda dıştaki kalır
            tags[s] = "B-" + t
            for k in range(s + 1, e):
                tags[k] = "I-" + t
    return tags


def spans(tags: list[str]) -> list[tuple[int, int, str]]:
    out, s, cur = [], None, None
    for i, tag in enumerate(tags + ["O"]):
        kind, _, t = tag.partition("-")
        if s is not None and (kind != "I" or t != cur):
            out.append((s, i, cur))
            s = cur = None
        if kind == "B" or (kind == "I" and s is None):  # başı olmayan I, yeni varlık başlatır
            s, cur = i, t
    return out


class LogisticMethod:
    """2. Klasik makine öğrenmesi: BIO etiketleyen lojistik regresyon + varlık çifti sınıflandırıcısı."""

    name = "Logistic regression"
    key = "logistic"

    def __init__(self, c: float = 16.0, rel_c: float = 8.0):
        self.c, self.rel_c = c, rel_c

    def fit(self, data: list[Record]) -> "LogisticMethod":
        X, y = [], []
        for r in data:
            tags = bio(r)
            for i in range(len(r.tokens)):
                X.append(token_features(r.tokens, i))
                y.append(tags[i])
        self.vec = DictVectorizer()
        self.model = LogisticRegression(C=self.c, max_iter=3000)
        self.model.fit(self.vec.fit_transform(X), y)
        self.relations = LogisticRelations(self.rel_c).fit(data)
        self.nesting = NestingRule().fit(data)
        return self

    def predict(self, tokens: list[str]) -> Record:
        if not tokens:
            return Record(tokens)
        tags = list(self.model.predict(self.vec.transform([token_features(tokens, i) for i in range(len(tokens))])))
        r = Record(tokens, self.nesting.expand(spans(tags), tokens))
        r.relations = self.relations.predict(r)
        return r


def timed(method, tokens_list: list[list[str]]) -> tuple[list[Record], float]:
    start = time.perf_counter()
    out = [method.predict(t) for t in tokens_list]
    return out, (time.perf_counter() - start) / max(len(tokens_list), 1)
