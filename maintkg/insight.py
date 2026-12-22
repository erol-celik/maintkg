"""Bir iş emrini bilgi grafına bağlar: grafta nereye oturuyor, geçmişte ne yapılmış, en benzer kayıtlar hangileri.

Demo (demo.py) ve çevrimdışı örnekler (site.py) aynı sınıfı kullanır.
"""

from __future__ import annotations

from collections import Counter

from sklearn.feature_extraction.text import TfidfVectorizer

from .data import Record, load
from .graph import collect, normalize

PROBLEM_TYPES = ("State", "Process")


class Knowledge:
    def __init__(self, records: list[tuple[str, Record]] | None = None, min_count: int = 3):
        if records is None:
            records = [("gold", r) for r in load("gold")] + [("silver", r) for r in load("silver")]
        self.mentions, self.edges, self.profile, _ = collect(records)
        self.objects = {n: c for (n, k), c in self.mentions.items() if k == "PhysicalObject" and c >= min_count}
        self.texts = [r.text.replace("<id> ", "").replace("<id>", "").strip() for _, r in records]
        self.sources = [src for src, _ in records]
        self.vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)
        self.matrix = self.vec.fit_transform(self.texts)

    # ------------------------------------------------------------ grafta yer
    @staticmethod
    def variants(name: str) -> list[str]:
        """Aynı sözcüğün çekimli biçimleri: replaced -> replace, leaking -> leak."""
        if not name:
            return [name]
        *rest, last = name.split()
        options = [last]
        if last.endswith("ed") and len(last) > 4:
            options += [last[:-1], last[:-2], last[:-3]]
        if last.endswith("ing") and len(last) > 5:
            options += [last[:-3], last[:-3] + "e"]
        if not last.endswith(("ed", "ing")):
            options += [last + "ed", last + "d", last + "ing", (last[:-1] if last.endswith("e") else last) + "ing"]
        return list(dict.fromkeys(" ".join(rest + [w]) for w in options))

    def canonical(self, name: str, kind: str) -> str:
        """Çekimli biçimi grafta en sık geçen biçime çevirir: replaced -> replace, cleaned -> clean."""
        if not name or self.mentions.get((name, kind), 0) >= 3:  # grafta yeterince geçiyorsa olduğu gibi kalır
            return name
        *rest, last = name.split()
        options = [last]
        if last.endswith("ed") and len(last) > 4:
            options += [last[:-1], last[:-2], last[:-3] if last[-3] == last[-4] else last[:-2]]
        if last.endswith("ing") and len(last) > 5:
            options += [last[:-3], last[:-3] + "e"]
        best = max(options, key=lambda w: self.mentions.get((" ".join(rest + [w]), kind), 0))
        return " ".join(rest + [best]) if self.mentions.get((" ".join(rest + [best]), kind), 0) else name

    def focus_name(self, name: str) -> str | None:
        if name in self.objects:
            return name
        head = name.split()[-1] if name else ""
        return head if head in self.objects else None

    def place(self, r: Record) -> dict:
        names = [(self.canonical(normalize(r.tokens[s:e], t), t), t) for s, e, t in r.entities]
        edges = []
        for h, t, rel in r.relations:
            if h < len(names) and t < len(names) and names[h][0] and names[t][0]:
                (hn, ht), (tn, tt) = names[h], names[t]
                n = max((self.edges[k]["n"] for v in self.variants(hn) if (k := (v, ht, rel, tn, tt)) in self.edges), default=0)
                edges.append({"head": hn, "head_type": ht, "rel": rel, "tail": tn, "tail_type": tt, "records": n})
        nodes = [{"name": n, "type": t, "records": self.mentions.get((n, t), 0)} for n, t in dict.fromkeys(names) if n]

        # odak ekipman: bir iş ya da sorunun hedefi olan, grafta en çok geçen nesne
        targets = {t for h, t, rel in r.relations if rel in ("hasPatient", "hasAgent") and t < len(names)}
        cands = [i for i, (n, t) in enumerate(names) if t == "PhysicalObject" and self.focus_name(n)]
        cands.sort(key=lambda i: (i not in targets, -self.objects[self.focus_name(names[i][0])]))
        if not cands:
            return {"nodes": nodes, "edges": edges, "focus": None}
        fi = cands[0]
        focus = self.focus_name(names[fi][0])
        prof = self.profile.get(focus, {})
        linked = lambda kinds, rels: [names[h][0] for h, t, rel in r.relations if t == fi and rel in rels and h < len(names) and names[h][1] in kinds]
        problems = linked(PROBLEM_TYPES, ("hasPatient", "hasAgent")) or [n for n, t in names if t in PROBLEM_TYPES]
        work = linked(("Activity",), ("hasPatient",)) or [n for n, t in names if t == "Activity"]
        parts = [names[t][0] for h, t, rel in r.relations if h == fi and rel == "hasPart" and t < len(names)]
        part_of = [names[h][0] for h, t, rel in r.relations if t == fi and rel == "hasPart" and h < len(names)]
        def resolve(group: str, n: str) -> list:
            """Odak ekipmanın profilinde en çok geçen çekim (blown/leaking/replace...)."""
            if group not in prof:
                return [n, 0]
            best = max(self.variants(n), key=lambda v: prof[group][v])
            return [best, prof[group][best]] if prof[group][best] else [n, 0]
        groups = {g: [resolve(g, n) for n in dict.fromkeys(items) if n]
                  for g, items in (("problems", problems), ("work", work), ("parts", parts), ("part_of", part_of))}

        problems = [n for n, _ in groups["problems"]]
        history, history_of = self.history(focus, problems), focus
        head = focus.split()[-1]
        if not any(h["work"] for h in history) and head != focus and head in self.objects:
            history, history_of = self.history(head, problems), head  # özel ekipmanın geçmişi az: genel türe bak
        return {
            "nodes": nodes, "edges": edges, "focus": focus, "focus_text": names[fi][0], "focus_records": self.objects[focus],
            "groups": groups, "history": history, "history_of": history_of,
            "usual_problems": prof["problems"].most_common(5) if "problems" in prof else [],
            "usual_work": prof["work"].most_common(5) if "work" in prof else [],
        }

    def history(self, obj: str, problems: list[str]) -> list[dict]:
        prof = self.profile.get(obj, {})
        fixes = prof.get("fixes", Counter())
        out = []
        for p in dict.fromkeys(problems):
            forms = set(self.variants(p))
            done = Counter()
            for k, v in fixes.items():
                if k.split(" → ")[0] in forms:
                    done[k.split(" → ")[1]] += v
            reported = sum(prof["problems"][f] for f in forms) if "problems" in prof else 0
            out.append({"problem": p, "reported": reported, "work": done.most_common(5)})
        return out

    # ------------------------------------------------------------ benzer kayıtlar
    def similar(self, text: str, k: int = 5) -> list[dict]:
        query = " ".join(w for w in text.split() if w != "<id>")
        scores = (self.matrix @ self.vec.transform([query]).T).toarray().ravel()
        out, seen = [], {query.strip().lower()}
        for i in scores.argsort()[::-1]:
            if scores[i] <= 0 or len(out) == k:
                break
            t = self.texts[i]
            if t.lower() in seen:
                continue
            seen.add(t.lower())
            out.append({"text": t, "source": self.sources[i], "score": round(float(scores[i]), 3)})
        return out
