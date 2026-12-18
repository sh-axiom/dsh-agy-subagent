# dsh-agy-subagent

English | [中文](README.zh.md)

One-shot Google Antigravity CLI (`agy`) subagent provider bundle for DeepSeek Harness (DSH). It registers an external `agy` provider on `ctx.subagents` and exposes a model-facing `subagent_agy` tool via `@deepseek-ai/dsh-tool-subagent`.

## Repository history

The public history was rewritten on 2026-11-29 to remove a personal identity and local absolute
paths from file content and commit metadata; every listed version is re-pinned to its rewritten
commit, so installs are unaffected. See `docs/security/public-repo-audit.md`.

## Prerequisites

- **Node.js**: `>=24.9.0`
- **DeepSeek Harness**: `^0.2.2-rc.1 || ^0.3.0-rc.2` (declared as `engines.dsh`; it decides compatibility — the 0.2.x and 0.3.x runtime lines both expose the subagent seams this plugin imports)
- **Google Antigravity CLI (`agy`)**: installed on `PATH` (or configured via `command`) and authenticated natively.
- **Model IDs**: check available models with your authenticated CLI account:

```bash
agy models
```

## Installation

This package is **not on npm yet**; install it from this public repository or from the published
index below.

```bash
# pinned to the current release commit, so the install is reproducible
dsh plugin --profile <name> add github:sh-axiom/dsh-agy-subagent#<the 0.1.4 commit shown in index.json>
```

Profiles owned by the Electron application (for example the desktop app) are managed by the app
itself: install from its Plugins page, or use the hosted plugin manager, instead of this CLI.

Once npm publishing completes, `dsh plugin --profile <name> add dsh-agy-subagent` will behave the
same way.

The bundle ships a `cordis.patch.yml` layer that inserts two host rows:

```yaml
- insert:
    - id: subagent-agy
      name: 'dsh-agy-subagent'
    - id: tool-subagent-agy
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: agy
        toolName: subagent_agy
        maxDepth: provider-managed
```

### Install from the published plugin index

This package is published through a self-hosted format-1 index, so DSH users can install it
without knowing a commit hash:

1. Turn on **Custom plugin indexes** (Plugins page → Experimental plugins → More).
2. Plugins → **Discover** → **Add index source**:
   `https://raw.githubusercontent.com/sh-axiom/dsh-agy-subagent/main/index.json`
3. Pick `dsh-agy-subagent` and install the version you want (0.1.0 through 0.6.0).

Versions are pinned to release commits, so an install is reproducible:

```bash
# the equivalent explicit spec for the newest release
dsh plugin --profile <name> add git+https://github.com/sh-axiom/dsh-agy-subagent.git#<release commit>
```

The bundle imports only packages the DSH runtime already provides; they are declared as
**optional** peers, so an installer never materializes a second copy of the runtime. If a package
manager still tries to (older releases did), upgrade to 0.1.3 or later — the error names a
`chmod ... EPERM` inside the profile's read-only runtime copy.

## How it talks to `agy`

