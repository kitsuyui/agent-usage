# agent-usage

Track the usage limits of AI coding agents over time. See each quota and its
next reset in the dashboard, or query the same history over HTTP and MCP.

## Supported CLIs

| Provider ID | CLI | Source | Measurements |
| --- | --- | --- | --- |
| `claude` | Claude Code | `/usage` | Session and weekly usage, including model-specific limits |
| `codex` | Codex CLI | App-server `account/rateLimits/read` | Account and model limits, balances and reset credits |
| `copilot` | GitHub Copilot CLI | `/usage` | Monthly plan usage and AI credits |
| `antigravity` | Antigravity CLI | [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/) since 1.5.22, `/usage` on older versions | Remaining quotas by model group and period |
| `gemini` | Gemini CLI | `/model` | Usage by model tier when the picker shows quotas |
| `muse` | Muse Code | `muse usage --json` | Current and weekly subscription usage |

Gemini CLI and Antigravity have separate logins and histories. Use
`--provider antigravity` for quotas reported by `agy`, including Gemini
model groups. Use `--provider gemini` for the standalone `gemini` CLI.
Muse Code can return an empty allowance before the first use in a new
window. The collector records missing data separately from a measured zero.
See [capture diagnostics](docs/providers.md#failure-diagnostics-and-authentication-context).

## Features

- Periodic sampling of every registered provider, stored as a time series in
  SQLite (via Prisma) — not just the latest reading.
- Every capture attempt records collector health, a stable failure code, and,
  when the CLI's version command succeeds, the version that produced it.
  Authentication failures and stale collectors are visible in both the API
  and dashboard.
- Resolves each provider's raw "resets in..." text into an absolute
  timestamp, so you can ask "when does this actually reset" instead of doing
  the math yourself.
- HTTP API (`/api/providers`, `/api/usage/latest`, `/api/usage/history`, `/api/usage/chart`,
  `/api/usage/credit-balances/history`, `/api/usage/next-resets`) and an MCP server exposing the same data as tools,
  so both scripts and agents can read it.
- A dependency-free static dashboard (plain HTML/CSS/TS, hand-rolled SVG
  charts) served by the same HTTP server. It defaults to 21 days for trend
  visibility and can switch to a focused 15-hour view or longer ranges. Each
  chart stays within the selected view even when a provider also reports a
  longer quota cycle. It displays only the buckets in each provider's latest
  observation, so a quota no longer reported by a provider stops being
  presented as current; its history remains queryable through the API.
- Charts label each series' next reported reset with a matching color and
  number, its local date/time, and a countdown. Dashed markers place nearby
  resets on the time axis; an arrow identifies later resets without squeezing
  the usage history. Unknown or expired reset times remain explicit.
- For percentage quotas with an observed capacity recovery or a meaningful
  reset-deadline transition, charts extend one dotted pace line from that
  observed epoch toward the next reset. The estimate uses only later,
  continuously decreasing observations; it is withheld when the boundary or
  pace is insufficient. The legend shows a future estimated local 0% date and
  time when that pace would exhaust the quota before reset.
- New providers are a config object + a parser function away — see
  [`docs/providers.md`](docs/providers.md).

## Quickstart

```sh
bun install
cp .env.example .env
bun run db:migrate:dev   # creates prisma/migrations + the local SQLite db
bun run build:frontend   # bundles frontend/main.ts -> frontend/main.js

bun run dev               # daemon: sampler loop + HTTP API + dashboard
# or, one-off:
bun run sample -- --provider claude
# or, for an MCP client:
bun run src/cli/index.ts mcp
```

The dashboard is served at `http://127.0.0.1:7979/` by default. `HTTP_HOST`
defaults to `127.0.0.1`, so the API is not exposed to remote hosts
accidentally. See `HTTP_HOST`, `HTTP_PORT`, and `SAMPLE_INTERVAL_SECONDS` in
`.env.example`.

`bun run dev` samples all registered CLIs on your machine. To sample just
one, run `bun run dev -- --provider muse`, replacing `muse` with its provider
ID. Sign in to that CLI in the collector's execution environment first.
Interactive captures require `tmux`. Version detection and one-shot usage
commands each have a 30-second timeout. A TUI has up to two minutes to start
and 30 seconds to display usage. Codex allows 60 seconds for app-server
initialization and 30 seconds for the usage request.

## History queries

`GET /api/usage/history` accepts `provider`, `scope`, `window`, `metric`, and
`unit` filters. Bound the time axis with ISO-8601 `since`/`until`, or use a
relative `range` such as `10h`, `14d`, or `4w` (`range` may be anchored by
`until`). Results are always the newest matching observations, returned in
chronological order:

```text
/api/usage/history?provider=codex&range=14d&limit=100000&maxPoints=480
```

`maxPoints` downsamples each logical series independently while retaining its
endpoints and local extrema. This keeps browser and MCP payloads bounded as
the database grows without making long-term retention inaccessible. The MCP
`get_usage_history` tool exposes the same filters and downsampling option.
Each history point also includes `cliVersion`, so a behavior change can be
correlated with the exact CLI release that generated the observation.
`cliVersion` is `null` when the CLI cannot report its version.

The dashboard uses the provider-scoped `/api/usage/chart` endpoint. It accepts
the same history bounds and downsampling parameters, but groups metadata once
per logical series and returns each observation as a compact
`[timestampMilliseconds, value]` tuple. The detailed `/api/usage/history`
response remains available for diagnostics and MCP consumers.
Each chart series includes the same `seriesId` as history and next-reset
responses, so clients can match current resets to the correct usage series.

`GET /api/providers` reports current collector health: `status`
(`healthy`, `failing`, `stale`, or `no_data`), the last attempt and success
times, consecutive failures, the latest stable `errorCode`, and `cliVersion`.
When a provider reports unused manual reset credits, `resetCredits` is the
count from the latest capture when it succeeded. A value of `0` is reported as
zero; `null` means it was not reported by that capture, or the latest capture
failed, and does not reuse an earlier count. The dashboard refreshes this
table every minute and labels stale counts explicitly.

When a provider reports credit balances or manual reset rights, `creditBalances`
adds their remaining amount or explicit unlimited status, individual expiry
(`unknown`, `never`, or a timestamp), and a separate scheduled renewal time.
`GET /api/usage/credit-balances/history` returns timestamped observations for
one provider. It defaults to the latest 21 days and accepts the same
`since`/`until`/`range` selectors and bounded `limit` as usage history; `null`
balances mark an omitted or failed capture rather than reusing an earlier value.
The dashboard draws reported balances as observations, and estimates recent
consumption only from uninterrupted observations of the same balance. When an
expiry is known, an "if unused" marker is a conditional horizon rather than a
forecast of future replenishment. Renewal times are shown separately from
expiry, so a scheduled renewal never implies that a balance expires then.

## Live sampling controls

Use **Collect now** and **Save interval** in the **Collection** section. These controls apply
across all collectors connected to this server, without restarting them. The
collection interval is separate from the dashboard's one-minute display refresh.

| Method | Endpoint | JSON body | Result |
| --- | --- | --- | --- |
| GET | `/api/sampling` | — | Shared interval and latest refresh request |
| PUT | `/api/sampling` | `{"intervalSeconds":300}` | Save a five-minute interval |
| POST | `/api/sampling/refresh` | `{}` | Request one additional collection pass (202 Accepted) |

Intervals must be whole seconds between 60 and 86400. The server stores the
configuration in SQLite. `SAMPLE_INTERVAL_SECONDS` seeds it only when no stored
configuration exists; later environment changes do not override saved settings.
Standalone collectors use the server's interval, overriding their startup default.

Collectors check settings with at most five seconds of idle waiting between
checks (plus request latency), and immediately after each capture pass. An active
capture finishes before a command takes effect; captures within a collector never
overlap. Several refresh requests before the next check coalesce into one pass.
An interval change restarts the idle wait using the new interval, while an
already-due capture remains due. Ordinary periods are measured from completion
of a capture pass, so actual observation spacing also includes capture time.

A refresh response means the request was **accepted**, not that capture succeeded
or that every collector is online. Inspect `/api/providers` and observation
timestamps to verify new results. Collectors always sample once on startup. When
the first settings check succeeds, they do not replay the stored refresh request
as an additional startup pass. If the control endpoint cannot be reached, they
retain their last applied interval and continue attempting capture; manual
requests wait until connectivity returns. When the initial settings check fails,
the first reconnection may perform one extra pass for a stored request, preferring
an extra observation to losing a command received while disconnected.

All writes require `Content-Type: application/json`. Browser writes must be from
the same origin. Set `SAMPLING_CONTROL_TOKEN` on the server to additionally
require `Authorization: Bearer <token>` for these two write endpoints. This is
separate from `INGEST_TOKEN`; collectors do not need operator credentials. The
dashboard shows a password field only when the server requires this optional
token, and keeps the entered value only in memory. By default no token or token
entry is required. Without a token, use a trusted network or an authenticated
reverse proxy. `GET /api/sampling` includes `controlTokenRequired` so clients can
show authentication controls only when needed.

On the first upgrade, regenerate the Prisma client, apply database migrations,
rebuild the frontend, and update/restart the server **and collectors** once.
Subsequent interval changes and refresh requests need no restart. Back up the
server database before migration. The migration adds one control table and
preserves existing history. Older collectors do not support these commands.

## Deployment modes

By default `daemon` is all-in-one: local SQLite database + HTTP API/dashboard
+ sampler, all in one process — this is what `bun run dev` runs.

It can also split into a central **server** (owns the database, serves
read/write HTTP, no CLI dependencies of its own) and one or more standalone
**collectors** (each just captures and pushes to the server, no database or
HTTP server of its own). This is useful when you'd rather isolate the
credential-bearing CLI processes from the server — e.g. one lightweight
collector per provider, each only needing that one CLI's credentials.

```sh
# server: owns the database, accepts pushes, serves the dashboard.
# --no-sample makes it a pure server (no CLI/tmux use at all) for hosts
# with none of the agent CLIs installed; omit it to also sample locally.
HTTP_HOST=0.0.0.0 \
INGEST_TOKEN=some-shared-secret \
bun run src/cli/index.ts daemon --no-sample

# collector: only samples codex, pushes to the server, no local database
INGEST_SERVER_URL=http://server-host:7979 \
INGEST_TOKEN=some-shared-secret \
bun run src/cli/index.ts daemon --provider codex
```

`INGEST_TOKEN` is an optional shared-secret bearer token — set it on both
sides to require it, or leave it unset for an unauthenticated ingest endpoint
(fine on a trusted network; put a real auth layer in front otherwise, which
neither the server nor its collectors need to know about).

Remote serving is a separate opt-in: set `HTTP_HOST=0.0.0.0` (or a specific
interface address) only on a central server that must accept remote
collectors. Authentication or a trusted network boundary is still required;
changing the bind address does not add access control.

## How it works

1. **Capture**: uses a provider's machine-readable capture when available;
   otherwise `src/capture/tmux.ts` drives its usage screen in disposable tmux.
2. **Parse** (`src/providers/*/parse.ts`): each provider parses JSON or
   terminal text into a provider-neutral
   `UsageSnapshot` (see `src/domain/types.ts`).
3. **Store** (`src/storage/sink.ts`): each snapshot goes to a `SnapshotSink`
   — either a direct Prisma write (`createLocalSink`) or a push to a remote
   server's ingest endpoint (`createRemoteSink`, in `src/daemon/`), depending
   on the deployment mode (see below). Local writes persist a `Sample` with
   its `Window`s via `src/storage/repository.ts`.
4. **Serve**: `src/server/http.ts` (REST) and `src/mcp/server.ts` (MCP tools)
   both read from the same repository layer, regardless of which collectors
   fed it.

See [`docs/architecture.md`](docs/architecture.md) for more detail, and
[`docs/providers.md`](docs/providers.md) for how to add a new agent CLI.

## Development

```sh
bun run typecheck   # backend + frontend (two separate tsconfigs; the
                     # frontend one adds DOM lib for browser globals)
bun run lint
bun test
```

Tests that touch storage/HTTP/MCP spin up their own throwaway SQLite file via
`prisma db push` in `beforeAll` — no shared or checked-in test database.

## License

MIT — see [`LICENSE`](LICENSE).

## Source releases

A maintainer can run the **Source release** GitHub Actions workflow on `main`
with a new stable tag such as `v0.1.0`. The workflow requires the existing
`test` workflow to have succeeded on that exact commit and creates a GitHub
source release. If release creation fails after the tag is created, inspect
the existing tag target SHA in the GitHub UI or API, then create the release
for that tag without moving it. Do not upload locally built artifacts.
