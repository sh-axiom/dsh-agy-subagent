# Intent: DSH agy (Google antigravity-cli) subagent plugin

Intent-ID: INT-001
Parent-intent: none
Author: dsh-agent (lead), on the user's direct request
Date: 2026-11-15
Status: accepted
Record-ID: none (this repository is the record)

## Problem

DSH (DeepSeek Harness) ships first-class one-shot subagent backends for Claude Code and
Codex (`@deepseek-ai/dsh-subagent-claude-code`, `@deepseek-ai/dsh-subagent-codex`), but
there is no maintained backend for Google's Antigravity CLI (`agy`) in this workspace's
ecosystem channel. Users who pay for Gemini/Antigravity and already authenticated `agy`
locally cannot delegate DSH work to that model, even though `agy` offers a headless
`--print --output-format stream-json` mode with usage accounting.

User's words (verbatim request, translated scope retained):

> 我需要你调用 ai-native-sdlc skill，帮我开发一个 dsh 的 agy（谷歌的 antigravity-cli）
> 子智能体的插件，类似于 dsh 的 claude-code 和 codex 子智能体，并发布在
> deepseek-harness 的插件发布渠道上。在这个过程中，需要你也尽可能调用 agy 作为你的
> 子智能体来完成这部分工作，并在过程中记录 agy 的能力表现，要使用谷歌目前最新最强的
> 模型，比如 Gemini 4 Carbon 或者 Gemini 4 Argon，具体使用哪个由你决定，我是 gemini
> 会员，本地已经安装 antigravity-cli 且已经登录。

## Proposed outcome

- A standalone DSH bundle package registers an `agy` provider that spawns one `agy`
  child per task in the caller's workspace, streams its headless events, returns the
  child's final answer, and tears the child down on completion, cancellation, or
  failure.
- A model-facing `subagent_agy` tool is exposed with the same wording semantics as the
  Codex/Claude Code tools (fresh context, one-shot, `cwd` selectable).
- The default model is the most capable Gemini 4 tier that this user's authenticated
  account actually exposes, chosen by a recorded benchmark rather than by name guess.
- The bundle installs into the local `web` profile and the tool is visible; a real run
  through DSH succeeds.
- The artifact is published through a DSH plugin channel together with a plugin index
  entry, with reproducible install instructions.
- agy's own performance on the delegated work is recorded as JSONL evidence plus a
  summary report.

## Affected users and systems

- This user's DSH `web` profile (one new bundle row pair plus one tool row).
- The local `agy` CLI (one child process per delegated task, consuming the user's
  Gemini/Antigravity quota).
- DSH's `subagent` service and `tool-subagent` registration surface.
- The chosen publication channel (npm and/or a Git-hosted plugin index).

## Constraints

- Do not modify the DSH source checkout or installation; the plugin is standalone.
- No files outside this repository except profile changes made through
  `plugin_manager`/`dsh plugin` and `agy`'s own state directory.
- `agy` invoked from a workspace-write sandboxed bash call must receive
  `--log-file <repo path>`, otherwise its default state directory is read-only.
- Credentials never enter artifacts, logs, or conversations.
- The agent never writes human approval trailers; release needs the user's explicit
  channel decision and confirmation.
- Artifacts use repository-relative paths only.
- Node >= 22.19 for the provider runtime (DSH requirement).

## Out of scope

- Google AI web research/chat panels (the third-party `dsh-subagent-agy` package's
  feature set). This plugin is the Codex/Claude-style one-shot backend only.
- ACP transport in v0.1 (stream-json first; ACP may become a follow-up).
- Windows-specific launcher quirks beyond PATH-based detection.
- Publishing to any channel the user has not approved.

## Open questions

- Which publication channel and npm scope should be used, and what git identity may be
  used for commits? (owner: user, asked once in this session)

## Acceptance

- R1: A DSH plugin package registers an `agy` one-shot subagent provider and exposes a
  `subagent_agy` model-facing tool, semantically equivalent to the codex and
  claude-code backends.
- R2: Runs an `agy` child process in the caller workspace over its headless
  stream-json protocol; maps agy events and failures to subagent results; honors
  cancellation and teardown.
- R3: The default model is a currently available top Gemini 4 tier chosen by a recorded
  benchmark, and is configurable per provider instance.
- R4: Verification: parser/unit tests pass with `node --test`, a real agy integration
  probe succeeds, and the plugin installs into the local DSH web profile with the
  `subagent_agy` tool visible.
- R5: Publication: a DSH-installable artifact plus a plugin index entry on the channel
  chosen by the user, with reproducible install instructions.
- R6: agy capability evidence: per-run JSONL log with model, duration, token usage and
  outcome, plus a summary report covering at least three delegated tasks.

## Links

Spec: `spec/INT-001.md`
Plan: `plans/INT-001.md`
Delivery / feedback: `delivery/INT-001.md`, `feedback/INT-001.md`
Technical status lives in `sdlc-project.json` / `intent/index.json`; user acceptance and
release remain separate.
