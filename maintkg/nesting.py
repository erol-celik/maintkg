"""İç içe varlıklar için veriden öğrenilen kural.

MaintIE'de "air filters" bir varlıksa, içindeki "filters" da çoğu zaman ayrı bir varlıktır ve aralarında
isA ilişkisi vardır. Eğitim setindeki iç içe varlıkların %93'ü bu biçimdedir (son kelime, aynı tür).
BIO etiketleme ve en uzun eşleşme iç içe varlık üretemez; bu kural o boşluğu doldurur.
"""

from __future__ import annotations

from collections import Counter

from .data import Record


class NestingRule:
    def fit(self, data: list[Record], min_rate: float = 0.5, min_count: int = 2) -> "NestingRule":
        nested, total = Counter(), Counter()
        for r in data:
            spans = set(r.entities)
            for s, e, t in r.entities:
                if e - s < 2:
                    continue
                for k in (1, 2):
                    if e - s > k:
                        key = (t, tuple(r.tokens[e - k:e]))
                        total[key] += 1
                        nested[key] += (e - k, e, t) in spans
        self.rules = {k for k, n in total.items() if n >= min_count and nested[k] / n >= min_rate}
        return self

    def expand(self, entities: list[tuple[int, int, str]], tokens: list[str]) -> list[tuple[int, int, str]]:
        out = list(entities)
        for s, e, t in entities:
            for k in (2, 1):
                inner = (e - k, e, t)
                if e - s > k and (t, tuple(tokens[e - k:e])) in self.rules and inner not in out:
                    out.append(inner)
                    break
        return out
