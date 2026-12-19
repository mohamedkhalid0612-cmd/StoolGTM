# Hosting the Laya model on Hugging Face (guide)

> Written 2026-12-02 from the public model card at <https://huggingface.co/convaiinnovations/laya> (read the same day). Laya is a **deferred P2 item** in the PRD (the LAYA filter, S4 and S6). Update 2026-12-04: a small local Laya reachability estimate IS built (CR-009: `lib/server/laya-client.ts`, `scripts/laya-service.py`, 127.0.0.1:8765, `/estimate`, no key, localhost only, display-only). The design in this guide (decide API on port 7860, API key, ICP-fit decisions) is NOT built; see CR-011 for the proposed path. Facts below come from the model card and are the authors' own claims; a few things could not be confirmed and are listed at the end.

## Local LYA-GTM-v1 qualification for Autopilot

Autopilot scores the shortlist against its ICP, then adds up to four excerpts from the company homepage and About page. It requires the website-evidence score to be at least 90% before starting research. Discover shows both the original score and the website-evidence score. Missing model results are retried on later passes. Manual confirmation and research use their existing rules.

Autopilot uses verified public LinkedIn activity from the decision-maker's previous 90 days. The draft uses professional topics to personalize its question. LAYA also receives bounded excerpts from verified posts. Discover shows the company-only and combined scores separately.

Autopilot checks the same current contact and ICP assessment before queueing outreach and before handing it to the companion. The company must fit the ICP, the decision-maker must have verified LinkedIn history, the evidence must show a clear need for a service the seller offers, and the combined LAYA score must be strictly above 90%. Older assessments without all checks require a fresh review.

Apply migrations 20261218040000, 20261218050000, and 20261218060000 through the normal Supabase migration process. Run the scorer on the same machine as the Next.js server. From the StoolGTM worktree, run:

```powershell
& 'D:\lya-gtm-v1\.venv-cuda\Scripts\python.exe' scripts/lya-gtm-service.py 'D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0'
```

The service loads the local checkpoint offline. Wait for `GET http://127.0.0.1:8766/health` to report `LYA-GTM-v1`. The checkpoint was trained and evaluated on synthetic leads. The cutoff is a model threshold and its precision on real leads has yet to be measured.

## 1. What Laya is (verified on the model card)

