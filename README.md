# MaintKG: knowledge graphs from maintenance work orders

Group project for a data mining course.

Short technician notes ("replace blown implement hose") are turned into entities (equipment, states, processes,
activities, properties) and relations between them. A knowledge graph is built from 8,076 real work orders; a new
note is placed in that graph, with what was done before and the most similar past work orders. Three extraction
methods (four setups) are measured on 108 expert-annotated test records.

![Map of 8,076 maintenance notes](docs/images/map.png)

A new note is placed in the graph and answered from past work:

![A new note linked to earlier repairs](docs/images/note.png)

## Setup
Python 3.10+ is needed. Node.js and Chrome are only for the browser tests.
```
git clone https://github.com/erol-celik/maintkg.git
cd maintkg
pip install -r requirements.txt
ollama pull qwen3:8b          # optional, for the local LLM
```

## Run
```
DEMO.bat                      # or: python demo.py   -> http://127.0.0.1:8770
```
The local model needs [Ollama](https://ollama.com) with `qwen3:8b`; without it only the method comparison
loses its LLM row. Double-clicking `web/index.html` opens an offline copy: the example notes work, your own
text needs `python demo.py`.

## Reproduce
```
python experiments.py         # results/results.json, results/test_predictions.json (LLM answers cached)
python -m maintkg.graph       # web/data/graph.json
python -m maintkg.site        # web/data/*.json, offline bundle (add --examples to recompute the example notes)
python -m pytest tests -q     # unit tests (pip install pytest)
python -m maintkg.map         # web/data/map.json (layout of the map)
node tests/map_test.js        # the map: real mouse and keyboard in headless Chrome (demo.py must be running)
node tests/browser_test.js    # the details page: real clicks in headless Chrome (demo.py must be running)
```

## Results (108 expert-annotated test records)
| Method | Entity P / R / F1 | Relation P / R / F1 | Fully correct | Time / record |
|---|---|---|---|---|
| Dictionary + rules | 89.4 / 60.5 / 72.2 | 41.1 / 18.8 / 25.8 | 6 / 108 | <1 ms |
| Logistic regression | 73.4 / 77.8 / 75.5 | 37.8 / 49.6 / 42.9 | 24 / 108 | 1 ms |
| Logistic regression + 7,000 silver | 83.8 / 86.2 / 84.9 | 56.0 / 67.5 / 61.2 | 40 / 108 | 1 ms |
| Qwen3 8B, 8 retrieved examples | 82.4 / 83.6 / 83.0 | 52.1 / 53.8 / 52.9 | 44 / 108 | 2.5 s |

- Scores are micro-averaged. An entity counts only if its boundaries and type both match; a relation counts if its type
  and the boundaries of both entities match. "Fully correct" means every entity and relation of the record is right.
- The examples shown to Qwen3 come only from the training records.
- With 108 test records, small gaps between methods should not be read as a clear win.
- Full numbers, including scores per type and error kinds, are in `results/results.json`.

## Layout
- `maintkg/data.py`: loading and the dataset's published split (train 860 / dev 108 / test 108)
- `maintkg/metrics.py`: entity and relation P/R/F1, error types
- `maintkg/methods.py`: dictionary method and logistic regression tagger
- `maintkg/relations.py`, `maintkg/nesting.py`: relation classifiers, learned nesting rule
- `maintkg/llm.py`: local LLM with retrieved few-shot examples
- `maintkg/insight.py`: places a note in the graph, history of work, similar records (TF-IDF)
- `maintkg/service.py`: demo back end (`/api/analyze`, `/api/compare`)
- `maintkg/graph.py`: knowledge graph from gold + silver
- `maintkg/map.py`: layout of the map and the opening sequence
- `web/`: `index.html` is the map (add a note, watch it grow), `details.html` the technical page; no external requests
- `docs/TASARIM.md`: design notes (Turkish)

## Data
MaintIE (Bikaun et al., LREC-COLING 2024), MIT license, see `data/MAINTIE_LICENSE.md`.
Hyper-parameters were chosen on the dev set; the test records are never used for training or tuning.

The bundled IBM Plex fonts are under the SIL Open Font License 1.1.
