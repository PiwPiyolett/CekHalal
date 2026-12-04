# CekHalal: Halal Pre-Assessment Platform

A web platform that helps a halal inspection body (*Lembaga Pemeriksa Halal*, LPH) run **pre-assessments** before a field audit. Businesses upload their documents, an LLM (Qwen) checks them against the halal certification requirements, auditors verify every item, and the business receives a formal pre-assessment report.

Built for **LPH YHTB** (Yayasan Halal Toyyib Barokah), Indonesia. The UI is in Bahasa Indonesia.

> The AI output and the report support auditors. They are **not** a halal certificate: halal status is still decided by a field audit and a fatwa session.

![AI pre-assessment result for a client submission](docs/screenshots/03-client-ai-result.png)

## How it works

```
Client uploads documents ──► AI (Qwen) runs the pre-assessment ──► Auditor verifies each item ──► Report published ──► Client reads the report
                                       ▲
                    Admin uploads reference files (the AI's knowledge base)
```

| Role | What they do |
|---|---|
| **Admin** | Manages reference files (upload, index, enable/disable), user accounts, AI status and logs. Can view all submissions (read-only). |
| **Auditor** | Works through the pre-assessment queue: reviews the AI result, sets the status and notes for each item, records critical ingredients, chooses a recommendation, then saves a draft or publishes a numbered report (printable / PDF). |
| **Client** (business) | Submits documents for a scheme, follows progress, sees the AI simulation, adds documents, re-runs the simulation, and reads the report once it is published. |

Clients only see their own submissions, auditor notes become visible only after publication, and published reports are immutable.

## Screenshots

Captured in demo mode with the sample documents (a fictional business). The UI is in Bahasa Indonesia.

| | |
|---|---|
| **Client: submit documents**<br>Pick a scheme and upload PDF/DOCX/TXT files. | **Client: AI pre-assessment**<br>Per-item status, finding and evidence documents. |
| ![Client submission form](docs/screenshots/02-client-submit.png) | ![AI result](docs/screenshots/03-client-ai-result.png) |
| **Auditor: review queue**<br>Submissions with AI score and status. | **Auditor: verify each item**<br>Pre-filled from the AI, editable by the auditor. |
| ![Auditor queue](docs/screenshots/04-auditor-queue.png) | ![Auditor review form](docs/screenshots/05-auditor-review.png) |
| **Published report**<br>Numbered, AI vs. auditor status, printable to PDF. | **Admin: reference library**<br>Upload and index the files the AI relies on. |
| ![Published report](docs/screenshots/06-report.png) | ![Admin reference files](docs/screenshots/07-admin-references.png) |

<details>
<summary>Sign-in page</summary>

![Sign-in page with demo accounts](docs/screenshots/01-login.png)
</details>

## Features

- **Two assessment schemes** (`app/data/persyaratan.json`): application-document completeness (9 items) and the 5 SJPH criteria (commitment, materials, halal production process, products, monitoring and evaluation).
- **Per-item AI findings**: status (`terpenuhi` / `sebagian` / `belum_terpenuhi` / `belum_ada_bukti`), a short finding, and the IDs of the documents used as evidence.
- **Critical-ingredient flagging**: gelatin, shortening, emulsifiers, flavourings, enzymes, alcohol, animal products, and more.
- **RAG "Ask AI"** over the reference library, with sources.
- **Lightweight BM25 retrieval** that also matches PDF text with broken spacing (e.g. `Lemba ga Pemeriksa`).
- **AI provider fallback**: Qwen (DashScope API or local Ollama) first, then optional Claude or OpenAI. Each response is validated, and on timeout, error or invalid JSON the request moves to the next provider.
- **Document parsing** for PDF (`unpdf`), DOCX (`mammoth`) and plain text.
- **Offline simulation mode**: a mock OpenAI-compatible server, so the whole flow can be demoed with no API key.

## Tech stack

Node.js 20+ (ES modules) · Express · Multer · unpdf · mammoth · OpenAI SDK (OpenAI-compatible endpoints for Qwen/Ollama) · Anthropic SDK · vanilla HTML/CSS/JS frontend · JSON-file storage · scrypt password hashing · systemd + nginx deployment script for Ubuntu.

```
app/
  server.js          Express app: auth, roles, submissions, review, reports
  src/ai-router.js   Prompts, provider chain, response validation
  src/retrieval.js   Chunking + BM25 search
  src/extract.js     PDF / DOCX / text extraction
  src/store.js       JSON-file store with atomic writes
  src/auth.js        Sessions, roles, scrypt hashing
  public/index.html  Single-page UI
  test/              AI simulator, sample client documents, end-to-end smoke test
deploy/              Ubuntu install script, systemd unit, nginx config
```

## Run it locally

Requirements: Node.js 20 or newer.

**Demo mode (no API key needed):**

```bash
cd app
npm install
npm run mock-sim
```

Open http://127.0.0.1:3030 and sign in with a demo account:

| Username | Password |
|---|---|
| `admin` | `admin123` |
| `auditor` | `auditor123` |
| `klien` | `klien123` |

Sample client documents (a fictional small food business, "UMKM Dapur Berkah") are in `app/test/contoh/`. Demo data is stored separately in `app/data-simulasi/`.

**With real Qwen:**

1. Copy `app/.env.example` to `app/.env`.
2. Set `DASHSCOPE_API_KEY` (Alibaba Cloud Model Studio), **or** use local Ollama: `ollama pull qwen2.5:3b`, then set `QWEN_BASE_URL=http://127.0.0.1:11434/v1`, `QWEN_MODEL=qwen2.5:3b` and `AI_TIMEOUT_MS=600000`.
3. Run `npm start` and open http://127.0.0.1:3000.

**End-to-end smoke test** (while the demo server is running):

```bash
cd app && BASE=http://127.0.0.1:3030 npm run smoke
```

## Deploy (Ubuntu)

```bash
sudo DOMAIN=your.domain ./deploy/install.sh          # add --ollama for local Qwen
```

See [PANDUAN.md](PANDUAN.md) (Bahasa Indonesia) for the full guide, including HTTPS and backups.

## Notes

- The institution's company profile, which the production app loads as a built-in reference, is **not included** in this repository. Admins can upload their own reference files (halal regulations, BPJPH SJPH criteria, MUI fatwas, internal SOPs) from the app.
- Change or disable the demo accounts before real use.