| Item | What the card says |
|------|--------------------|
| Repo | `convaiinnovations/laya` (Apache 2.0, not gated, pipeline tag text-classification) |
| What it does | Takes a **state** (a text, an email, or a dict such as `{from, subject, body}`) and **typed questions**, returns typed answers with probabilities in **one forward pass**. It does not write free text |
| Question types | `choice` (labels with descriptions), `score` (ordered labels), `noul` (yes probability) |
| Checkpoints | **English** at the repo root (ModernBERT-large, 421M, 512 context); **multilingual** in `multilingual/` or `convaiinnovations/laya-multilingual` (mmBERT-base, 322M, 1024 context, up to 8192); **typed-decisions** in `typed-decisions/` or `convaiinnovations/laya-typed-decisions` (ModernBERT-large, 421M, 1024 context, fine-tuned on the authors' benchmark) |
| Size | about 2.4 GB for all three; the English `model.safetensors` is about 0.8 GB |
| Speed | On a T4 GPU about 33 to 40 ms for one question, about 70 to 160 ms for ten in one batch. On CPU about 190 to 460 ms per request |
| SDK | `pip install laya` (Python 3.10 or newer). Extras: `laya[serve]`, `laya[onnx]`, `laya[fast]`, `laya[mcp]`, `laya[langchain]`. Uses its own package, not plain `transformers` classes |
| Server | `pip install "laya[serve]"` then `laya-serve` gives `POST /v1/systemone`. It binds `0.0.0.0` and has **no authentication unless `LAYA_API_KEY` is set** |

**Honest limits (from the card, important for our use):**
- Zero-shot the base checkpoints are close to chance (0.36 vs a 0.46 majority baseline). The card calls it "a fast base to specialise, not a zero-shot decision engine". The good number (0.766) is for the fine-tuned typed-decisions checkpoint on its own benchmark.
- Many labels hurt accuracy (77 labels: 0.425). Keep questions to a few labels.
- The models "ship over-confident"; refit the probabilities on your own data before using a cut-off.
- The English checkpoint is English only.

For StoolGTM this means: before Laya can decide "does this company fit the ICP", we need our own labelled examples (companies that did and did not fit), a fine-tune, calibrated cut-offs and a benchmark. That is why the PRD keeps it deferred.

## 2. Ways to host it on Hugging Face

| Option | When it fits | Cost and limits |
|--------|--------------|-----------------|
| **A. A Docker Space with a small API (recommended to start)** | Testing and low volume | Free CPU Space (about 2 vCPU, 16 GB RAM) can hold the 0.8 GB English checkpoint; it **sleeps when idle** and the first call is slow; a private Space needs a token. A paid CPU upgrade or a small GPU Space removes the sleeping |
| **B. Inference Endpoint (dedicated)** | Production: stable URL, token auth, scale to zero, choose CPU or GPU | Pay per hour while running. Needs a custom handler (see below), because Laya uses its own SDK, not a standard pipeline |
| **C. Serverless Inference API / Inference Providers** | Not recommended | The card does not say Laya is served there |

An official demo Space exists (`convaiinnovations/laya-demo`) but it is for trying the model, not for production use.

## 3. Option A step by step: a private Space with a `/decide` API

1. **Create the Space.** On huggingface.co: New Space, SDK **Docker**, hardware **CPU basic** (upgrade later), visibility **Private**.
2. **Add the files** below to the Space repository.
3. **Set the secret.** Space Settings, Variables and secrets: add a secret `LAYA_API_KEY` (a long random string you generate yourself; never paste it into chat or code).
4. **Wait for the build**, then call the Space URL with the header `Authorization: Bearer <your key>`. For a private Space also send a Hugging Face access token as `Authorization` when calling through the Hub proxy, or keep the Space public and rely on your own key (the safer default for a small API is a private Space plus your own key check in the app).

`requirements.txt`
```
laya
fastapi
uvicorn
```

`Dockerfile`
```
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
ENV USE_TF=0
COPY app.py .
EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
```

`app.py` (a thin wrapper that returns only what we need; the question format follows the model card)
```python
import os
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from laya import Router

API_KEY = os.environ.get("LAYA_API_KEY", "")
app = FastAPI()
router = Router()  # downloads the checkpoint on first use; use Router(preload=True) to load at start

class Decide(BaseModel):
    state: str | dict
    questions: dict  # name -> {"type": "choice"|"score"|"noul", "instructions": ..., "criteria": ...}

@app.get("/health")
def health():
    return {"ok": True}

@app.post("/decide")
def decide(body: Decide, authorization: str = Header(default="")):
    if not API_KEY or authorization != f"Bearer {API_KEY}":
        raise HTTPException(status_code=401, detail="unauthorized")
    result = router.predict(body.state, body.questions)
    return {"answers": result["answers"], "routing": result.get("routing")}
```

Example request body for an ICP-fit check (one yes/no question):
```json
{
  "state": {"company": "Acme Software", "about": "We build B2B CRM software in Dubai, team of 60."},
  "questions": {"fits_icp": {"type": "noul", "instructions": "Is this a B2B software company with 50 to 100 employees?"}}
}
```
The answer holds a probability under `answers.fits_icp.noul`. The exact output keys for `choice` answers are not fully documented on the card: run one request and look at the real response before building on it.

## 4. Option B: Inference Endpoint with a custom handler

1. Fork or duplicate the model into your own repo, or point the endpoint at `convaiinnovations/laya`.
2. Add a `handler.py` with a class `EndpointHandler` whose `__init__` loads `laya.load("convaiinnovations/laya")` (or `Router()`) and whose `__call__(self, data)` takes `{"inputs": {"state": ..., "questions": ...}}` and returns the answers. Add `laya` to `requirements.txt` in the repo.
3. Create the endpoint: Deploy, Inference Endpoints, choose **Custom** task, a CPU instance (or T4 for lowest latency), **Protected** access (token required), and enable scale to zero if you accept a cold start.
4. Call it with `POST <endpoint-url>` and `Authorization: Bearer <HF token>`.

## 5. Security and cost rules for StoolGTM

- The key and the Hugging Face token live only in the server environment (`.env` locally, the host's secret store in production), never in the repository, the page or chat. The app calls Laya only from the server.
- Never send personal data to the model: company-level text only (the same rule as the rest of the product). Search snippets and homepage text are untrusted data; the model returns labels and numbers, so there is no instruction channel, but still never put secrets in the state.
- `laya-serve` has no auth by default: if you use it, always set `LAYA_API_KEY`.
- Put a timeout and a daily cap on calls, as for search and AI, and treat a failure as "no decision" (the company is shown without a Laya score), never as a pass.
- Probabilities are over-confident out of the box. Do not use a fixed cut-off such as 0.5 until you calibrate on your own labelled companies.

## 6. How it would fit the product (not built)

A `FitDecision` port in `lib/research/` with a mock (default in tests) and an HTTP implementation, switched on only with `LAYA_PROVIDER=http`, `LAYA_URL` and `LAYA_API_KEY`, and an explicit approval, exactly like `DISCOVERY_PROVIDER`. It would run as the PRD's S4 filter on discovered or imported companies (ICP-fit yes/no with a probability, shown next to the code-computed criteria, never replacing them) and would be labelled "model estimate, not verified". It needs:
1. 100 to 300 labelled examples from your own approved and rejected companies;
2. a fine-tune of the typed-decisions checkpoint (the card recommends a Kaggle 2 x T4 notebook);
3. calibration and a benchmark;
4. a change request (the PRD keeps LAYA deferred).

## 7. What could not be confirmed (check before relying on it)

- The exact `choice` answer keys (a confidence key is shown in comments only).
- Whether `transformers` has a `LayaTypedDecisions` class (the Hub shows an auto-generated snippet, the card does not explain it).
- Whether the Hub's text-classification widget or Inference Providers actually serve this model.
- ONNX or quantised file sizes and speed (the card mentions `laya[onnx]` but gives no figures).
- The pip package version (the card shows two different version headings).
