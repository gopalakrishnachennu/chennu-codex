# CHENN Job Console

A local browser dashboard that accepts CSV/XLSX job URLs or one pasted job description, classifies with the locally authenticated Codex CLI, and exports a results CSV.

## Requirements

- macOS with Google Chrome
- Node.js 18+
- Codex CLI authenticated with ChatGPT: `codex login`

No OpenAI Platform API key is required for this local workflow. Codex usage is subject to the limits of the signed-in ChatGPT plan.

## Run

```bash
npm install
npm start
```

The server listens only on `127.0.0.1:3220` and opens the dashboard in Google Chrome.

Choose either:

- **File Batch** to upload CSV/XLSX and scrape every URL in Chrome.
- **Paste JD** to submit one complete description directly to Codex without launching the scraper. Pasted full-page text automatically fills recognizable title, company, location, and URL fields.
- Paste a public job URL and select **Fetch JD** to scrape the full page into the description box before classification.

## Input columns

CSV and XLSX files must contain a URL column. Supported headings:

- URL: `URL`, `Job URL`, `Link`, or `Job Link`
- Title: `Job Title`, `Title`, or `Position`
- Company: `Company`, `Company Name`, `Organization`, or `Org`
- Location: `Location`, `Job Location`, or `City`
- ID: `Job ID`, `ID`, `Requisition ID`, or `Req ID`

Only the URL column is required.

Column names do not need to match these examples. File Batch profiles headers and sampled cell values, then asks Codex to map the sheet semantically. It can detect introductory rows, unconventional headings, and URL columns with meaningless labels. The detected sheet, header row, columns, method, and confidence are shown in the UI.

If title, company, location, or requirement ID is absent from the file, CHENN fills available metadata from each scraped job page. A batch is rejected only when no valid HTTP/HTTPS job links can be identified.

## Large batches

- Default concurrency is 3 jobs; selectable range is 2–5.
- Scraping is limited to one active request per domain with a delay between requests.
- Duplicate URLs and URLs already present in successful history are skipped.
- Failed jobs retry twice automatically and can be retried manually afterward.
- Runs persist under `runtime/runs/` and recover in a paused state after an interrupted restart.
- The live monitor includes pause, resume, retry, ETA, active workers, and 100-job batch progress.
- The UI shows the latest 100 results while CSV export contains the complete result set.
- Optional MAAS auto-submit runs only after classification finishes. Review-first remains the default.

## Output

The exported CSV includes every processed job, its APPLY/DO_NOT_APPLY decision, classification, MAAS score, red flags, rationale, scraped description, and full JSON result.

The dashboard also shows the complete formatted JSON response with a copy button. Every classification is stored in local history under `runtime/history.json` and can be reopened after restarting the app.

## Submit approved jobs to MAAS

1. Select **Connect MAAS** to verify the saved MAAS session.
2. Classify a job.
3. Only APPLY results display **Submit to MAAS**.
4. CHENN validates all required fields, puts the full classifier JSON in Decision Payload, runs MAAS's pre-submit check, and submits.
5. Duplicate and validation errors are shown in CHENN and saved with the history record.

MAAS submission runs headless by default. The authenticated browser session is kept locally in `.maas_profile/`, which is ignored by Git. If that profile is not already trusted, CHENN returns an auth error instead of submitting.

Use **LOGIN MAAS VISIBLE** from the dashboard only when the saved profile needs login/trust-device setup. After signing in, click **CHECK HEADLESS** or submit again; CHENN will switch back to headless automation for actual submissions.

For one-time visible troubleshooting only, start with:

```bash
MAAS_HEADLESS=0 npm start
```

MAAS credentials are not stored in this repository.

## Security

- Uploaded files and generated reports remain local.
- Runtime files are ignored by Git.
- Codex and ChatGPT credentials are never copied into this project.
- The legacy `chatgpt_cookies.json` file is ignored and is not used by the new dashboard.
