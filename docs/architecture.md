# Architecture

## Layers

```
src/
  domain/       provider-neutral types + pure logic (no I/O)
    types.ts             UsageSnapshot / UsageWindow
    window-kinds.ts       window label -> duration-in-seconds registry
    reset-time.ts         "resets in..." text -> absolute ISO timestamp
    window-builder.ts     builds a UsageWindow, wiring resetsAt/windowSeconds
    snapshot-schema.ts    zod validation for a snapshot arriving over the wire

  providers/    one UsageProvider per agent CLI (capture source + parser)
    registry.ts        pluggable id -> UsageProvider map
    claude/ codex/ copilot/ antigravity/ gemini/ muse/
      parse.ts          raw captured text -> UsageSnapshot (pure, unit-tested)
      index.ts           UsageProvider wiring (structured or TUI capture + parse)

  capture/      turns a UsageProvider into an actual observation
    command.ts          runs a bounded, non-interactive usage command
    tmux.ts             drives the CLI's TUI inside a disposable tmux session
    collect.ts          capture + parse one provider, with error fallback

  storage/      Prisma-backed persistence
    client.ts           lazy PrismaClient singleton
    repository.ts       record/query functions, all domain-typed in and out
    sink.ts             SnapshotSink — where a captured snapshot goes (see below)

  server/http.ts       REST API (read + ingest) + static dashboard (Bun.serve)
  mcp/server.ts        MCP server exposing the same reads as tools
  daemon/
    index.ts            the sampler loop (`daemon` command)
    sampler.ts           one sampling pass, against any SnapshotSink
    remote-sink.ts        SnapshotSink that pushes to a server's ingest endpoint
  cli/index.ts     `daemon` / `sample` / `mcp` subcommands
```

Data flows one direction: `capture -> parse -> sink -> storage -> {http, mcp}`.
The HTTP and MCP layers never touch tmux or provider parsing directly — they
only read through `src/storage/repository.ts`. That keeps the "is this data
fresh/queryable" question and the "how do I get this data out of a TUI"
question fully decoupled.

## Deployment modes: all-in-one vs. server + collectors

`src/daemon/sampler.ts`'s `runSampleOnce` never touches Prisma directly — it
writes through a `SnapshotSink` (`src/storage/sink.ts`). This is what makes
two deployment shapes possible from the same code:

- **All-in-one** (the default): `createLocalSink` wraps the local Prisma
  client directly. One process owns the database, samples every registered
  provider, and serves the HTTP API/dashboard.
- **Server + collectors**: the **server** is `daemon` with no `--provider`
  filter and no `INGEST_SERVER_URL` — it owns the database and serves
  `POST /api/usage/samples` (guarded by an optional `INGEST_TOKEN` bearer
  check) alongside the read API. Each **collector** is `daemon --provider
  <id>` with `INGEST_SERVER_URL` set, so `resolveSink()` in `src/cli/index.ts`
  builds a `createRemoteSink` instead — it never touches a database, and
  needs only that one provider's CLI and credentials.

The provider registry (`src/providers/index.ts`) and the capture/parse layer
are identical either way; only which `SnapshotSink` gets constructed changes.
This split exists to let a provider's collector run somewhere with narrower
access than the server — e.g. a container that only has one CLI's
credentials mounted, rather than all of them.

## Structured capture before TUI screen-scraping

Codex uses app-server's `account/rateLimits/read`, which returns structured
account limits without creating a conversation. This avoids TUI timing races
and persistent session artifacts. It deliberately does not fall back to the
interactive TUI: a failed sample is safer and more observable than accidental
user input.

Muse Code and recent Antigravity releases provide JSON usage commands.
`src/capture/command.ts` runs these once with closed stdin and a timeout.
Antigravity selects its interactive path only for CLI versions known to
predate the JSON command. Authentication and command errors end the sample.

For interactive captures the collector launches the CLI in tmux, waits for
the prompt, opens the quota screen, reads the pane and ends the session.
Claude Code and Copilot use `/usage`. Gemini CLI opens `/model` without
selecting an entry or changing the saved model. The
collector uses a private tmux socket and ignores user tmux configuration. It
must not attach provider panes to a pre-existing tmux server because that
server keeps the environment and launch context from when it was created,
which can make a provider CLI observe stale credentials. See
`src/capture/tmux.ts` for that sequence.

Each tmux session is disposable (kill stray session, launch fresh, capture,
kill again) rather than kept alive across polls. That trades a bit of
per-sample startup overhead for never having a stuck pane from one poll wedge
the next one. If startup overhead becomes a real problem at your sampling
interval, the natural next step is a kept-alive session per provider inside
`src/capture/tmux.ts` — the `UsageProvider`/`TuiCaptureConfig` shape above it
doesn't need to change either way.

## Storage shape

A `Sample` is one observation of one provider at one point in time (`ok`,
stable `errorCode`, diagnostic `error`, `cliVersion`, and `resetCredits` if
the provider reports manual reset tickets). It fans
out into zero or more `Window` rows — one per rate-limit window the provider
reported (e.g. Claude's "session" and "week", Codex's "5h" and "Weekly").
Splitting these lets a failed/partial capture still be recorded (as a sample
with no windows) without losing the attempt, and keeps window shape
(labels, how many, whether they're scoped to a sub-model) entirely
provider-defined — adding a provider with a different window shape never
requires a schema migration. See `prisma/schema.prisma`.

The CLI version belongs to the `Sample`, not the provider definition:
upgrades can change the captured UI and parser behavior between adjacent
observations. Provider health is derived from every attempt, including
zero-window failures, so an old successful window cannot conceal a login
failure. A successful collector whose latest attempt exceeds the configured
sampling grace period is reported as `stale`.

Each `Window` is also a provider-neutral measurement:

- `metric` and `unit` are free text rather than enums;
- percent quotas retain their compatibility fields;
- `value` stores a neutral point measurement, while
  `limitValue`/`remainingValue`/`usedValue` describe quota-like measurements;
- canonical JSON `attributes` carry open-ended dimensions such as model,
  billing category, plan, tier, or region.

This shape deliberately treats a price as time-series data rather than a
mutable model catalog. For example, an input price can be recorded as
`metric=price`, `unit=USD/million_tokens`, `value=1.25`, and attributes
`model=...`, `category=input`. A later price change creates a new observation;
it does not reinterpret historical usage with today's price. New models,
billing categories, currencies, and provider tiers therefore do not require
schema migrations.

Logical series identity includes provider, scope, window, metric, unit, and
sorted attributes. API consumers receive this stable `seriesId` instead of
having to concatenate labels. History queries select the newest bounded
slice and may downsample each series independently, retaining endpoints and
local extrema, so growing retention does not make dashboard payloads grow
without bound.

The dashboard takes the complete `seriesId` set from the latest provider
observation as its active set, then filters a range's chart history to that
set. A provider can therefore remove, rename, or replace a quota bucket
without a catalog edit: buckets newly reported in the latest observation
appear automatically, while omitted buckets stop being presented as current.
The stored history is not deleted and remains available through the history
APIs.

## Extensibility points

- **New provider**: see [`providers.md`](providers.md).
- **New window label** (e.g. a "monthly" window some future provider
  reports): register its duration in `src/domain/window-kinds.ts` — no
  schema or API changes needed, since `window` is stored as free text.
- **New measurement or pricing dimension**: use free-text `metric`/`unit`
  and `attributes`; use `measuredWindow` for non-percent observations.
