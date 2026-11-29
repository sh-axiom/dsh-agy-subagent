# Project instructions (agent.md, canonical)

Repository: a DeepSeek Harness (DSH) plugin that adds an agy (Google antigravity-cli)
subagent provider, modeled after `@deepseek-ai/dsh-subagent-codex` and
`@deepseek-ai/dsh-subagent-claude-code`.

## Scope and authority
- The user request in `intent/INT-001/intent.md` authorizes its stated scope:
  build the plugin, install it into the local `web` profile for verification, and
  publish it through a DSH plugin channel (channel choice pending user answer).
- Never write files outside this repository except DSH profile changes performed by
  `plugin_manager` / `dsh plugin`. Temporary files go to `.scratch/` (git-ignored).
- Approvals: agents never write approval trailers. Release requires the channel
  decision recorded in `feedback/INT-001.md` and an explicit user confirmation.

## agy runs inside this sandbox
The DSH bash tool runs with a workspace-write file policy, so `agy` cannot write its
default state directory. Always pass `--log-file <path inside this repo>` when calling
`agy` from a bash tool call; without it the CLI fails to start logging. The provider
plugin itself runs inside the DSH host process and is not subject to this path
restriction.

## Commands
- Unit/parser tests: `node --test test/`
- Syntax check: `node --check lib/index.js lib/events.js`
- Integration probe (real agy, costs quota): `node scripts/probe-agy.mjs`
- Local install for verification: `plugin_manager` action `install_bundle` with the
  absolute package directory, then confirm the tool row with the Host inspector.
- Plugin chain checks: `python3 .agent/skills/ai-native-sdlc/scripts/ai_sdlc.py ...`

## Records
- Keep intent/spec/plan/delivery/feedback under their directories; evidence receipts
  under `evidence/INT-001/`. Do not hand-edit generated receipts.
- agy capability observations go to `docs/recon/capability-log.jsonl` (one JSON object
  per run) and the summary in `docs/recon/agy-capability-report.md`.