| | `transport: 'acp'` (default) | `transport: 'print'` |
|---|---|---|
| Child command | `agy acp --stdio` | `agy -p <prompt> --output-format stream-json` |
| Prompt transport | JSON-RPC `session/prompt` over stdio | process argument list |
| Handshake | `initialize` → `session/new` → `session/set_model` (only when `model` is set) → `session/set_mode` → optional `session/set_config_option` (`thought_level`) → `session/prompt` | none |
| Streaming | `session/update` notifications (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`, …) | `init` / `step_update` / `result` lines |
| Model selection | optional: when `model` is set, validated against `availableModels` then `session/set_model`; omitted leaves agy's own choice | `--model` only when set |
| Approvals | answers `session/request_permission`: allows only when `skipPermissions: true`, otherwise denies | `--dangerously-skip-permissions` when `skipPermissions: true` |
| Cancellation | `session/cancel` notification | process termination |

Two consequences worth knowing:

- **The run is published only after the ACP session is ready.** Handshake, model, mode and thought
  level are validated before `start()` returns a run; a failure rejects the start instead of
  producing an error run.
- **A model the CLI does not offer fails fast.** ACP sessions advertise their catalog, so a stale
  `model` value is reported at startup with the offered ids instead of silently running another
  model.
- **Account limits arrive as ordinary text.** `agy` reports `quota reached` as a normal agent
  message with `stopReason: end_turn`; this provider recognises that shape and reports it as
  `stopReason: error` with `category: limit` rather than a successful empty delegation.

ACP framing uses DSH's shared `@deepseek-ai/dsh-sdk-protocol` `JsonRpcLineTransport` (the same line transport the official Codex provider uses), fed through a bounded line splitter that keeps the 8 MiB per-frame limit.

Print mode is still supported for anyone who pins `transport: 'print'`.

## Configuration

Configure `subagent-agy` in your profile's `cordis.patch.yml` (or plugin configuration UI).

| Field | Type | Default | Description |
|---|---|---|---|
| `providerName` | `string` | `'agy'` | Provider name registered on `ctx.subagents`. Must be non-empty and unique per mounted instance. |
| `command` | `string` | `'agy'` | Executable name or path invoked for each child run. |
| `model` | `string` | — (inherit agy) | Optional model ID. When set, it is validated against the session's `availableModels` and applied via `session/set_model` (ACP) or `--model` (print). Omitted leaves agy's own model selection in force. |
| `mode` | `'default' \| 'auto' \| 'accept-edits' \| 'plan'` | `'accept-edits'` | Execution mode. ACP: `session/set_mode`; print: `--mode` (`default` omits the flag). |
| `agent` | `string` | — | Optional agy agent selected via `--agent`. |
| `thoughtLevel` | `'low' \| 'medium' \| 'high' \| 'xhigh'` | — | Optional reasoning level. ACP: `session/set_config_option` (`thought_level`); print: `--effort`. |
| `mcpServers` | `object[]` | `[]` | ACP only: per-session MCP server definitions passed to `session/new`. |
| `cleanupConversation` | `boolean` | `false` | ACP only: after the run (or a startup failure) delete the agy conversation created for it with `agy conversations clean --yes <sessionId>`. Off by default because it deletes agy history. The cleanup wait is bounded (default `disposeGraceMs`); failures are logged on the host only. |
| `transport` | `'acp' \| 'print'` | `'acp'` | Wire protocol. `acp` runs `agy acp --stdio` and speaks the Agent Client Protocol; `print` runs the legacy one-shot `agy -p … --output-format stream-json`. |
| `skipPermissions` | `boolean` | `false` | When true, passes `--dangerously-skip-permissions` and auto-approves ACP permission requests. Off by default: unattended permission requests are denied. |
| `sandbox` | `boolean` | `false` | Passes `--sandbox` to enable terminal restrictions. |
| `addDirs` | `string[]` | `[]` | Additional workspace directories passed via repeated `--add-dir` flags. |
| `env` | `Record<string, string>` | `{}` | Explicit child environment entries layered over the scrubbed parent environment. |
| `printTimeoutMs` | `number` | `0` | Print-mode timeout in **milliseconds**, passed as `--print-timeout <value>ms` when `> 0`; `0` waits until turn completion. |
| `disposeGraceMs` | `number` | `3000` | Positive finite grace period in milliseconds (`<= 2147483647`) for managed-range subprocess termination. |

> **Environment variable note:** `ctx.subprocess` scrubs credential-shaped ambient variables and `DSH_*` variables before starting a child process. `env` is merged **after** that scrub, so any credentials or custom environment variables intended for the `agy` child must be explicitly listed in `env`. Native `agy` keyring/account state remains available through the inherited `HOME` and user config paths unless overridden.

## Usage Examples

### Delegating a task from a parent agent

Once mounted, the parent model sees the `subagent_agy` tool and can delegate an independent, self-contained task:

```text
Use subagent_agy to inspect src/ and summarize the module layout, returning the file paths and their responsibilities.
```

The tool accepts `prompt` (the self-contained task) and an optional `cwd`; because the child
process is external and one-shot, it does not see the parent conversation:

```json
{
  "prompt": "Inspect the repository in the current workspace and list each top-level source file with a one-sentence summary of its role.",
  "cwd": "."
}
```

### Customizing provider configuration in a profile patch

```yaml
- id: subagent-agy
  name: 'dsh-agy-subagent'
  config:
    model: gemini-4-carbon-high
    mode: plan
    skipPermissions: false
    sandbox: true
    addDirs:
      - ./shared-docs
    env:
      HTTPS_PROXY: http://127.0.0.1:8080
```

## Development build and tests

The runtime source is TypeScript in `src/`. `lib/` is generated by `tsc` (`npm run build`): the
JavaScript, its source maps, and the declarations under `lib/types/` are committed and shipped in
the package. Only the prebuilt `lib/` is needed at runtime; the devDependencies are for building
and for running the DSH-dependent tests.

```bash
npm ci --ignore-scripts
npm run build        # src -> lib (+ lib/types, source maps)
npm run typecheck
node scripts/prepare-test-runtime.mjs   # uses node_modules/@deepseek-ai when installed
node --test test/*.test.js
```

`prepare-test-runtime.mjs` falls back to the host DSH installation when the devDependencies are not
present; without a prepared copy the DSH-dependent suites skip themselves. CI runs the same build,
checks that the committed `lib/` matches a fresh build (`git diff --exit-code -- lib`), prepares the
runtime from devDependencies, and runs all tests including the ACP and cleanup suites. The
behavioural tests need no `agy`; only the optional live probe below consumes quota.

```bash
node --check lib/events.js lib/run.js lib/acp.js lib/index.js scripts/fake-agy-acp.mjs scripts/probe-agy.mjs
```

Optional live integration probe (invokes real `agy` and consumes account quota):

```bash
node scripts/probe-agy.mjs --model gemini-4-carbon-high
```

A deterministic wiring test needs no account quota: `scripts/fake-agy.mjs` stands in for the CLI and
`test/wiring.test.js` drives the whole provider path (spawn → stream-json parse → settle → artifact
check), including a simulated quota rejection.

Release check (manifest shape, format-1 index validity, pinned-commit reachability, tarball
contents) — use `--offline` to skip the network probe:

```bash
node scripts/verify-publish.mjs
```

After adding the plugin to a DSH profile, confirm `subagent_agy` appears in the profile's tool list and test a simple delegation call.

## Security Notes

- **Unattended approval is denied by default**: there is no human approval bridge for an out-of-process subagent. With `skipPermissions: false` (the default), ACP `session/request_permission` requests are answered with the reject option and unknown client requests fail the run. Set `skipPermissions: true` only for trusted tasks; it enables `--dangerously-skip-permissions` (print) and auto-approves ACP permission requests.
- **Fixed-fact diagnostics**: failure diagnostics returned to the parent Session are bounded to 4096 UTF-8 bytes and contain only fixed facts (`stage`, `category`, `reason`, status/stop/finished, mode/model, exit code/signal, counters). Product-authored text (CLI error lines, answers, tool titles) is written to the host log and never into the parent-visible diagnostic; prompt text, file contents and environment values are never echoed.
- **Credential isolation**: Child processes start from the subprocess service's scrubbed environment before applying `config.env`.
- **No `--log-file` override**: the provider deliberately leaves the CLI's default log location alone. A per-run
  log file inside the caller's workspace would pollute the delegated repository, and the DSH host process (unlike
  a sandboxed shell) can write the CLI's own state directory. If your deployment needs isolated logs, set
  `env`/`HOME` for the child instead.
- **Bounded streams**: print mode caps one stdout line at 1088 KiB (oversized lines are dropped and counted) and retained fallback text at 1 MiB; ACP mode caps one JSON-RPC frame's content bytes at 8 MiB (line terminators excluded; an oversized frame fails the run).
- **Prompt transport**: print mode passes the task as one process argument (`agy -p <prompt>`, visible to same-user process inspection while the child runs; capped at 120 KiB). ACP mode carries the prompt in JSON-RPC over the child's stdio pipes, so it does not appear on the command line.

## Limitations

- **One-shot execution**: Every call starts a fresh `agy` child (`inheritsParentContext = false`, `NO_START_CAPABILITIES`). Follow-up messages (`send_message`), conversation resume and session continuation are not supported.
- **agy keeps its own conversation history**: measured on agy 1.6.0, `session/new` creates a saved conversation whose id equals the ACP `sessionId`, and `session/close` does not remove it; neither the ACP protocol nor `agy acp --help` offers an ephemeral switch. Set `cleanupConversation: true` to delete only this run's conversation after it ends (or clean manually with `agy conversations clean --yes <sessionId>`); the default is off so user history is never deleted implicitly.
- **Text-only prompts**: Requests containing empty prompts or non-text content blocks are rejected before spawning. Multi-block text prompts are concatenated with blank lines (`\n\n`).
- **Two transports**: ACP (`agy acp --stdio`) is the default; `transport: 'print'` keeps the legacy one-shot `agy -p <prompt> --output-format stream-json` path.
- **No wall-clock timeout for ACP** (the official providers have the same limitation); `printTimeoutMs` applies to print mode only. The caller cancels long work, and files changed before cancellation are not rolled back.
- **No human approval path**: unattended permission and elicitation requests are denied; see Security Notes.
- **No parent-enforced start capabilities**: `agentOptions`, `agentPreset`, `outputSchema`, and harness-side `maxDepth` are unsupported; the tool configuration uses `maxDepth: provider-managed`.
- **Optional choices are validated when set**: a `model` or `thoughtLevel` value the CLI does not offer fails at startup with the offered values; omitting them inherits agy's settings.
