"""3. Yerel dil modeli (Qwen3 8B, Ollama). İnternet gerekmez.

Az örnekli istem: her kayıt için eğitim setinden en benzer 8 kayıt (TF-IDF kosinüs) örnek olarak verilir.
Model varlıkları metin olarak döndürür; metinler belirteç aralıklarına geri eşlenir.
Yanıtlar results/llm_cache.json içinde saklanır; aynı kayıt ikinci kez sorulmaz.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.request

from sklearn.feature_extraction.text import TfidfVectorizer

from .data import DATA, RELATIONS, TYPES, Record, ROOT

MODEL = "qwen3:8b"
URL = "http://127.0.0.1:11434"
CACHE = ROOT / "results" / "llm_cache.json"
K_SHOTS = 8

GUIDE = """You annotate short maintenance work orders from mining equipment. Return only JSON.

Entity types (mark the exact words from the text, keep the order they appear):
- PhysicalObject: equipment, parts, materials, substances, people roles (engine, air conditioner, hose, oil, fitter)
- State: a condition or fault (not working, broken, faulty, needs, low, worn, fault)
- Process: something happening by itself (leak, leaking, noise, overheating, vibration)
- Activity: work done by people (replace, change out, repair, inspect, service, check)
- Property: a measurable or visible property (crack, pressure, temperature)
An entity may sit inside a longer one: "air filters" is a PhysicalObject and "filters" inside it is also one.
"<id>" is a placeholder, never an entity.

Relations (head -> tail, use entity indexes from your list):
- hasPatient: an Activity, State or Process acts on an object (replace -> hose, not working -> thermostat)
- hasPart: whole -> part (air conditioner -> thermostat)
- isA: specific -> general for nested entities (air filters -> filters, overcharge fault -> fault)
- hasAgent: a Process or State caused by an object (leak -> door)
- contains: container -> content (differential -> oils)
- hasProperty: object -> Property (liner -> crack)"""

SCHEMA = {
    "type": "object", "required": ["entities", "relations"],
    "properties": {
        "entities": {"type": "array", "items": {"type": "object", "required": ["text", "type"], "properties": {
            "text": {"type": "string"}, "type": {"type": "string", "enum": list(TYPES)}}}},
        "relations": {"type": "array", "items": {"type": "object", "required": ["head", "tail", "type"], "properties": {
            "head": {"type": "integer"}, "tail": {"type": "integer"}, "type": {"type": "string", "enum": list(RELATIONS)}}}},
    },
}


def to_json(r: Record) -> dict:
    ents = [{"text": " ".join(r.tokens[s:e]), "type": t} for s, e, t in r.entities]
    return {"entities": ents, "relations": [{"head": h, "tail": t, "type": rel} for h, t, rel in r.relations]}


def locate(tokens: list[str], phrase: list[str], taken: set) -> tuple[int, int] | None:
    """Metindeki ilk serbest geçiş; yoksa ilk geçiş (iç içe varlık için)."""
    low = [t.lower() for t in tokens]
    hits = [s for s in range(len(low) - len(phrase) + 1) if low[s:s + len(phrase)] == phrase]
    for s in hits:
        if (s, s + len(phrase)) not in taken:
            return s, s + len(phrase)
    return None


def from_json(tokens: list[str], answer: dict, tokenize) -> Record:
    ents, index = [], {}
    taken: set = set()
    for k, item in enumerate(answer.get("entities", [])):
        phrase = tokenize(item.get("text", ""))
        span = locate(tokens, phrase, taken) if phrase else None
        if span and item.get("type") in TYPES:
            taken.add(span)
            index[k] = len(ents)
            ents.append((span[0], span[1], item["type"]))
    rels = []
    for item in answer.get("relations", []):
        h, t = index.get(item.get("head")), index.get(item.get("tail"))
        if h is not None and t is not None and h != t and item.get("type") in RELATIONS:
            key = (h, t, item["type"])
            if key not in rels:
                rels.append(key)
    return Record(tokens, ents, rels)


class LLMMethod:
    name = "Local LLM (Qwen3 8B)"
    key = "llm"

    def __init__(self, model: str = MODEL, shots: int = K_SHOTS):
        self.model, self.shots = model, shots
        self.lock = threading.Lock()
        self.cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}

    def fit(self, data: list[Record]) -> "LLMMethod":
        from .data import tokenize
        self.tokenize = tokenize
        self.train = data
        self.vec = TfidfVectorizer(analyzer=lambda text: text.split() + [w[:4] for w in text.split()])
        self.matrix = self.vec.fit_transform([r.text for r in data])
        return self

    def examples(self, tokens: list[str]) -> list[Record]:
        scores = (self.matrix @ self.vec.transform([" ".join(tokens)]).T).toarray().ravel()
        best = [i for i in scores.argsort()[::-1] if self.train[i].tokens != tokens][: self.shots]
        return [self.train[i] for i in reversed(best)]  # en benzeri sona, soruya en yakın yere

    def messages(self, tokens: list[str]) -> list[dict]:
        msgs = [{"role": "system", "content": GUIDE}]
        for r in self.examples(tokens):
            msgs += [{"role": "user", "content": r.text}, {"role": "assistant", "content": json.dumps(to_json(r))}]
        msgs.append({"role": "user", "content": " ".join(tokens)})
        return msgs

    def ask(self, tokens: list[str]) -> dict:
        key = f"{self.model}|{self.shots}|{' '.join(tokens)}"
        if key in self.cache:
            return self.cache[key]
        body = {"model": self.model, "messages": self.messages(tokens), "format": SCHEMA, "stream": False, "think": False,
                "keep_alive": "60m", "options": {"temperature": 0, "seed": 4416, "num_ctx": 4096}}
        req = urllib.request.Request(URL + "/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            answer = json.loads(json.load(resp)["message"]["content"])
        with self.lock:
            self.cache[key] = answer
        return answer

    def save(self) -> None:
        with self.lock:
            CACHE.parent.mkdir(exist_ok=True)
            CACHE.write_text(json.dumps(self.cache, ensure_ascii=False, indent=0), encoding="utf-8")

    def predict(self, tokens: list[str]) -> Record:
        if not tokens:
            return Record(tokens)
        return from_json(tokens, self.ask(tokens), self.tokenize)


def available(timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(URL + "/api/tags", timeout=timeout) as resp:
            return any(m["name"] == MODEL for m in json.load(resp)["models"])
    except OSError:
        return False


def timed_uncached(method: LLMMethod, tokens_list: list[list[str]]) -> float:
    """Önbelleksiz ortalama süre (birkaç kayıtla ölçülür)."""
    saved, method.cache = method.cache, {}
    start = time.perf_counter()
    for t in tokens_list:
        method.predict(t)
    method.cache = saved
    return (time.perf_counter() - start) / max(len(tokens_list), 1)
