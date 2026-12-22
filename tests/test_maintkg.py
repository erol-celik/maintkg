"""MaintKG birim testleri: python -m pytest tests -q"""

import json

import pytest

from maintkg.data import Record, load, split, tokenize
from maintkg.graph import normalize, singular
from maintkg.llm import from_json, to_json
from maintkg.methods import DictionaryMethod, LogisticMethod, bio, spans
from maintkg.metrics import entity_errors, evaluate, prf
from maintkg.nesting import NestingRule
from maintkg.relations import pair_label, pairs


@pytest.fixture(scope="module")
def data():
    return split()


def test_split_matches_paper(data):
    assert [len(data[k]) for k in ("train", "dev", "test")] == [860, 108, 108]
    assert len(load("silver")) == 7000
    texts = lambda k: {r.text for r in data[k]}
    assert not (set(map(id, data["train"])) & set(map(id, data["test"])))
    assert len(texts("test")) > 100


def test_types_are_top_level(data):
    types = {t for r in data["train"] for *_, t in r.entities}
    assert types == {"PhysicalObject", "State", "Process", "Activity", "Property"}


def test_tokenize_keeps_placeholders_and_hyphens():
    assert tokenize("<id> Replace O-Ring, L/H side") == ["<id>", "replace", "o-ring", ",", "l", "/", "h", "side"]
    assert tokenize("   ") == []


def test_prf_and_perfect_score(data):
    assert prf(0, 0, 0)["f1"] == 0.0
    ev = evaluate(data["test"], data["test"])
    assert ev["entity"]["f1"] == 100.0 and ev["relation"]["f1"] == 100.0 and ev["exact_records"] == 108


def test_strict_relation_ignores_entity_type():
    gold = Record(["a", "b"], [(0, 1, "Activity"), (1, 2, "PhysicalObject")], [(0, 1, "hasPatient")])
    pred = Record(["a", "b"], [(0, 1, "State"), (1, 2, "PhysicalObject")], [(0, 1, "hasPatient")])
    ev = evaluate([gold], [pred])
    assert ev["relation"]["f1"] == 100.0 and ev["entity"]["f1"] == 50.0
    assert entity_errors([gold], [pred]) == {"wrong type": 1}


def test_bio_roundtrip_keeps_outer_entity():
    r = Record(["air", "filters", "plugged"], [(0, 2, "PhysicalObject"), (1, 2, "PhysicalObject"), (2, 3, "State")])
    assert bio(r) == ["B-PhysicalObject", "I-PhysicalObject", "B-State"]
    assert spans(bio(r)) == [(0, 2, "PhysicalObject"), (2, 3, "State")]
    assert spans(["I-State", "O"]) == [(0, 1, "State")]


def test_pair_labels_carry_direction():
    r = Record(["x", "y"], [(1, 2, "PhysicalObject"), (0, 1, "Activity")], [(1, 0, "hasPatient")])
    (i, j), = list(pairs(r.entities))
    assert (i, j) == (1, 0) and pair_label(r, i, j) == ">hasPatient"


def test_nesting_rule_adds_inner_entity(data):
    rule = NestingRule().fit(data["train"])
    out = rule.expand([(0, 2, "PhysicalObject")], ["air", "filters"])
    assert (1, 2, "PhysicalObject") in out


@pytest.mark.parametrize("method", [DictionaryMethod, LogisticMethod])
def test_methods_beat_floor_on_dev(data, method):
    m = method().fit(data["train"])
    ev = evaluate(data["dev"], [m.predict(r.tokens) for r in data["dev"]])
    assert ev["entity"]["f1"] > 55 and ev["relation"]["f1"] > 15
    assert m.predict([]).entities == []
    assert m.predict(["zzzz"]).relations == []


def test_llm_json_roundtrip(data):
    for r in data["train"][:50]:
        back = from_json(r.tokens, json.loads(json.dumps(to_json(r))), tokenize)
        assert evaluate([r], [back])["entity"]["f1"] == 100.0


def test_llm_bad_answer_is_ignored():
    r = from_json(["replace", "hose"], {"entities": [{"text": "pump", "type": "PhysicalObject"}, {"text": "hose", "type": "Nope"},
                                                     {"text": "replace", "type": "Activity"}],
                                        "relations": [{"head": 2, "tail": 0, "type": "hasPatient"}, {"head": 9, "tail": 2, "type": "isA"}]},
                  tokenize)
    assert r.entities == [(0, 1, "Activity")] and r.relations == []


def test_graph_normalization():
    assert singular("hoses") == "hose" and singular("batteries") == "battery" and singular("gas") == "gas"
    assert normalize(["<id>", "steering", "hoses"], "PhysicalObject") == "steering hose"
    assert normalize(["needs"], "State") == "needs"


@pytest.fixture(scope="module")
def knowledge():
    from maintkg.insight import Knowledge
    return Knowledge()


def test_variants_cover_inflections(knowledge):
    assert "replace" in knowledge.variants("replaced")
    assert "leak" in knowledge.variants("leaking")
    assert "replaced" in knowledge.variants("replace")


def test_place_links_note_to_graph(knowledge):
    r = Record(["replace", "blown", "steering", "hose"], [(0, 1, "Activity"), (1, 2, "State"), (2, 4, "PhysicalObject")],
               [(0, 2, "hasPatient"), (1, 2, "hasPatient")])
    p = knowledge.place(r)
    assert p["focus"] in ("steering hose", "hose")
    assert any(e["records"] > 0 for e in p["edges"])
    assert p["history"] and p["history"][0]["problem"] == "blown" and p["history"][0]["work"]


def test_place_without_equipment(knowledge):
    p = knowledge.place(Record(["zzzz"], [], []))
    assert p["focus"] is None and p["edges"] == []


def test_similar_skips_identical_text(knowledge):
    out = knowledge.similar("replace blown steering hose")
    assert len(out) == 5 and all(x["text"].lower() != "replace blown steering hose" for x in out)
    assert out == sorted(out, key=lambda x: -x["score"])


def test_punctuation_is_never_an_entity():
    from maintkg.service import drop_punctuation
    r = Record(["bolts", ",", "tighten"], [(0, 1, "PhysicalObject"), (1, 2, "PhysicalObject"), (2, 3, "Activity")], [(1, 0, "hasPart"), (2, 0, "hasPatient")])
    out = drop_punctuation(r)
    assert out.entities == [(0, 1, "PhysicalObject"), (2, 3, "Activity")] and out.relations == [(1, 0, "hasPatient")]


def test_map_file_matches_the_graph():
    from maintkg.data import ROOT
    from maintkg.map import HEIGHT, WIDTH
    m = json.loads((ROOT / "web/data/map.json").read_text(encoding="utf-8"))
    g = json.loads((ROOT / "web/data/graph.json").read_text(encoding="utf-8"))
    assert m["notes"] == g["records"] == 8076
    assert {n[0]: n[1] for n in m["nodes"]} == {k: v["records"] for k, v in g["objects"].items()}
    assert all(0 <= x <= WIDTH and 0 <= y <= HEIGHT and 0 <= first < m["notes"] for _, _, x, y, first in m["nodes"])
    assert all(a != b and n > 0 and max(a, b) < len(m["nodes"]) for a, b, n in m["links"])
    names = {n[0] for n in m["nodes"]}
    assert len(m["stream"]) > 50 and all(name in names for _, name, _ in m["stream"])
