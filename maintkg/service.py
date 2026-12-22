"""Demo arka ucu: bir iş emrini çözümler (asıl model + graf bağlamı) ve istenince yöntemleri karşılaştırır.

demo.py canlı istekler için, site.py çevrimdışı örnekler için kullanır.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout

from .data import Record, load, split, tokenize
from .insight import Knowledge
from .llm import LLMMethod, available
from .methods import DictionaryMethod, LogisticMethod
from .metrics import evaluate

MAX_CHARS = 300
LLM_TIMEOUT = 60
NAMES = {"dictionary": "Dictionary + rules", "logistic": "Logistic regression", "logistic_silver": "Logistic regression + silver",
         "llm": "Local LLM (Qwen3 8B)"}


def as_json(r) -> dict:
    return {"entities": [list(e) for e in r.entities], "relations": [list(x) for x in r.relations]}


def drop_punctuation(r: Record) -> Record:
    """Yalnızca noktalama işaretinden oluşan varlıkları ve onlara bağlı ilişkileri atar."""
    keep = [i for i, (s, e, _) in enumerate(r.entities) if any(ch.isalnum() for ch in "".join(r.tokens[s:e]))]
    new = {old: k for k, old in enumerate(keep)}
    return Record(r.tokens, [r.entities[i] for i in keep], [(new[h], new[t], x) for h, t, x in r.relations if h in new and t in new])


class Service:
    def __init__(self, silver_in_background: bool = True) -> None:
        s = split()
        self.gold = {r.text.lower(): r for r in s["test"]}
        self.dictionary = DictionaryMethod().fit(s["train"])
        self.logistic = LogisticMethod().fit(s["train"])
        self.llm = LLMMethod().fit(s["train"])
        self.knowledge = Knowledge()
        self.silver = None
        self.llm_ok = False
        self.pool = ThreadPoolExecutor(max_workers=2)
        fit = lambda: setattr(self, "silver", LogisticMethod().fit(s["train"] + load("silver")))
        if silver_in_background:
            threading.Thread(target=fit, daemon=True).start()  # 7.860 kayıtla eğitim ~30 sn
        else:
            fit()

    def main_model(self):
        return ("logistic_silver", self.silver) if self.silver else ("logistic", self.logistic)

    def analyze(self, text: str) -> dict:
        """Asıl akış: ne anlaşıldı, grafta nereye oturuyor, geçmişte ne yapılmış, benzer kayıtlar."""
        tokens = tokenize(text[:MAX_CHARS])
        key, model = self.main_model()
        r = drop_punctuation(model.predict(tokens))
        gold = self.gold.get(" ".join(tokens))
        return {"tokens": tokens, "main": {"key": key, "name": NAMES[key], **as_json(r)},
                "place": self.knowledge.place(r), "similar": self.knowledge.similar(" ".join(tokens)),
                "is_test_record": gold is not None}

    def compare(self, text: str, use_llm: bool = True) -> dict:
        """Aynı cümlede bütün yöntemler; cümle test setindense uzman etiketiyle puanlanır."""
        tokens = tokenize(text[:MAX_CHARS])
        gold = self.gold.get(" ".join(tokens))
        preds = {"dictionary": self.dictionary.predict(tokens), "logistic": self.logistic.predict(tokens)}
        if self.silver:
            preds["logistic_silver"] = self.silver.predict(tokens)
        out = {"tokens": tokens, "methods": {}, "gold": as_json(gold) if gold else None, "llm_error": None}
        if use_llm and self.llm_ok and tokens:
            future = self.pool.submit(self.llm.predict, tokens)
            try:
                preds["llm"] = future.result(timeout=LLM_TIMEOUT)
                self.llm.save()
            except FutureTimeout:
                out["llm_error"] = "The local model did not answer in time."
            except Exception as exc:  # noqa: BLE001 — model hatası demoyu durdurmasın
                out["llm_error"] = f"Local model error: {exc.__class__.__name__}"
        elif tokens:
            out["llm_error"] = "Local model (Ollama) is not running."
        for k, p in preds.items():
            item = as_json(p)
            if gold:
                ev = evaluate([gold], [p])
                item["score"] = {"entity_f1": ev["entity"]["f1"], "relation_f1": ev["relation"]["f1"]}
            out["methods"][k] = item
        return out

    def check_llm(self) -> bool:
        self.llm_ok = available()
        return self.llm_ok
