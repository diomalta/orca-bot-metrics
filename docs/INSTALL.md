# Install Bot Metrics

Bot Metrics is an [Orca](https://orca.dev) plugin. It reads the transcripts your bots leave on this
machine and shows where their tokens go. Nothing is sent anywhere.

## What you need

- **Orca 1.4.246 or newer**, with plugins turned on: `orca plugin system on`.
- **Bots in Orca** that run Claude Code, Codex or omp. Bot Metrics finds their transcripts on its own:
  - Claude Code: `~/.claude/projects/*--orca-bots-*`
  - Codex: `~/.codex/sessions`, for sessions whose working folder is `~/.orca/bots/<bot>`
  - omp: `~/.omp/agent/sessions/*orca-bots-<bot>`
- **Optional, for the Canvas and PRs views:** a factory run log in each project
  (`<repo>/.git/factory/runs.jsonl`). [Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory)
  writes one. Without it, every other view still works.

The `orca` command ships inside the app. If it is not on your `PATH`, use
`/Applications/Orca.app/Contents/Resources/bin/orca`.

### Optional settings

Bot Metrics reads an optional JSON file: `BOT_METRICS_CONFIG`, else `$XDG_CONFIG_HOME/orca-bot-metrics/config.json`,
else `~/.config/orca-bot-metrics/config.json`. Without it the plugin shows tokens only, for bot folders only.

```json
{
  "prices": { "opus": [5, 25, 0.5] },
  "botNames": { "my-bot": "My Bot" },
  "includeOtherSessions": true
}
```

- `prices`: US$ per million tokens, `[input, output, cache read]`, keyed by a part of the model name (the longest
  match wins). A 5-minute cache write costs 1.25 × input, a 1-hour one 2 ×. With prices set, Usage shows a Cost tile and
  summary.json gets `totals.usd` and `totals.unpriced` (tokens of models with no price).
- `botNames`: display names by bot folder.
- `includeOtherSessions`: also count Claude Code sessions outside the bots' folders (workers started in workspaces,
  your own sessions), shown as "Outside bot folders".

Claude Code transcripts are read from `~/.claude/projects` and from each account profile Orca runs Claude under
(`claude-profiles/<id>/home/projects` in Orca's data folder), each file once. Workers Orca dispatched show as the
Worker kind, and a subagent's tokens count toward the run that started it.

## 1. Install

**From the app:** open **Settings → Plugins**. Once Bot Metrics is listed in the community
directory, find it there. Until then, choose **Add plugin → From a Git URL…**, paste
`https://github.com/ngoclinh93qt/orca-bot-metrics#v0.1.0` and choose **Install**. Orca shows what the
plugin can access before it runs. Review it, then enable the plugin.

**From the terminal:**

```sh
orca plugin install ngoclinh93qt/orca-bot-metrics
```

The plugin runs code, so Orca stops here and shows what it would be allowed to do before anything is
written:

- run its own worker process on this machine, as your user;
- keep data in its own storage folder;
- add one panel, "Bot Metrics".

Orca also prints a **fingerprint** for exactly this version and these files. If you are happy with
that, run the same command again with it:

```sh
orca plugin install ngoclinh93qt/orca-bot-metrics --approve <fingerprint>
```

## 2. Open it

Click the gauge icon in Orca's right sidebar, or:

```sh
orca plugin open ngoclinh93qt.bot-metrics --panel bot-metrics
```

The first scan takes a few seconds (a few minutes with large WSL homes; the panel shows what it has read so far
meanwhile). After that, only changed files are read again, using the cache in
`~/.orca/state/bot-metrics/cache-v<N>.json`.

| Key | View |
|---|---|
| `u` | Usage: tokens, calls, re-reads, start-up context, runs that found no work |
| `o` | Optimize: saving ideas ranked, with steps and the bots that pay for them |
| `w` | Where tokens go: every category and what it holds |
| `c` | Canvas: bots working through the pipeline, live or replayed |
| `r` | Runs: the most expensive runs; click one to replay it call by call |
| `p` | PRs: cost per PR and per merged PR |
| `n` | Notes: dated notes for the changes you make |
| `1` `2` `3` | 24 hours, 7 days or 14 days (6H, 24H or 3D on the Canvas) |
| `⇧R` | Read the transcripts again |

## 3. Make the Canvas and PRs views work

These two views follow tasks through a run log: one JSON line per pipeline step, kept in
`<repo>/.git/factory/runs.jsonl`:

```json
{"time":"2026-11-30T10:20:34Z","station":"review","ref":"pr#42","result":"pass","ws":"bot-reviewer-20261130T101045"}
```

Bot Metrics finds a project from the first prompt of a station run, which must start with
`Project: <name> (<repo path>, …) Station: <station>`. Orca Bot Factory's scheduler writes both the
prompt and the log, so with the factory installed this needs no setup.

## Update and remove

```sh
orca plugin update ngoclinh93qt.bot-metrics       # a new version asks for approval again
orca plugin uninstall ngoclinh93qt.bot-metrics
```

Removing the plugin leaves `~/.orca/state/bot-metrics/`, which holds the cache and your notes. Delete
that folder too if you want nothing left.

## When something is off

- **"No bot runs found":** none of the transcript folders above exists yet. Run a bot once, then
  press `⇧R`.
- **The Canvas says "No factory run log found":** no project has `.git/factory/runs.jsonl`. See step 3.
- **The numbers stop updating:** press `⇧R`, then check `orca plugin logs ngoclinh93qt.bot-metrics`.
- **`approval_stale` after an update:** the files changed, so Orca needs a new approval. Run the
  install command again and approve the new fingerprint.

## From source

```sh
git clone https://github.com/ngoclinh93qt/orca-bot-metrics
cd orca-bot-metrics
orca plugin test .                  # attribution, collector, canvas and worker tests
orca plugin dev load .              # load the folder as a development plugin
orca plugin open local.bot-metrics --panel bot-metrics
```
