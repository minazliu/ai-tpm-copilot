# GitHub Issue Action Sheet

AI TPM Copilot is a lightweight web app that turns a public GitHub issues URL into an editable TPM-style action sheet. It helps summarize issue queues into priority, owner, workload size, status, risk score, next step, and rationale.

No GitHub token is required. The app reads public GitHub issues only, and demo mode imports up to 8 rows to reduce unauthenticated GitHub rate-limit issues.

If GitHub rate limits are reached, run the local server with a server-side `GITHUB_TOKEN`. The token stays on your machine and is never placed in browser JavaScript.

## Demo

### 1. Paste a GitHub Issues URL

![Paste a GitHub issues URL and generate a table](docs/demo-flow.svg)

### 2. Review the Generated Action Sheet

![Generated GitHub issue action sheet](docs/demo-table.svg)

## What It Generates

The generated table includes:

- `P`: P0/P1/P2/P3 priority
- `Item`: linked GitHub issue title
- `Owner`: assignee or inferred team/component
- `Open Date`: issue creation date
- `Latest Comment`: relative age such as `Today` or `5 days ago`
- `Workload Size`: `S`, `M`, `L`, or `XL`
- `Status`: `G`, `Y`, or `R`
- `Risk Score`: colored `High`, `Medium`, or `Low`
- `Next Step`: tracker-friendly status comment
- `Rationale`: why the app classified the issue that way

Rows are sorted by priority first, then risk score from highest to lowest within each priority. Every visible cell is editable before export, and CSV export includes reviewer changes.

The `Next Step` field uses issue title/body, labels, recent comments, useful discussion snippets, and linked PR/fix signals when available. If GitHub timeline data is unavailable without authentication, the app falls back to public issue and comment content.

## Quick Start

Clone the repo:

```bash
git clone <your-repo-url>
cd <your-repo-folder>
```

Open the app:

```bash
open index.html
```

Or start a local static server:

```bash
python3 -m http.server 8000
```

Then visit:

```text
http://localhost:8000
```

## Avoid GitHub Rate Limits

GitHub allows only a limited number of unauthenticated API requests. If you see `GitHub rate limit reached`, create a GitHub personal access token and run:

```bash
export GITHUB_TOKEN="your_github_token_here"
npm start
```

Then visit:

```text
http://localhost:8787
```

The app still reads public issues only. The token is used only by the local server to increase rate limits.

Because `.env` is ignored by Git, you can also keep the GitHub token there if you prefer:

```bash
GITHUB_TOKEN=your_github_token_here
```

Then visit:

```text
http://localhost:8787
```

## How To Use

1. Open `index.html` in a browser.
2. Paste a public GitHub issues URL, for example:

   ```text
   https://github.com/microsoft/vscode/issues?q=is%3Aissue%20state%3Aopen%20label%3Abug
   ```

3. Click `Generate Table`.
4. Review the priority, status, workload size, risk score, next step, and rationale.
5. Click any table cell to edit the AI-generated draft.
6. Click `Export CSV`.
7. If the browser blocks automatic download, use the visible `Download CSV` or `Copy CSV` controls.

## TPM Logic

The demo applies practical TPM heuristics:

- `P0`: showstopper, security/data loss, customer or revenue blocker, major release blocker
- `P1`: critical bug without workaround, regression, crash, production/customer impact
- `P2`: bug with workaround, moderate impact, verified issue, older or moderately active issue
- `P3`: nice-to-have, low-impact, visual issue, or backlog candidate
- `G`: on track, little to no impact, or resolved
- `Y`: acceptable impact, under control, with line of sight back to green
- `R`: severe impact, off track, and/or help needed
- `Workload Size`: `S/M/L/XL` based on complexity language, labels, body detail, comment volume, and issue theme
- `Risk Score`: based on priority, status, age, stale signal, owner gap, severity language, and discussion volume

## Limitations

- Public GitHub issues only
- No GitHub token required; optional server-side `GITHUB_TOKEN` improves rate limits
- Public repo access by default
- Demo mode imports up to 8 issues
- Built-in TPM heuristic analysis
- GitHub unauthenticated API rate limits may apply

## Project Structure

```text
.
├── index.html
├── styles.css
├── app.js
├── server.js
├── package.json
├── assets/
│   └── tpm-workspace.png
└── docs/
    ├── demo-flow.svg
    └── demo-table.svg
```

## Resume Bullet

Built a lightweight AI TPM Copilot web app that converts public GitHub issue searches into an editable, risk-sorted action sheet with owner inference, stale-thread detection, workload sizing, R/Y/G status, risk scoring, and CSV export.

## Built With

- HTML
- CSS
- JavaScript
- Optional Node.js local server for GitHub rate-limit proxy
- GitHub public REST API
