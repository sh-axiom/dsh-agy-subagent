# Project instructions (agent.md, canonical)

Repository: a DeepSeek Harness (DSH) plugin that adds an agy (Google Antigravity CLI) subagent
provider, modeled after `@deepseek-ai/dsh-subagent-codex` and `dsh-subagent-claude-code`.

## History note
The delivery chain recorded before 2026-11-29 was retired when the public repository history was
sanitized (personal identity and local absolute paths removed from content and commit metadata).
Those records are archived outside this repository; their recorded commit ids no longer exist.
Work here starts a fresh chain.

## Commands
- Build: `npm ci --ignore-scripts && npm run build` (TypeScript `src/` -> committed `lib/` + `lib/types/`)
- Unit tests: `node scripts/prepare-test-runtime.mjs` then `node --test test/*.test.js`
  (the prepare script uses devDependencies when installed, otherwise the host DSH runtime)
- Do not hand-edit `lib/`; edit `src/` and run `npm run build`.
- Deterministic wiring test: `node scripts/provider-e2e.mjs --cwd . --agy-command scripts/fake-agy.mjs`
- Release checks: `node scripts/verify-publish.mjs` (`--offline` skips the network probe)
- Secret/PII gate: `node scripts/scan-secrets.mjs` (must stay at zero findings)
- Chain checks: `python3 <skill>/scripts/ai_sdlc.py ...`

## Rules
- Keep the secret scan at zero: no credentials, personal identities, or absolute local paths in
  tracked files or commit metadata.
- `agy` invoked from a workspace-write sandbox must receive `--log-file <repo path>`.
- Never write approval trailers for a human; releases need an explicit maintainer decision.
