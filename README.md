# my-epitech-mcp

my.epitech.eu as tools for an AI agent: moulinette results down to each failing test, projects and deadlines, marks and defense grids, credits, notifications, GitHub activity, project subjects. MCP server (stdio) and TypeScript library.

Planning and registrations (events, slots, modules) are [epiplan](https://github.com/daniilsys/epiplan)'s job and are not duplicated here.

> [!WARNING]
> Unofficial. It talks to the private API behind the website, with your own account.

## Install

Node 26+ (runs the TypeScript directly). `pdftotext` (poppler-utils) to read PDF subjects.

```bash
git clone https://github.com/daniilsys/my-epitech-mcp && cd my-epitech-mcp && npm install
node src/cli.ts login     # paste localStorage['@account'] from a logged-in my.epitech.eu tab, then Ctrl-D
claude mcp add my-epitech -- node "$PWD/src/server.ts"
```

To get the value, in the DevTools console of my.epitech.eu:

```js
copy(localStorage['@account']); localStorage.removeItem('@account')
```

Removing it from the browser matters: the refresh token rotates on every use, so the browser and the server must not share one. The site logs you back in through Microsoft on the next load.

The refresh token dies after a few days unused. Anything that calls the API every few hours keeps it alive (or `node src/cli.ts keepalive` from cron).

### Silent re-login, as epiplan does

Save your Microsoft session once and a dead refresh token is replaced without you: the session is replayed in a headless Chromium (`npx playwright-core install chromium-headless-shell`).

```bash
node src/cli.ts login --browser              # visible browser, MFA ok, tick "Stay signed in"
node src/cli.ts import-session session.json  # or reuse epiplan's session.json
```

The session file (`MY_EPITECH_SESSION`, default `~/.config/my-epitech/session.json`) opens your whole Microsoft account: treat it like a password, and don't use the same one on two machines.

## Tools

| Tool | What it gives |
|---|---|
| `epitech_moulinette_results` | Latest run of each project: tests passed/total, failure flags, coding style, coverage |
| `epitech_moulinette_run` | One run: every test with its failure message, style errors by rule, delivery error, traces |
| `epitech_moulinette_history` | Every run of a project, to see the progression |
| `epitech_projects` | My projects with end date, days left, group size, last run |
| `epitech_project` | Description, my activities and attendance, subject files, runs left |
| `epitech_project_file` | Text of a project file (PDF subjects converted) |
| `epitech_progress` | Credits (acquired, secure, reachable, lost), skill blocks, blocking exams, alerts, XP |
| `epitech_marks` | Published marks and evaluation grids with comments |
| `epitech_peer_evaluations` | Peer evaluations to do and received |
| `epitech_notifications` | Intranet notification feed |
| `epitech_invitations` | Pending project group invitations |
| `epitech_github_stats` | Commits and lines on the Epitech GitHub organisations |
| `epitech_school_calendar` | School and company weeks |
| `epitech_launch_moulinette` | Launch a run (uses the project quota). Only with `MY_EPITECH_WRITES=1`, dry run by default |

Other students never appear by name or login. Evaluators are not named.

CLI: `node src/cli.ts <tool> '<json>'` runs a read tool or the dry run of a write tool; `status`, `keepalive`, `sso`, `serve`.

## Configuration

| Variable | Default |
|---|---|
| `MY_EPITECH_TOKENS` | `~/.config/my-epitech/tokens.json` (0600) |
| `MY_EPITECH_SESSION` | `~/.config/my-epitech/session.json` (0600) |
| `MY_EPITECH_WRITES` | unset: no write tool |
| `MY_EPITECH_MAX_WRITES` | `5` per server process |
| `MY_EPITECH_AUDIT` | `~/.config/my-epitech/audit.jsonl` |

## Library

```ts
import { Epitech, EpitechClient, TokenStore, TOOLS } from "my-epitech-mcp";
const tokens = new TokenStore({ file: "/path/tokens.json" });
const ep = new Epitech(new EpitechClient({ tokens }));
await ep.moulinetteResults({ failingOnly: true });
```

`TOOLS[i].input(z)` builds the schema with your own zod. API notes: [docs/API.md](docs/API.md).
