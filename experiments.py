"""Bütün deneyleri çalıştırır ve sonuçları results/ altına yazar.

python experiments.py            # dil modeli önbellekten (yoksa Ollama'ya sorar)
python experiments.py --no-llm   # yalnızca klasik yöntemler
"""

from __future__ import annotations

import json
import random
import sys
import time

from maintkg.data import ROOT, load, split
from maintkg.llm import LLMMethod, available, timed_uncached
from maintkg.methods import DictionaryMethod, LogisticMethod, timed
from maintkg.metrics import entity_errors, evaluate

OUT = ROOT / "results"
CURVE_SIZES = (25, 50, 100, 200, 400, 860)


def record_json(r) -> dict:
    return {"entities": [list(e) for e in r.entities], "relations": [list(x) for x in r.relations]}


def learning_curve(train, dev_or_test, repeats: int = 3) -> list[dict]:
    points = []
    for n in CURVE_SIZES:
        runs = []
        for seed in range(repeats if n < len(train) else 1):
            sample = random.Random(seed).sample(train, n) if n < len(train) else train
            m = LogisticMethod().fit(sample)
            ev = evaluate(dev_or_test, [m.predict(r.tokens) for r in dev_or_test])
            runs.append((ev["entity"]["f1"], ev["relation"]["f1"]))
        points.append({"train_records": n, "entity_f1": round(sum(a for a, _ in runs) / len(runs), 2),
                       "relation_f1": round(sum(b for _, b in runs) / len(runs), 2), "runs": len(runs)})
        print("curve", points[-1], flush=True)
    return points


def main(use_llm: bool = True) -> None:
    s = split()
    train, test = s["train"], s["test"]
    silver = load("silver")
    methods = [
        ("dictionary", DictionaryMethod().fit(train), "Dictionary + rules", "train (860)"),
        ("logistic", LogisticMethod().fit(train), "Logistic regression", "train (860)"),
        ("logistic_silver", LogisticMethod().fit(train + silver), "Logistic regression + silver", "train + silver (7,860)"),
    ]
    llm = None
    if use_llm:
        llm = LLMMethod().fit(train)
        cached = all(f"{llm.model}|{llm.shots}|{r.text}" in llm.cache for r in test)
        if cached or available():
            methods.append(("llm", llm, "Local LLM (Qwen3 8B, 8-shot)", "8 similar train examples per record"))
        else:
            print("Ollama yok ve önbellek eksik: dil modeli atlandı.")
            llm = None

    results = {"split": {k: len(v) for k, v in s.items()}, "silver_records": len(silver), "methods": []}
    preds = {}
    for key, m, name, trained_on in methods:
        out, sec = timed(m, [r.tokens for r in test])
        if key == "llm":
            llm.save()
            sec = timed_uncached(llm, [r.tokens for r in test[:10]])
        ev = evaluate(test, out)
        ev.update(key=key, name=name, trained_on=trained_on, ms_per_record=round(1000 * sec, 2), errors=entity_errors(test, out))
        results["methods"].append(ev)
        preds[key] = out
        print(f"{name:32s} entity {ev['entity']['f1']:6.2f}  relation {ev['relation']['f1']:6.2f}  exact {ev['exact_records']:3d}  {ev['ms_per_record']} ms", flush=True)

    results["learning_curve"] = learning_curve(train, test)
    results["created"] = time.strftime("%Y-%m-%d %H:%M")
    OUT.mkdir(exist_ok=True)
    (OUT / "results.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    rows = [{"id": 968 + i, "tokens": g.tokens, "gold": record_json(g), **{k: record_json(p[i]) for k, p in preds.items()}}
            for i, g in enumerate(test)]
    (OUT / "test_predictions.json").write_text(json.dumps(rows), encoding="utf-8")
    print("yazıldı:", OUT / "results.json")


if __name__ == "__main__":
    main(use_llm="--no-llm" not in sys.argv)
