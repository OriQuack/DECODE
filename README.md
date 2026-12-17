# DECODE: Diagnosing Interpretability Failures in Automated Interpretation Process

DECODE is a visual analytics system that brings human oversight back into the
automated interpretation of LLM features. LLMs now write explanations for
sparse autoencoder (SAE) features and also score those explanations. DECODE
helps an analyst check that loop and attribute each failure to its source:
the SAE feature itself or the LLM explainer.

<!-- Teaser figure: add docs/teaser.png and uncomment the next line.
![DECODE interface](docs/teaser.png)
-->

The diagnosis runs in three stages. Each stage uses semi-automatic labeling:
the analyst labels a few seed instances, an SVM learns from them, and the
remaining instances are labeled in batches.

| Stage | Question | Categories |
|---|---|---|
| 1. Structural Soundness | Is a feature split incoherently across neighboring features? | Incoherent Splitting / Coherent Separation |
| 2. Explanation Adequacy | Do the explanations match the activating examples? | Well-Explained / Need Revision |
| 3. Failure Attribution | Why do the explanations fail? | Missed Syntax / Missed Context / Noisy Activation (or Well-Explained) |

Seeding follows three phases (prototype-first, uncertainty-first,
disagreement-first). Automatic labeling is done with **Apply by Threshold**,
**Apply by Boundary** and **Apply Safe Default**. The repository includes the
precomputed data for the paper's case study: 16,384 features of a Gemma Scope
SAE on Gemma-2-9B.

## Requirements

- Python 3.10 or newer (tested with 3.11)
- Node.js 20.19+ or 22.12+ (required by Vite 7)
- About 5 GB of free memory for the first backend start, about 2 GB afterwards
- No GPU is needed

## Quick start

Start the backend:

```bash
cd backend
pip install -r requirements.txt
python start.py
```

The API runs at http://127.0.0.1:8003 (interactive docs at `/docs`). The
first start takes a minute or two because it builds caches in `data/cache/`;
later starts take a few seconds. `requirements.txt` installs PyTorch; to skip
the large CUDA build, install the CPU build first with
`pip install torch --index-url https://download.pytorch.org/whl/cpu`.

In a second terminal, start the frontend:

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:3003. The development server forwards `/api` and
`/health` to the backend on port 8003.

`python start.py --help` lists the backend options (`--host`, `--port`,
`--reload`, `--log-level`, `--log-file`).

## Repository layout

```
backend/    FastAPI server: data loading, classifiers, seeding, consensus
frontend/   React + TypeScript + D3 interface
data/output Precomputed case-study data loaded by the backend
```

### Where the paper's components live

| Paper | Frontend (`frontend/src/components/`) | Backend (`backend/app/services/`) |
|---|---|---|
| Overview Panel, Sankey diagram (Sec. 3.4) | `SankeyDiagram.tsx`, `TagStagePanel.tsx`, `SelectionBar.tsx` | `feature_group_service.py` |
| Stage 1: Structural Soundness (Sec. 3.4.1) | `FeatureSplitView.tsx`, `FeatureSplitPairViewer.tsx` | `hierarchical_cluster_candidate_service.py`, `pair_similarity_service.py` |
| Stage 2: Explanation Adequacy (Sec. 3.4.2) | `QualityView.tsx`, `ExplanationPanel.tsx`, `ConsensusSection.tsx` | `classification_service.py`, `consensus_service.py` |
| Stage 3: Failure Attribution (Sec. 3.4.3) | `CauseView.tsx`, `CauseRadViz.tsx` | `classification_service.py` |
| Activating examples and highlights | `ActivationExamplePanel.tsx` | `activation_cache_service.py`, `highlight_service.py` |
| Seeding List (three-phase seeding) | `StageAccordionList.tsx` | `cold_start_service.py` (TypiClust), `committee_service.py` (query-by-committee with MLP and random forest) |
| Labeling View (automatic labeling) | `ThresholdTaggingPanel.tsx`, `DecisionMarginHistogram.tsx`, `BatchTaggingPanel.tsx` | `classification_service.py`, `histogram_service.py`, `svm_utils.py` |

**Download Results** at the end of Stage 3 exports the labels of all three
stages as JSON.

## Data

The backend reads the files in `data/output/`. They were produced by the
preprocessing described in Sec. 3.3 and the supplementary material; the
preprocessing code itself is not part of this repository.

| File | Rows | Contents |
|---|---|---|
| `features.parquet` | 49,152 | One row per feature and explainer: explanation text, interpretability scores (embedding, fuzz, detection), decoder similarity |
| `activation_display/` | 16,384 | Activating examples per feature, sampled by activation-strength quantile, with n-gram and semantic statistics |
| `activation_highlights/` | 310,252 | Token-level context and syntax highlights per activating example |
| `explanation_consensus.parquet` | 16,384 | Explainer consensus score and phrase clusters |
| `interfeature_similarity.parquet` | 474,054 | Similar-feature pairs with decoder, n-gram and semantic similarity |
| `svm_feature_metrics.parquet` | 16,384 | Per-feature metric vectors for the Stage 2 and 3 classifiers |
| `svm_pair_metrics.parquet` | 375,017 | Per-pair metric vectors for the Stage 1 classifier |
| `clustering_linkage.npy` | 16,383 | Hierarchical clustering of the decoder vectors (candidate pairs in Stage 1) |

`activation_display/` and `activation_highlights/` are split into parts under
50 MB so that they can be stored in Git; the backend reads every `*.parquet`
file in such a folder and concatenates them. To keep the data elsewhere, set
`DECODE_DATA_DIR` to a folder that contains `output/` with the same files.
The backend writes its caches to `<data dir>/cache/`.

Sources: the SAE is Gemma Scope
`gemma-scope-9b-pt-res / layer_30 / width_16k / average_l0_120`. Activating
examples and the GPT-4o mini and Gemini explanations come from
[Neuronpedia](https://www.neuronpedia.org). The Llama 3.1 70B explanations
and all interpretability scores were generated by the authors. These derived
data remain subject to the terms of their original sources (Gemma Scope,
Neuronpedia, the Llama 3.1 Community License, and the OpenAI and Google
terms for model outputs).

## Citation

```bibtex
@article{kim2027decode,
  title   = {{DECODE}: Diagnosing Interpretability Failures in Automated Interpretation Process},
  author  = {Kim, Dohyun and Lee, Jaeung and Hong, Donghee and Jo, Jaemin},
  journal = {IEEE Transactions on Visualization and Computer Graphics},
  year    = {2027},
  note    = {To appear. Presented at IEEE PacificVis 2027}
}
```

## License

The code is released under the MIT License (see `LICENSE`). The data in
`data/output/` are covered by the terms listed under [Data](#data).
