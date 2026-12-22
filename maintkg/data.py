"""MaintIE verisini okur ve makaledeki bölmeyi yeniden üretir.

Makalenin create_datasets.py betiği `data` listesini karıştırıyor ama bölmeyi karıştırılmamış `output_data` üzerinden
yapıyor; bu yüzden bölme dosya sırasına göre: eğitim [:860], geliştirme [860:968], test [968:].
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TYPES = ("PhysicalObject", "State", "Process", "Activity", "Property")
RELATIONS = ("hasPatient", "hasPart", "isA", "hasAgent", "contains", "hasProperty")


@dataclass
class Record:
    tokens: list[str]
    entities: list[tuple[int, int, str]] = field(default_factory=list)  # (başlangıç, bitiş hariç, üst tür)
    relations: list[tuple[int, int, str]] = field(default_factory=list)  # (baş varlık sırası, kuyruk varlık sırası, tür)
    fine: list[str] = field(default_factory=list)  # varlıkların tam alt sınıf adı

    @property
    def text(self) -> str:
        return " ".join(self.tokens)


def _record(item: dict) -> Record:
    return Record(
        tokens=item["tokens"],
        entities=[(e["start"], e["end"], e["type"].split("/")[0]) for e in item["entities"]],
        relations=[(r["head"], r["tail"], r["type"].split("/")[-1]) for r in item["relations"]],
        fine=[e["type"] for e in item["entities"]],
    )


def load(name: str = "gold") -> list[Record]:
    return [_record(x) for x in json.loads((DATA / f"{name}_release.json").read_text(encoding="utf-8"))]


def split() -> dict[str, list[Record]]:
    gold = load("gold")
    n = len(gold)
    a, b = int(0.8 * n), int(0.9 * n)
    return {"train": gold[:a], "dev": gold[a:b], "test": gold[b:]}


TOKEN_RE = re.compile(r"<[a-z]+>[a-z0-9]*|[a-z0-9]+(?:[-'][a-z0-9]+)*|[^\sa-z0-9]", re.I)


def tokenize(text: str) -> list[str]:
    """Kullanıcının yazdığı metni verideki gibi küçük harfli belirteçlere böler."""
    return TOKEN_RE.findall(text.strip().lower())
