"""Web demosunun okuduğu veri dosyalarını web/data/ altına yazar."""

from __future__ import annotations

import json
import shutil
from collections import Counter

from .data import DATA, ROOT, load, split

WEB = ROOT / "web" / "data"


def fine_classes() -> int:
    """Şemadaki bütün varlık sınıfları (224)."""
    scheme = json.loads((DATA / "scheme.json").read_text(encoding="utf-8"))
    count = lambda node: 1 + sum(count(k) for k in node.get("children", []))
    return sum(count(r) for r in scheme["entity"])


def record_json(r, i=None) -> dict:
    d = {"tokens": r.tokens, "entities": [list(e) for e in r.entities], "relations": [list(x) for x in r.relations]}
    if i is not None:
        d["id"] = i
    return d


EXAMPLES = ["hydraulic hose blown on loader, replaced", "engine overheating, investigate", "bucket tooth missing, replace",
            "radiator hose leaking, change out", "air conditioner not cold",
            "replace leaking hydraulic pump seal", "brake pads worn, replace", "repair cracked baffle in hydraulic tank"]


def build_examples() -> None:
    """Örnek cümlelerin hazır çıktıları: demo sunucusuz (çift tıklayarak) açıldığında da örnekler çalışsın."""
    from .service import Service
    svc = Service(silver_in_background=False)
    svc.check_llm()
    out = {t: {"analyze": svc.analyze(t), "compare": svc.compare(t)} for t in EXAMPLES}
    svc.llm.save()
    (WEB / "examples.json").write_text(json.dumps(out), encoding="utf-8")
    print("examples:", len(out), "LLM:", svc.llm_ok)


def main() -> None:
    WEB.mkdir(parents=True, exist_ok=True)
    gold, silver, s = load("gold"), load("silver"), split()
    examples = [record_json(r, i) for i, r in enumerate(s["train"])
                if 4 <= len(r.tokens) <= 9 and len(r.relations) >= 3 and len({t for *_, t in r.entities}) >= 3][:40]
    stats = {
        "gold": len(gold), "silver": len(silver), "split": {k: len(v) for k, v in s.items()},
        "fine_classes": fine_classes(),
        "entities": dict(Counter(t for r in gold for *_, t in r.entities).most_common()),
        "relations": dict(Counter(t for r in gold for *_, t in r.relations).most_common()),
        "tokens_per_record": round(sum(len(r.tokens) for r in gold) / len(gold), 1),
        "entities_per_record": round(sum(len(r.entities) for r in gold) / len(gold), 1),
        "nested_entities": sum(1 for r in gold for a in r.entities for b in r.entities if a != b and a[0] <= b[0] and b[1] <= a[1]),
        "examples": examples,
    }
    (WEB / "dataset.json").write_text(json.dumps(stats), encoding="utf-8")
    for name in ("results.json",):
        src = ROOT / "results" / name
        if src.exists():
            shutil.copy(src, WEB / name)
    bundle = {name: json.loads((WEB / name).read_text(encoding="utf-8"))
              for name in ("dataset.json", "graph.json", "map.json", "results.json", "examples.json") if (WEB / name).exists()}
    head = "// file:// ile açıldığında kullanılan veri kopyası (python -m maintkg.site üretir)\nwindow.MAINTKG_DATA = "
    (WEB / "bundle.js").write_text(head + json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print("web/data:", sorted(p.name for p in WEB.iterdir()), "classes:", stats["fine_classes"])


if __name__ == "__main__":
    import sys
    WEB.mkdir(parents=True, exist_ok=True)
    if "--examples" in sys.argv or not (WEB / "examples.json").exists():
        build_examples()
    main()
