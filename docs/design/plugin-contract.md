<!-- AMENDMENT 2026-12-18 (release 0.6.0, TypeScript): runtime source lives in src/ (index, run, acp,
events) and npm run build emits lib/*.js with source maps plus lib/types/*.d.ts declaration files.
The package ships src, lib JS/maps and lib/types; strict TypeScript checking is enabled.
devDependencies carry the compiler and DSH type packages; CI installs them, builds, verifies that
committed lib is current, prepares the test runtime from those devDependencies and runs all suites
(no skips). @deepseek-ai/dsh-llm is an optional peer because generated declarations reference
ContentBlock. -->
<!-- AMENDMENT 2026-12-18 (release 0.5.1, after independent review): an ACP frame over the 8 MiB
content limit now fails the transport instead of being dropped and leaving requests pending;
LF/CRLF are not counted. cleanupConversation validates the session id, logs rejected/non-zero
cleanup children and bounds the cleanup wait (terminating the child on timeout). The transport is
closed when the child's stdin errors/closes; parseJsonPrefix tolerates leading bracket noise. -->
<!-- AMENDMENT 2026-12-18 (release 0.5.0): ACP framing now uses the shared
`@deepseek-ai/dsh-sdk-protocol` `JsonRpcLineTransport` (the official Codex provider's transport)
behind a bounded line splitter that preserves the 8 MiB frame cap; `@deepseek-ai/dsh-sdk-protocol`
is declared as an optional peer. `cleanupConversation` (default false) optionally deletes the
agy conversation created by the run. -->
<!-- AMENDMENT 2026-12-18 (alignment with the official providers, release 0.4.0): `model` is
optional again (omitted inherits agy settings), `skipPermissions` defaults to false and permission
requests are denied unless explicitly enabled, the ACP run is published only after the handshake
and optional `thought_level`/model/mode application, diagnostics carry a fixed `category` while
product-authored text stays in the host log, and agent/thoughtLevel/mcpServers were added. The
original design below describes the 0.2.2-rc.1 baseline. -->
<!-- AMENDMENT 2026-12-18 (compatibility): the manifest described below targets DSH 0.2.2-rc.1.
Release 0.3.0 widens `engines.dsh` to `^0.2.2-rc.1 || ^0.3.0-rc.2` and the peer ranges to the
same two runtime lines after checking the 0.3.0-rc.2 runtime exports and the upgrade guides from
v0.2.3-alpha.2 through v0.3.0-rc.1: the subagent seam (`NO_START_CAPABILITIES`, assert helpers,
`settleRunResult`, `subprocessRunHandle`), dsh-subprocess, dsh-timeout, dsh-brand and the
tool-subagent `maxDepth: provider-managed` config are unchanged for this plugin's use. -->
<!-- AMENDMENT 2026-12-18: the transport section below describes the original one-shot print
mode (`agy -p … --output-format stream-json`). Release 0.2.0 adds an Agent Client Protocol
transport (`agy acp --stdio`, JSON-RPC over stdio) and makes it the default; print mode remains
available as `transport: 'print'` and is unchanged. -->
<!-- AMENDMENT 2026-12-06: this design record describes the state at design time, when the local
agy catalog exposed `gemini-4-argon-high`. agy 1.5.25 removed the Argon tiers (only
`gemini-pro-orchestrator-argon` remains) and added Carbon/Neon. The shipped default is now
`gemini-4-carbon-high`, verified end-to-end; the rest of this document is unchanged history. -->
# DSH plugin contract — `agy` one-shot subagent bundle

Status: implementation-ready contract for DSH **0.2.2-rc.1** (as installed).
From spec: [`spec/INT-001.md`](../../spec/INT-001.md). Tests: [`test-plan.md`](test-plan.md).
Spec corrections and open recon items: [`risk-notes.md`](risk-notes.md).

This document is the authoritative contract for a **standalone plain-JavaScript DSH bundle
package** that registers a one-shot `agy` (Google Antigravity CLI) subagent provider and a
model-facing `subagent_agy` tool, modeled on the installed official bundles
`@deepseek-ai/dsh-subagent-codex` and `@deepseek-ai/dsh-subagent-claude-code`.

## 0. Path notation and authoritative sources

| Notation | Meaning |
|---|---|
| `<install>` | Root of the installed `@deepseek-ai/dsh` package (the directory whose `package.json` declares `"name": "@deepseek-ai/dsh"`). |
| `<home>` | DSH home (`$DSH_HOME`), the directory that holds `profiles/`. |
| `<repo>` | This repository root. Repository paths are written relative to it. |

Everything below is checked against these read-only sources (installed copies are
authoritative over the older source checkout):

| Source | Package-relative path | What it fixes |
|---|---|---|
| Provider seam | `<install>/node_modules/@deepseek-ai/dsh-subagent/lib/types/index.d.ts`, `.../types.d.ts`, `.../out-of-process.d.ts`, `.../out-of-process.js` | provider/run contracts, helper exports, diagnostics limit |
| Reference provider (installed) | `<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/{package.json,cordis.patch.yml,lib/index.js,locale/en.json,icon.svg}` | package fields, patch rows, run lifecycle, locale shape, icon |
| Reference provider (installed) | `<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-claude-code/{package.json,cordis.patch.yml,lib/index.js}` | second patch/locale/Config sample |
| Tool | `<install>/node_modules/@deepseek-ai/dsh-tool-subagent/lib/types/index.d.ts`, `README.md` | tool Config keys, `maxDepth` values |
| Subprocess seam | `<install>/node_modules/@deepseek-ai/dsh-subprocess/lib/types/index.d.ts`, `.../types.d.ts`, `README.md` | spawn spec, handle members, env-overlay semantics |
| Timing | `<install>/node_modules/@deepseek-ai/dsh-timeout/lib/types/index.d.ts` | `MAX_TIMER_DELAY_MS` |
| Brand | `<install>/node_modules/@deepseek-ai/dsh-brand/lib/types/index.d.ts`, `README.md` | `brandString` is runtime-identity |
| Schema | `<install>/node_modules/@deepseek-ai/schemastery/{README.md,lib/index.mjs}` | `z` API and literal-union normalization |
| Manifest / display | `<install>/node_modules/@deepseek-ai/dsh-package-manifest/lib/types/types.d.ts`, `<install>/node_modules/@deepseek-ai/dsh-app-boot/lib/types/package-meta.d.ts` | `dsh.bundle.*`, `LocalizedText`, locale/icon reading |
| Install/verify | `<install>/node_modules/@deepseek-ai/dsh-plugin-manager/lib/types/{types.d.ts,index.d.ts,install-spec.d.ts}`; `<home>/profiles/web/{package.json,pnpm-workspace.yaml}` | `install_bundle` inputs/results, profile pnpm policy |
| Loader dialect | `<install>/node_modules/@deepseek-ai/dsh-agent-preset/skills/cordis-composition-reference/SKILL.md` | `insert`/`id`/`name` patch grammar |
| agy protocol (recon) | `docs/recon/capability-log.jsonl`, `docs/recon/protocol-notes.md` (task-1, landing), raw captures `.scratch/agy-scout/probe/*/` and `.scratch/agy-scout/results/*.json` | event envelope, statuses, flag forms, failure shapes |

Observed versions: `@deepseek-ai/dsh` 0.2.2-rc.1, `@deepseek-ai/cordis` 4.1.0,
`@deepseek-ai/schemastery` 3.19.0; installed DSH requires Node `>=24.9.0`
(the installed `@deepseek-ai/dsh` `package.json`, `engines.node`).

### Stable identity chain (keep these five values consistent)

| Role | Value (default) | Where it appears |
|---|---|---|
| npm package name | `<PACKAGE_NAME>` — pending channel/name decision (`dsh-agy-subagent` is the working placeholder) | `package.json` `name`; bundle patch provider-row `name`; market index `name` |
| Loader row ids | `subagent-agy`, `tool-subagent-agy` | bundle patch `id`s |
| Plugin module `name` export | `subagent-agy` | `lib/index.js`; fiber/logger display name |
| Provider registry name | `agy` (`Config.providerName`) | `ctx.subagents` registry; tool row `config.provider` |
| Model-facing tool name | `subagent_agy` | tool row `config.toolName` |

`Config.providerName` and the tool row's `config.provider` are a pair: the tool exists exactly
while a provider with that registry name is registered. If a deployment overrides
`providerName` in a user patch, it must restate the tool row's `config.provider` too.

## 1. `package.json` — required fields

Official bundles are installed from npm and pulled their `dependencies` into the profile
(`<home>/profiles/web/node_modules/@deepseek-ai/` contains exactly their dependency closures).
A third-party bundle additionally has to survive a **local absolute-path install**: pnpm's
local-directory protocol is `link:` (the manager/launcher itself uses `link:<directory>` for
development installs), and a linked package's dependencies are **not** installed. Even if a
future package manager copies the directory (`file:`) instead, a peers-only manifest is safe:
there are no dependencies to install either way (see §12).
Therefore this contract declares **every runtime import as a `peerDependency`** and ships no
`dependencies`; the launcher's runtime resolution (`<home>/profiles/node_modules`, built from
the installation) supplies them, and the profile's own pnpm policy
(`<home>/profiles/web/pnpm-workspace.yaml`: `autoInstallPeers: false`, `nodeLinker: hoisted`)
confirms peers are never installed locally.

```json
{
  "name": "<PACKAGE_NAME>",
  "version": "0.1.0",
  "description": "One-shot agy (Google Antigravity CLI) subagent provider",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/types/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./package.json": "./package.json",
    "./locale/*.json": "./locale/*.json",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./icon": "./icon.svg"
  },
  "files": [
    "icon.svg",
    "locale/*.json",
    "lib/index.js",
    "lib/run.js",
    "lib/events.js",
    "lib/types/**/*.d.ts",
    "cordis.patch.yml",
    "README.md",
    "README.zh.md",
    "LICENSE"
  ],
  "license": "MIT",
  "icon": "./icon.svg",
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "engines": {
    "node": ">=24.9.0",
    "dsh": "^0.2.2-rc.1"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.1.0",
    "@deepseek-ai/dsh-brand": "0.2.2-rc.1",
    "@deepseek-ai/dsh-llm": "0.2.2-rc.1",
    "@deepseek-ai/dsh-session": "0.2.2-rc.1",
    "@deepseek-ai/dsh-subagent": "0.2.2-rc.1",
    "@deepseek-ai/dsh-subprocess": "0.2.2-rc.1",
    "@deepseek-ai/dsh-timeout": "0.2.2-rc.1",
    "@deepseek-ai/dsh-tool-subagent": "0.2.2-rc.1",
    "@deepseek-ai/schemastery": "~3.19.0"
  },
  "publishConfig": { "access": "public" },
  "repository": { "type": "git", "url": "git+https://github.com/<owner>/<repo>.git" },
  "keywords": ["dsh", "dsh-plugin", "subagent", "agy", "antigravity", "gemini"]
}
```

### 1.1 Field-by-field obligations

| Field | Required | Contract |
|---|---|---|
| `name` | yes | Exact npm name. It is also the text of the patch provider-row `name` and the market-index `name`. Scoped names keep the scope in both places. |
| `version` | yes | SemVer. Must match the market-index `version` and `publishTimestamp` entry. |
| `description` | yes (recommended) | One-line bundle summary shown by `listBundles` and used as the locale description fallback. Non-empty. |
| `type` | yes | `"module"`. Every file is ESM; the Loader imports the package root as a module. |
| `main` | yes | `lib/index.js`. |
| `exports` | yes | `.` → plugin module. `./package.json` is **required**: the plugin-page metadata reader falls back to the package manifest only when `<package>/package.json` resolves through exports. `./locale/*.json` is **required** for localized display text and the detail document. `./cordis.patch.yml` and `./icon` are declared for tooling/robustness (a declared `"icon"` outranks the exported `./icon` resource). |
| `types` | only if shipping `lib/types/index.d.ts` | Hand-written declarations; omit the field and the export's `types` condition if no `.d.ts` ships. |
| `files` | yes | npm tarball whitelist. It **must** include `cordis.patch.yml`, `locale/*.json`, `lib/index.js`, `lib/run.js`, `lib/events.js`, `icon.svg`. Omitting the patch or `lib/` produces an installed package that cannot be loaded or cannot display metadata. |
| `dsh.bundle.patch` | yes | One patch path or an ordered list, each relative to the package root. Use `"./cordis.patch.yml"`. |
| `dsh.manifestVersion` | optional | Official bundles omit it; the loaders do not enforce format versions. Do not rely on it. |
| `dsh.bundle.platforms` | omit | Omission allows every OS. Only set a Node platform-name list if agy support is OS-limited. |
| `dsh.bundle.listedByDefault` | omit | Omission means `true`; only meaningful for installation-carried bundles, not profile dependencies. |
| `icon` | yes | Relative file path inside the package. SVG/PNG/JPEG/WebP, ≤ 256 KiB. See §11. |
| `engines.node` | yes | `>=24.9.0` — the installed DSH requirement. (Spec said ≥22.19; that is wrong — see `risk-notes.md`.) |
| `engines.dsh` | yes | `^0.2.2-rc.1`. **When present it alone decides compatibility** and all DSH peer ranges are ignored (`<install>/node_modules/@deepseek-ai/dsh-app-boot` README, “Profiles”). Without it, every `@deepseek-ai/dsh*` peer range must match the runtime, and exact `0.2.2-rc.1` peers would deny a later rc.2/0.2.2 release. |
| `peerDependencies` | yes | Every runtime import (see §1.2). Exact versions as observed. Peer ranges are not enforced once `engines.dsh` is declared. |
| `dependencies` | none | Deliberate. A local `link:` install never installs them, and a profile install would create a second copy of `@deepseek-ai` packages that must be kept in lockstep with the runtime. If you ever add one, it must be a package the runtime does not provide, and local verification then requires installing it in this repository. |
| `publishConfig.access` | yes | `"public"`; required for a scoped name, harmless otherwise. |
| `license` + `LICENSE` | yes | `MIT`, matching both reference bundles. `LICENSE` is not read by DSH but npm/market expectations require it. |
| `README.md` | recommended | Used as the plugin-page detail document when no locale `meta.detail` is declared, and as the human install guide. `README.zh.md` is not read by DSH (the detail reader picks one README); declare `meta.detail` per language instead (§11). |
| `README.i18n.yaml` | **no** | Repository-internal translation-pairing record for the DSH monorepo's docs tooling; no installed code reads it (checked across the installation). Do not add it to this standalone plugin. |
| `dsh.meta` | **does not exist** | `DshManifest` in 0.2.2-rc.1 has only `manifestVersion`, `bundle`, `profile`, `client`. Plugin-page display comes from `locale/*.json` plus the manifest `name`/`description`/`icon`. |
| `dsh.profile`, `dsh.client` | no | Only profile directories declare `dsh.profile`; this bundle ships no client half. |

### 1.2 Runtime-import → peer mapping

| Import | Declared as | Why it is available |
|---|---|---|
| `@deepseek-ai/schemastery` (default `z`) | peer `~3.19.0` | installation dependency; in the runtime table |
| `@deepseek-ai/dsh-timeout` (`MAX_TIMER_DELAY_MS`) | peer `0.2.2-rc.1` | installation closure; in the runtime table |
| `@deepseek-ai/dsh-subagent` (`NO_START_CAPABILITIES`, `assertPositiveFinite`, `assertUsableCwd`, `settleRunResult`, `subprocessRunHandle`) | peer `0.2.2-rc.1` | installation dependency; in the runtime table |
| `@deepseek-ai/dsh-brand` (`brandString`) | peer `0.2.2-rc.1` | installation closure; in the runtime table |
| `@deepseek-ai/dsh-tool-subagent` (row package, not imported by our code) | peer `0.2.2-rc.1` | installation dependency; also present as a runtime-table name, so the patch row resolves |
| `@deepseek-ai/cordis`, `@deepseek-ai/dsh-llm`, `@deepseek-ai/dsh-session` | peer (type-only) | imported only by the hand-written `.d.ts` (`Context`, `ContentBlock`, `SessionId`); never imported at runtime |

Types are **type-only**: `ContentBlock`, `SessionId`, `SubagentRun`, `SubagentResult`,
`SubprocessHandle`, `SubprocessSpawnSpec`, `Context` must never be imported as values. The five
helpers above are real runtime exports of `@deepseek-ai/dsh-subagent`
(`<install>/node_modules/@deepseek-ai/dsh-subagent/lib/index.js`, export list) re-exported from
`out-of-process.ts` by `lib/types/index.d.ts`.

## 2. Plugin module contract (`lib/index.js`)

The Loader imports the package root and treats the ESM namespace as a Cordis
`Plugin.Object`. Module-level `name`, `inject`, and `Config` are read as plugin metadata;
`apply` is invoked with `(ctx, config)`.

```js
export const name = 'subagent-agy'            // fiber/logger display name (row-id convention)
export const inject = ['subagents', 'subprocess']  // activate only with both services
export const Config = z.object({ /* §3 */ })
export function apply(ctx, config) { /* §6 */ }
```

- `inject` is mandatory: without it `apply` may run before `ctx.subagents`/`ctx.subprocess`
  exist. Both reference bundles inject exactly these two names.
- `Config` must be the schemastery object. The Loader validates the row's `config` against it
  **before** `apply`, fills `.default(...)` values, and fails the row loudly on a bad value.
- `apply` is synchronous (`void`). It resolves the defaults defensively (direct `ctx.plugin`
  calls and tests bypass schema defaulting), validates the timing bound, and calls
  `ctx.subagents.registerProvider(new AgyProvider(...))`. Registration is effect-scoped and
  HMR-safe; the returned disposer is owned by the registry, exactly as in the reference
  implementations. `apply` must not spawn anything; the first child process appears only when
  `start()` runs.
- `inject` does not include `logger`: `ctx.logger` is always present on the plugin context.

## 3. Config schema (plain JavaScript, schemastery)

`@deepseek-ai/schemastery` is a normal ESM package with a default export
(`import z from '@deepseek-ai/schemastery'`, `<install>/node_modules/@deepseek-ai/schemastery/package.json`
`exports.import = ./lib/index.mjs`). Its methods normalize arguments through `Schema.from`,
so a **literal-string union** works in plain JS exactly as in the TypeScript reference:
`z.union([...MODES])` becomes a set of `const` schemas (`lib/index.mjs`, `defineMethod`).

```js
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

const DEFAULT_PROVIDER_NAME = 'agy'
const DEFAULT_MODE = 'accept-edits'              // observed working headless mode
const MODES = ['accept-edits', 'auto', 'plan']   // recon §4 / --help; one constant
const DEFAULT_DISPOSE_GRACE_MS = 3_000
const DEFAULT_AGY_MODEL = 'gemini-4-argon-high'  // docs/recon/agy-capability-report.md
const MAX_PROMPT_BYTES = 131_072                 // argv-prompt cap (see §7.1)

export const Config = z.object({
  providerName: z.string().min(1).default(DEFAULT_PROVIDER_NAME),
  model: z.string().min(1).default(DEFAULT_AGY_MODEL),
  mode: z.union([...MODES]).default(DEFAULT_MODE),
  skipPermissions: z.boolean().default(true),
  sandbox: z.boolean().default(false),
  addDirs: z.array(z.string()).default([]),
  env: z.dict(z.string()).default({}),
  disposeGraceMs: z.number().default(DEFAULT_DISPOSE_GRACE_MS),
  printTimeoutMs: z.number().default(0),
  command: z.string().min(1).default('agy'),
})
```

| Key | Type / default | Contract |
|---|---|---|
| `providerName` | non-empty string, `agy` | Registry name on `ctx.subagents`; must equal the tool row's `config.provider`. Distinct value per mounted instance. |
| `model` | non-empty string, `gemini-4-argon-high` | Fixed `--model` value for every run. Default is the R3 winner recorded in `docs/recon/agy-capability-report.md` (Argon High: correctness tied with Hydrogen XHigh, ~1.8× faster, ~25% fewer tokens). `gemini-4-hydrogen-xhigh` is the configurable deliberation alternative. The string lives in exactly one constant (`DEFAULT_AGY_MODEL`). |
| `mode` | union, `accept-edits` | Maps to `--mode <value>`. Legal set per recon (§4/§6): `accept-edits`, `auto`, `plan`; only `accept-edits` was behavior-tested (writes permitted; `init.permission_mode` stays `request-review`). |
| `skipPermissions` | boolean, `true` | `true` appends `--dangerously-skip-permissions` (auto-approves tool permissions; `init.permission_mode: always-proceed`). `false` omits the flag and leaves headless runs under `request-review`, which denies writes (denial shows as `SUCCESS` + empty `response` + `denied_actions`). |
| `sandbox` | boolean, `false` | `true` appends `--sandbox`. Observed: accepted, terminal sandbox enabled, workspace writes still allowed under skip-permissions, ~20 s extra latency on a tiny task. |
| `addDirs` | string array, `[]` | Repeated `--add-dir <dir>`; grants writes outside cwd (observed writing into both cwd and an added dir). Entries must be non-empty; absolute paths are recommended. |
| `env` | string dict, `{}` | Explicit child-environment overlay, merged **after** the subprocess seam's scrub. |
| `disposeGraceMs` | number, `3000` | Positive finite, `<= MAX_TIMER_DELAY_MS` (2147483647). Used as the spawn `graceMs` and as the upper bound for the post-exit output drain. |
| `printTimeoutMs` | number, `0` | `0` omits `--print-timeout` (the CLI's own default waits). Positive values are emitted as a **Go duration string** (`<ms>ms`); `--print-timeout 3s` produced exit code `3`, a terminal `result` with `status: ERROR`, `finished_reason: print_timeout`, zero usage, and an `AGY_ERROR` stderr line. |
| `command` | non-empty string, `agy` | Bare PATH name or absolute path; resolved through `ctx.subprocess.resolveExecutable` before spawning (relative paths containing a separator are rejected by that resolver). |

Validation rules enforced in `apply`, in this order (reference parity):

```js
assertPositiveFinite('subagent-agy', 'disposeGraceMs', resolved.disposeGraceMs)
if (resolved.disposeGraceMs > MAX_TIMER_DELAY_MS) throw new Error(
  `subagent-agy: disposeGraceMs must be no greater than ${MAX_TIMER_DELAY_MS}`)
if (resolved.printTimeoutMs < 0 || !Number.isFinite(resolved.printTimeoutMs)) throw new Error(
  'subagent-agy: printTimeoutMs must be a non-negative finite number')
```

The schema itself intentionally does not encode the positive/timing constraints (schemastery
number has no positivity predicate in the reference pattern); the explicit assertions are the
contract. `disposeGraceMs` and `printTimeoutMs` must never reach the seams unvalidated.

## 4. `cordis.patch.yml` — the two rows

Exact file (two-space indent, sequence root). This is the whole bundle layer:

```yaml
- insert:
    - id: subagent-agy
      name: '<PACKAGE_NAME>'
    - id: tool-subagent-agy
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: agy
        toolName: subagent_agy
        maxDepth: provider-managed
```

Reference bundles use the identical shape with the same row-id/patch conventions
(`<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/cordis.patch.yml` and
`.../dsh-subagent-claude-code/cordis.patch.yml`):

```yaml
- insert:
    - id: subagent-codex
      name: '@deepseek-ai/dsh-subagent-codex'
    - id: tool-subagent-codex
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: codex
        toolName: subagent_codex
        maxDepth: provider-managed
```

### 4.1 Row contract

| Row | `id` | `name` | `config` |
|---|---|---|---|
| provider | `subagent-agy` | `<PACKAGE_NAME>`, the bare npm package name of **this** bundle | omit (defaults are in `Config`). A user patch may later replace it by id; `config` is replaced wholesale, never deep-merged, so restate every field. |
| tool | `tool-subagent-agy` | `@deepseek-ai/dsh-tool-subagent` | `provider: agy`, `toolName: subagent_agy`, `maxDepth: provider-managed` |

- **Order matters in spirit:** list the provider row first. `tool-subagent` mirrors the
  provider registry and hides/removes its tool when no provider with `config.provider` is
  registered, so a reversed order just delays visibility; keep it provider-first like the
  references.
- **Row ids are the addressable handle** for later user patches (`id:` + `config`, or
  `disabled: true`). They are independent of the package name. Do not reuse
  `subagent-codex` / `tool-subagent-codex` / `claude-code` ids: both bundles may be enabled in
  one profile and ids are unique across the composition.
- **`maxDepth` valid values:** a non-negative safe integer (absolute depth cap; requires a
  provider advertising `capabilities.depthLimit`) or the exact literal string
  `'provider-managed'` (no cap sent to the provider). This provider advertises
  `NO_START_CAPABILITIES` (all `false`), so a **numeric** `maxDepth` makes the tool row fail to
  mount; use `'provider-managed'`. Omitting `maxDepth` would fall back to the Host's
  `subagent.maxDepth` setting (default `1`), which is wrong for an external one-shot backend.
- **`provider` must equal the provider row's effective `providerName`.** Both default `agy`;
  keep them one paired decision.
- **Third-party package names in a row are written as bare package specifiers**, exactly as
  the official bundles write theirs. The bundle is installed as a profile dependency (recorded
  in `<home>/profiles/web/package.json`), and the Loader resolves the bare name through the
  profile's `node_modules` plus the launcher's runtime resolution at
  `<home>/profiles/node_modules` (which contains an entry for every installation package,
  including `@deepseek-ai/dsh-tool-subagent`). Do **not** write `link:`/`file:`/an absolute
  path/`node_modules/...`; those are pnpm specs, not module specifiers, and the plugin-page
  metadata reader would get a non-package specifier and silently show no title/icon.
  A patch-relative `./` path is anchored beside the patch file by the Loader and would resolve
  inside the installed bundle, but it is not the official pattern, breaks `readPluginMeta`
  (which skips non-package specifiers), and must not be used.

## 5. Provider class contract (`lib/index.js`)

```js
class AgyProvider {
  name              // registry name (Config.providerName)
  capabilities = NO_START_CAPABILITIES   // {agentOptions:false, agentPreset:false, outputSchema:false, depthLimit:false}
  inheritsParentContext = false           // fresh child; no parent prefix
  // no agentRouteDefaults, no prepareContinuable → external one-shot backend
  start(request) => Promise<SubagentRun>
}
```

- `capabilities` **must** be the frozen `NO_START_CAPABILITIES` export (or an identical
  frozen literal). The service rejects any start request needing `agentOptions`,
  `agentPreset`, `outputSchema`, or a numeric `maxDepth` capability *before* `start`
  (`UNSUPPORTED_CAPABILITY`), so the backend never has to fake support.
- `inheritsParentContext = false` is descriptive only; the model-facing tool derives its
  “it does not see this conversation” wording from it.
- No `prepareContinuable`: presence of that method would select local activation execution.
  External backends expose one execution and reject continuation; this provider is one-shot.
- `start(request)` receives a `ResolvedSubagentStartRequest` (`cwd` absolute, `prompt`
  ContentBlock[], `parent`, `signal`). Contract:
  1. If `request.signal.aborted` before any work → throw
     `Error('subagent-agy: request was aborted before agy startup')` (fixed safe message).
  2. `cwd = assertUsableCwd('subagent-agy', 'child cwd', request.cwd)`; on failure, rethrow a
     startup failure whose message is a fixed safe fact (never the raw error chain, which can
     contain host paths) unless the request was aborted, in which case throw the aborted
     message. Reference parity: `codexStartupFailure`/`claudeCodeStartupFailure`.
  3. Resolve the executable: `await ctx.subprocess.resolveExecutable(config.command,
     config.env, request.signal)`. A missing executable fails startup with a
     `SubagentExecutableNotFoundError`-derived fixed diagnostic (category
     `executable-not-found`); the request signal cancels the lookup.
  4. Return `startAgyRun(request, spec)` with `spec = {cwd, executable, model, mode,
     skipPermissions, sandbox, addDirs, env, disposeGraceMs, printTimeoutMs,
     spawn: (spawnSpec) => ctx.subprocess.spawn(spawnSpec),
     logger: ctx.logger, onError: (error, stopReason) => ctx.logger.warn(...)}`.
  Startup failures (steps 1–3) happen **before publication**: no `SubagentRun` was returned,
  and any partial resource must be released before rejecting. Step 4 publishes the run only
  after `spawn` returned a handle; `startAgyRun` validates the prompt (text-only, non-blank,
  ≤ 128 KiB, no NUL) before spawning, so a prompt rejection is also a pre-publication startup
  failure (`stage: prompt`).
- `ctx.logger.warn` on post-publication failures (`onError`), with the provider instance
  name, stop reason, and error message; `ctx.logger.debug` for usage/event accounting.

### 5.1 Default model constant

`DEFAULT_AGY_MODEL = 'gemini-4-argon-high'`, a single module constant and the `Config.model`
default, taken from the R3 evidence in `docs/recon/agy-capability-report.md`: Argon High
matched Hydrogen XHigh on the benchmark's acceptance suite, was ~1.8× faster, and used ~25%
fewer total tokens. `gemini-4-hydrogen-xhigh` remains the configurable deliberation
alternative; do not change the default without rerunning that benchmark.

The authenticated account exposes (recon §1 and `agy models`):

```
gemini-4-argon-low / -medium / -high
gemini-4-hydrogen-low / -medium / -high / -xhigh
gemini-pro-orchestrator-g1-pro            (Orchestrator (Argon))
gemini-3.8-flash-low / -medium / -high
claude-opus-5-5-low / -medium / -high
claude-sonnet-5-5-low / -medium / -high
gpt-oss-120b-medium
```

Gemini 4 Carbon exists only under Application Default Credentials (`AGY_ADC_AUTH`); on this
OAuth account `--model gemini-4-carbon-*` fails pre-model with “not recognized as a known
model”, so the spec's ADC explanation is correct. Every tiered id encodes its effort tier:
`--effort` is rejected alongside these ids and is unsupported for the orchestrator preset,
therefore this contract exposes **no** `effort` key. `init.model` echoes `--model` or is `null`
when omitted, so it is not the effective-model identifier.

## 6. `ctx.subprocess.spawn` and the child handle

Exact spawn call (the seam applies no defaults; every field is explicit):

```js
const child = spec.spawn({
  argv,                                  // §8.1 — executable first, prompt last
  cwd: spec.cwd,                         // asserted absolute + enterable
  stdio: {
    stdin: 'ignore',                     // prompt travels on argv; no stdin protocol
    stdout: 'pipe',                      // raw NDJSON stream, caller frames it
    stderr: 'pipe',                      // forwarded to the host's stderr, never parsed as data
  },
  graceMs: spec.disposeGraceMs,          // positive finite, <= MAX_TIMER_DELAY_MS
  env: spec.env,                         // explicit overlay; may be {}
  signal: request.signal,                // starts the managed-range termination procedure on abort
})
```

`spawn` returns a live `SubprocessHandle` synchronously and **throws synchronously** when the
signal is already aborted, argv/cwd/env/grace are invalid, or the provider cannot create the
handle (`<install>/node_modules/@deepseek-ai/dsh-subprocess/lib/types/index.d.ts`,
`SubprocessRuntime.spawn`).

### 6.1 Handle members consumed

| Member | Present with our stdio | Contract |
|---|---|---|
| `stdin` | `undefined` (`'ignore'`) | Not used. Teardown guards with `child.stdin?.end()` so a future `'pipe'` switch stays safe. |
| `stdout` | `Readable` | Raw NDJSON; the caller owns framing, line buffering, and backpressure. |
| `stderr` | `Readable` | Raw CLI logs/`AGY_ERROR` lines; forward chunks to `process.stderr` in a `try/catch` and keep them out of results/diagnostics. |
| `done` | `Promise<SubprocessOutcome>` | Direct child exit facts `{exitCode, signal}`; **rejects** for spawn/provider failures. Attach a `.catch` immediately so a post-teardown rejection cannot become unhandled. |
| `waitForExit(abortSignal?)` | always | Resolves `true` when the provider's **managed range** is empty; `false` if the argument aborts first; rejects when the provider can no longer prove quiescence. This is the teardown quiescence proof, not `done`. |
| `terminate()` | always | The seam's only termination verb; idempotent, no-op after the range is gone, and triggered by `signal`. It is not a dependency on the child cooperating. |
| `collected` | `{}` | No collect-mode streams were requested; unused. |
| `control` | `undefined` | No control pipe requested; unused. |

### 6.2 Environment overlay semantics (quote)

`<install>/node_modules/@deepseek-ai/dsh-subprocess/lib/types/index.d.ts`:

> “The ambient parent environment minus credential-shaped names and minus all `DSH_*` names —
> the canonical base every harness child starts from. `PATH`, `HOME`, locale, and proxy
> variables survive … (a deliberately forwarded credential or current `DSH_*` fact goes through
> the spec’s explicit `env`, which merges after this scrub). Both scrubs match case-insensitively.”

`.../lib/types/types.d.ts` (`SubprocessSpawnSpec.env`):

> “Explicit environment entries merged onto the implementation’s scrubbed parent base (see
> `scrubbedParentEnv`), with no namespace validation. A string is a deliberate caller opt-in, so
> a forwarded credential-shaped entry or current `DSH_*` fact survives the scrub; `undefined` is
> a tombstone that removes an ordinary ambient entry from the child.”

`<install>/node_modules/@deepseek-ai/dsh-subprocess/README.md`, “Environment every child starts from”:

> “Children never inherit the harness’s ambient secrets: credential-shaped names and ambient
> `DSH_*` facts are scrubbed, and the caller’s explicit `env` merges after that scrub. A
> deliberately forwarded credential or a current `DSH_*` deployment fact still reaches the
> child; an explicit `undefined` tombstone removes an ordinary ambient entry.”

Contract: pass `env` exactly as `Config.env` (never re-add credentials implicitly); agy's own
authentication is native to the user's CLI (token files), so the default `{}` is correct. The
schema (`z.dict(z.string())`) cannot express tombstones; if a deployment ever needs one, it must
go through a direct `ctx.subprocess.spawn` caller or a widened schema — not through this bundle.

### 6.3 Executable resolution (quote)

`SubprocessRuntime.resolveExecutable(command, env?, signal?)`:

> “Absolute paths are verified; bare names use the provider’s scrubbed PATH plus explicit
> environment overrides. Relative paths containing separators are rejected: the resolution base
> is undefined, so providers fail loud instead of guessing.”

Contract: call it once per `start()` and use its returned canonical absolute path as `argv[0]`.
Do not rely on `spawn`’s bare-name PATH lookup (it works for local, but resolution is the
documented fail-loud path and gives a clean `executable-not-found` startup diagnostic).

## 7. The agy child contract

### 7.1 argv (authoritative order)

```
[executable,
 '-p', prompt,                          // -p's value MUST be the next token
 '--output-format', 'stream-json',
 '--model', model,
 '--mode', mode,
 ...(skipPermissions ? ['--dangerously-skip-permissions'] : []),
 ...(sandbox ? ['--sandbox'] : []),
 ...addDirs.flatMap((dir) => ['--add-dir', dir]),
 ...(printTimeoutMs > 0 ? ['--print-timeout', goDuration(printTimeoutMs)] : []),
 '--log-file', logFile]
```

This is the invocation shape recon actually used (`docs/recon/protocol-notes.md` §1:
`agy -p "<prompt>" --output-format stream-json --model <model-id> [flags] --log-file <path>`)
and it satisfies the one hard constraint:

- **`-p` / `--print` / `--prompt` is a string flag whose value is the next argv token.**
  `.scratch/agy-scout/probe/p4-stdin/stderr.txt`: *“`-p` took “--output-format” as its prompt,
  so the intended prompt was left as an argument and ignored. Attach the prompt to the flag
  (-p='your prompt') and move --output-format elsewhere on the command line.”* Therefore
  `prompt` must be the token immediately after `-p`; nothing may sit between them. Flags
  **after** the prompt's value are safe (the value is already consumed) — the spec's original
  order is valid; only a non-adjacent prompt is wrong. A prompt that itself starts with `-` is
  safe because it is consumed as the value.
- `-p=<prompt>` (one token) is the CLI's recommended alternative and acceptable; keep the
  adjacent two-token form so tests assert one unambiguous argv sequence and no escaping
  decisions are needed for a prompt that happens to contain `=`.
- **Prompt transport is argv only.** Piping the prompt to stdin is ignored when an argv prompt
  is present (`p5-stdin-argv` responded `FROM-ARGV` while stdin carried `FROM-STDIN`); the
  stdin attempt (`p4-stdin`) failed at flag parsing. `--input-format stream-json` exists but is
  irrelevant to a one-shot argv prompt; never emit it.
- **Prompt size cap:** reject before spawn when the joined prompt text exceeds
  `MAX_PROMPT_BYTES` (128 KiB) or contains a NUL byte. `argv` is one OS token; Linux `ARG_MAX`
  (~2 MB including the environment) must not be tested by a delegated task, and exec failure
  would otherwise surface as an ambiguous spawn error.
- `--output-format stream-json` is the framing flag (from the p4 error text).
- `--dangerously-skip-permissions` is real (CLI log “Print mode:
  --dangerously-skip-permissions set, auto-approving all tool permissions”;
  `init.permission_mode: always-proceed`).
- `--mode accept-edits|auto|plan` applies the agent mode (CLI log “applying agent mode
  accept-edits”); `--sandbox` enables the terminal sandbox; `--add-dir` grants an extra writable
  directory; `--print-timeout` takes a duration (`3s` observed, exit code `3`, still a terminal
  `result` with `ERROR`/`print_timeout`).
- `--log-file` is the CLI's log destination. The provider runs in the DSH host (not the
  workspace-sandboxed bash tool), so it is not required to work around a read-only state
  directory; it is passed anyway so the child writes no state into `$HOME` and every run is
  isolated. Path: `<cwd>/.agy-<runUuid>.log`, created by agy, removed best-effort in teardown
  (ENOENT ignored). It must be unique per run (`runUuid` is the run id, §8.1); a shared path or
  a path outside `cwd` is a contract violation.
- `goDuration(ms)`: emit a Go duration string; `String(ms) + 'ms'` is the safe form
  (`--print-timeout 3000ms`), with `3s` as the observed equivalent. Never emit a bare number.

Flag values are plain argv strings (passed to the OS as-is; never shell-interpreted).

### 7.2 stdout framing and the parser (`lib/events.js`)

One JSON object per LF-terminated line. The envelope repeats the event name as the payload key:

```json
{"event":"init","conversation_id":"…","init":{"model":"…","cwd":"…","tools":[…]}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"write_file","tool_info":{"name":"write_file","parameters":{"Path":"…"}}}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":2,"state":"DONE","step_type":"tool","tool_name":"write_file","duration_seconds":0.3,"tool_info":{"name":"write_file","parameters":{"Path":"…"},"output":"1 lines, 9 bytes"}}}
{"event":"step_update","step_update":{"conversation_id":"…","step_index":1,"state":"DONE","step_type":"agent_response","duration_seconds":3.2,"usage":{"input_tokens":17452,"output_tokens":58,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":17510}}}
{"event":"result","result":{"conversation_id":"…","status":"SUCCESS","response":"…","duration_seconds":13.0,"num_turns":1,"usage":{"input_tokens":39782,"output_tokens":363,"thinking_tokens":0,"cache_read_tokens":48829,"total_tokens":40145}}}
```

Payload fields the parser may rely on (observed in `docs/recon/protocol-notes.md` §2 and
`.scratch/agy-scout/probe/p1-skip-perms/stdout.ndjson`):

| Event | Fields | Use |
|---|---|---|
| `init` | `init.model` (string **or `null`**; echoes `--model`, null when omitted), `init.cwd`, `init.tools[]`, `init.permission_mode` (`request-review` \| `always-proceed`) | log/verify the CLI honored the requested cwd and that the permission mode is the expected one; never model-visible |
| `step_update` | `conversation_id`, `step_index` (int, **not contiguous**; ACTIVE/DONE share it; never order by it), `state` (`ACTIVE`/`DONE`/`ERROR`), `step_type` (`user_input`/`agent_response`/`tool`/`finish`), `tool_name?`, `tool_info` (`{name,parameters,output?,error?}`), `duration_seconds?`, `usage?`, **`text_delta?`** | progress accounting; `agent_response.text_delta` is streamed visible-answer text and concatenation equals `result.response` (p1, verified byte-for-byte); tool `state: ERROR` is a tool-level failure the turn survives |
| `result` | `conversation_id` (may be `""` on pre-model errors), **`status`** (`SUCCESS`\|`ERROR`), **`response`**, `error?`, `finished_reason?` (`error`\|`print_timeout`\|`interrupted`), `duration_seconds`, `num_turns`, `usage{input_tokens,output_tokens,thinking_tokens,cache_read_tokens,total_tokens}`, **`denied_actions?`** (`[{action,display_name}]`), `structured_output?`, `json_schema?` | terminal answer, usage log, failure/denial facts |

Observed process exit codes (recon §1): `0` success, `1` error (model/run error, interrupt),
`2` flag parse error, `3` print timeout. Include the code as a fixed diagnostic fact.

Parser rules (the unit-test surface):

1. Split chunks on `\n`; keep a partial-line buffer across chunks. A chunk may split a JSON
   line anywhere (test this explicitly).
2. Trim the line; skip empty lines. `JSON.parse` in a `try/catch`: a malformed line is
   **dropped and counted** (`malformedLines`), never fatal — the CLI may interleave noise.
3. A parsed value counts as an event only when it is a non-null object with a string `event`
   property. `payload = value[value.event]` when that is an object, else `undefined`.
4. Unknown `event` names are ignored and counted (`unknownEvents`); unknown payload fields are
   ignored. The parser never throws on protocol drift.
5. The **first** `result` event wins the terminal slot; later results are ignored. Record
   `terminal` (payload object) and `terminalAfterSteps`.
6. **Accumulate `step_update.text_delta` into one visible-text buffer** (for
   `step_type === 'agent_response'`, when the value is a string). Cap the buffer at
   `MAX_CAPTURED_TEXT_BYTES` (1 MiB) and mark it truncated beyond that; never grow unbounded.
   The terminal `response` is authoritative when present; the delta buffer is the partial-answer
   source for runs that fail before a terminal result.
7. `step_update.state === 'ERROR'` is **not** a run failure: it is a tool-level error the model
   may recover from (observed `run_command` failure with exit 0 and a later `SUCCESS` result).
   Count it (`toolErrors`) and keep only `tool_name`/`error.type` as safe facts.
8. Cap one line at 1 MiB (`maxLineBytes`); an oversized line is discarded and counted
   (`oversizedLines`). This bounds a hostile/looping child's memory. The trailing incomplete
   line at stream end is dropped and counted (`partialAtEnd`).
9. Nothing else from the stream is retained: `terminal`, `init` (model/cwd/permission_mode),
   the capped `text_delta` buffer, counters, the last `step_type`/`tool_name`, and usage
   records. Never retain raw payloads, tool parameters, or `structured_output`.
10. `stderr` is **not** NDJSON and must never be parsed as such. The CLI prints
    `AGY_ERROR: {json}` lines there for print timeouts (e.g.
    `.scratch/agy-scout/probe/p10-print-timeout/stderr.txt`:
    `AGY_ERROR: {"short_error":"…","status":"DEADLINE_EXCEEDED","retryable":false,"reason":"print_timeout"}`).
    An optional second pure parser may extract only `status` and `reason` from those lines as
    **fixed facts** for diagnostics; `short_error`/`error` text is not copied into results
    (it can embed CLI/model-selection detail).

Partial assistant text **is available** through `text_delta` (and concatenation equals the
terminal `response`). It is not a separate protocol object: a run that fails before a terminal
`result` may still yield the accumulated visible text as partial `output`. A SIGKILL leaves no
`result` line at all, so settlement must come from stream end/exit + the abort flag, never from
a result event alone.

### 7.3 Result mapping (authoritative)

| Observation | `SubagentResult` |
|---|---|
| terminal `status === 'SUCCESS'` with non-blank `response` | `{ output: [{ type: 'text', text: response }], stopReason: 'completed' }`. If `denied_actions` is non-empty (a partial denial), still completed; log the action names via `ctx.logger.warn` (a `completed` result cannot carry a diagnostic). |
| terminal `status === 'SUCCESS'` with blank/absent `response` | **error**: `{ output: [], stopReason: 'error', diagnostic }` with `stage: result`, `category: invalid-result`; the diagnostic names `denied_actions` (`write_file`/…) when present, otherwise states that the child completed without an answer. (Reference parity: both official backends treat “completed without an answer” as an error. The recon notes suggested `completed` per spec; see `risk-notes.md` C8.) |
| terminal `status !== 'SUCCESS'` (observed: `ERROR`, including pre-model failures with no `init`) | `{ output: [partial text if any], stopReason: 'error', diagnostic }` with status, `finished_reason` (`error`/`print_timeout`/`interrupted`), exit code, and counters. |
| stdout ends with no terminal `result` (e.g. SIGKILL) | `{ output: [accumulated text_delta text if non-blank], stopReason: 'error', diagnostic }` stage `process`/`result`, category `invalid-result`, exit code/signal + counters |
| `done` rejects (spawn/provider failure after publication) | `{ output: [partial text if any], stopReason: 'error', diagnostic }` stage `process`, category `unknown` |
| local abort/dispose settles first | `{ output: [terminal response if already captured, else the accumulated text], stopReason: 'aborted' }` — `settleRunResult` owns this path; the CLI may also have printed `ERROR`/`interrupted`, which must not override `aborted` |
| failure/abort while usage was observed | usage is still logged through `ctx.logger.debug`; `SubagentResult` has no usage field (seam contract) |
| `status === 'SUCCESS'` and the process later exits non-zero | still `completed`; exit facts are logged, not promoted to a failure (the terminal result is authoritative) |
| startup failure before publication (`start()` rejects) | no run; the tool layer turns the rejection into an errored tool result |

Diagnostic format (provider-authored, fixed facts only, seam-bounded to 4096 UTF-8 bytes by
`settleRunResult`):

```
Product subagent failure (product: agy; stage: result; category: product-error; status: ERROR; reason: print_timeout; exit code: 3; events: init=1 step=2 result=1 tool_errors=0 denied=0 malformed=0)
```

`stage` ∈ `executable-not-found | spawn | prompt | result | process | teardown | resolve`;
`category` ∈ `invalid-result | product-error | process | teardown | unknown`; `status`,
`finished_reason`, exit code, and `denied_actions` names are fixed CLI vocabulary. Never
include: prompts, tool inputs, file contents, environment values, credentials, raw protocol
payloads, `structured_output`, stderr text, or the log file's contents. `response` text is
returned as-is (it may contain absolute `file://` links; no redaction is part of this contract).

## 8. Lifecycle and result plumbing (`lib/run.js`)

### 8.1 `startAgyRun(request, spec)` sequence

1. `textTask(prompt)` — reject before spawn when `prompt` is empty, contains any non-`text`
   block, or every text block is blank; reject when the joined text exceeds
   `MAX_PROMPT_BYTES` (128 KiB) or contains a NUL byte. Join multiple text blocks with
   `'\n\n'` into the single argv prompt (reference rule, same wording as Codex/Claude Code).
2. If `request.signal.aborted` → throw the fixed aborted message.
3. Create the run id: `const runUuid = randomUUID(); const id = brandString(runUuid)`.
   `brandString` is an identity at runtime (`<install>/node_modules/@deepseek-ai/dsh-brand/README.md`),
   but the run id **must** be `brandString<SessionId>(randomUUID())` — a string in the shared
   Session-id namespace and unique across all parents, providers, and local Sessions; a
   collision rejects startup with `DUPLICATE_CHILD` and disposes the new handle without replacing
   the existing run. The same `runUuid` names the log file, so `run.id` and the log basename are
   provably one value.
4. `logFile = join(cwd, '.agy-' + runUuid + '.log')`; build `argv` (§7.1).
5. `child = spec.spawn({...})`; a synchronous throw is a startup failure (category `spawn`).
6. Create the per-run cancellation controller:
   ```js
   const runAbort = new AbortController()
   const requestCancel = () => { if (!runAbort.signal.aborted) runAbort.abort(new Error('subagent-agy: run cancelled locally')) }
   const onAbort = () => requestCancel()
   request.signal.addEventListener('abort', onAbort, { once: true })
   ```
   The `signal` passed to `spawn` drives the managed-range termination; `runAbort` is the
   local `cancelled()` predicate and never depends on the child cooperating.
7. Attach the stdout line reader and stderr forwarders; build the parser; resolve a
   `terminal` promise from the parser.
8. Attach `child.done.then(outcome => { exitFacts = outcome }, () => {})` **immediately**
   (outcome capture, no unhandled rejection).
9. `settleRunResult({ attempt, collectOutput, collectDiagnostic, cancelled: () => runAbort.signal.aborted,
   onError: spec.onError, signal: request.signal, onAbort })`, then return
   `subprocessRunHandle({ id, result, signal: request.signal, onAbort, requestCancel, teardown })`.

### 8.2 `attempt` — the terminal race

The attempt settles when **either** the first terminal `result` event arrives, the stdout
stream ends without one, or `done` rejects. It must not treat `done` resolving (direct exit)
as “no result yet”: the direct-exit promise can settle before the last buffered stdout line is
delivered. Contract:

- `streamEnd` = a promise resolved on stdout `'end'`, rejected on stdout `'error'`.
- `spawnFailure` = `child.done` rejection (post-publication provider failure).
- `attempt = race([terminalOrStreamEnd, spawnFailure])`:
  - terminal arrived → map per §7.3, then return.
  - stdout ended without terminal → await `race([child.done.catch(() => {}),
    setTimeoutBounded(resultDrainMs)])` for exit facts, then throw a `RunFailure` with
    stage `process`/`result` and category `invalid-result`.
  - `resultDrainMs = Math.min(spec.disposeGraceMs, 2000)`: bounds the case where a survivor
    holds the stdout pipe open after the direct child exited (otherwise the result would never
    settle and the manager would never reach dispose).
- `collectOutput()` returns the terminal `response` text block when one was captured; otherwise
  (failure/abort before a terminal result) it returns the capped `text_delta` accumulation when
  non-blank, else `[]`. The same snapshot serves the `aborted` settlement.
- `collectDiagnostic()` returns the single composed diagnostic; it is only consulted by
  `settleRunResult` on the failure path.
- `onError` (seam-provided sink) wraps `ctx.logger.warn`; a throw from it is contained by the
  seam.

### 8.3 `settleRunResult` invariants (from `out-of-process.d.ts`)

`result` **never rejects after publication**:

- A normally completed attempt resolves as `{ output: collectOutput(), stopReason: 'aborted' }`
  when `cancelled()` is already true; otherwise the provider result is normalized (diagnostic
  byte limit applied).
- A rejected attempt resolves as `aborted` if `cancelled()` is true (covers a rejection already
  queued when cancellation arrives); otherwise it resolves as `stopReason: 'error'` with
  `collectDiagnostic()` (also byte-limited) and calls `onError(error, 'error')` inside a
  `try/catch`.
- The abort listener is removed on **every** path (`finally`).
- Provider diagnostics and the seam's own limit are one rule: ≤ 4096 UTF-8 bytes, truncation
  signalled (the seam appends `\n[diagnostic truncated]`). Do not hand-truncate; let the seam
  enforce it.

### 8.4 `subprocessRunHandle` and `dispose` idempotency

`subprocessRunHandle` publishes the run handle: `{ id, result, dispose }`. `dispose()` is
idempotent through one memoized teardown promise:

1. first call only: `signal.removeEventListener('abort', onAbort)`,
2. `requestCancel()` (settle local cancellation before the child is stopped),
3. `disposal = teardown()` and return it; every later call returns the same promise.

`teardown` contract (backend-owned ladder, reference-parity order):

```js
async function teardown() {
  detach stdout/stderr listeners and stop the parser
  try { child.stdin?.end() } catch {}
  child.terminate()                       // idempotent; no child cooperation assumed
  try { await child.waitForExit() } catch (error) { throw new RunFailure({stage:'teardown', outcome, category:'teardown'}, error) }
  await child.done.catch(() => {})        // quiescence proven; a prior rejection is not re-raised
  try { await unlink(logFile) } catch { /* ENOENT and failures are ignored */ }
}
```

- `waitForExit()` (not `done`) is the quiescence proof; `done` alone can hide a surviving
  descendant.
- The CLI may need up to ~30 s to finish its own shutdown after printing a result
  (`docs/recon/protocol-notes.md` §9.3, changelog 1.5.5); the backend does **not** wait that
  window — once the terminal result settled, `dispose()` starts the managed-range termination
  immediately and proves quiescence with `waitForExit()` bounded by `graceMs`. On SIGTERM the
  CLI exits promptly (`p13`); an unfinished shutdown is killed by the provider's ladder.
- A teardown failure rejects `dispose()`; it never replaces a captured `result`.
- The spawn spec's `signal: request.signal` independently starts the same termination
  procedure, so an abort does not wait for `dispose` to stop the child.
- Teardown must be safe to call after the child exited normally (`terminate()` no-op,
  `waitForExit()` immediate) — `dispose` runs after every settled result.

## 9. File split (plain JavaScript) — exact imports

Three runtime files plus optional hand-written types. No build step, no TypeScript.

### `lib/index.js` — plugin entry, Config, provider

```js
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import {
  NO_START_CAPABILITIES,
  assertPositiveFinite,
  assertUsableCwd,
} from '@deepseek-ai/dsh-subagent'
import {
  DEFAULT_DISPOSE_GRACE_MS,
  startAgyRun,
} from './run.js'

export const name = 'subagent-agy'
export const inject = ['subagents', 'subprocess']
// constants (DEFAULT_PROVIDER_NAME, DEFAULT_MODE, MODES, DEFAULT_AGY_MODEL)
export const Config = z.object({ … })          // §3
class AgyProvider { … }                        // §5
export function apply(ctx, config) { … }       // §2, §5
```

Owns: all DSH service wiring, Config schema, default resolution and validation, provider
registration. It must not contain process or protocol logic.

### `lib/run.js` — child lifecycle

```js
import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { settleRunResult, subprocessRunHandle } from '@deepseek-ai/dsh-subagent'
import { createAgyParser } from './events.js'

export const DEFAULT_DISPOSE_GRACE_MS = 3_000
export function agyArgv(spec) { … }             // §7.1 (exported for unit tests)
export async function startAgyRun(request, spec) { … }  // §8
```

Owns: prompt validation, argv construction, spawn, stdout/stderr attachment, terminal race,
result settlement, run-handle publication, teardown ladder. `spec.spawn` is the injection seam
(tests pass a fake factory; production passes `ctx.subprocess.spawn`), exactly like the
reference `CodexRunSpec.spawn`.

### `lib/events.js` — pure agy stream parser

```js
// no imports at all — pure module, unit-testable with zero installed dependencies
export const MAX_AGY_LINE_BYTES = 1 << 20
export const MAX_CAPTURED_TEXT_BYTES = 1 << 20
export function parseAgyLine(line) { … }                 // one object | undefined
export function createAgyParser(options) { … }           // { pushChunk, finish, state }
export function parseAgyErrorLine(line) { … }            // optional AGY_ERROR facts
```

Owns: envelope parsing, line buffering, `text_delta` accumulation (capped), counters, terminal
capture, oversize/partial handling. Must not import DSH packages, `node:fs`, or any service;
must not retain raw payloads or tool parameters.

### `lib/types/index.d.ts` (optional, hand-written)

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentRun, SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
```

Only if `package.json` declares `types`/`exports.types`. Its imports are **type-only**;
none of these packages are imported at runtime. Keep the declared `Config` in sync with the
schemastery schema and the provider/run exports.

## 10. Locale JSON schema and plugin-page metadata

Display text is read by `<install>/node_modules/@deepseek-ai/dsh-app-boot/lib/types/package-meta.d.ts`
(`readPluginMeta`) and `<install>/node_modules/@deepseek-ai/dsh-plugin-detail` without loading
plugin code. Observed reference shape (`<home>/profiles/web/node_modules/@deepseek-ai/dsh-subagent-codex/locale/en.json`):

```json
{
  "meta": {
    "title": "Codex subagent",
    "description": "Delegate one task to Codex using its native authentication and settings."
  }
}
```

Contract for this bundle:

`locale/en.json`
```json
{
  "meta": {
    "title": "Agy subagent",
    "description": "Delegate one task to agy (Google Antigravity CLI) using its native Gemini authentication and settings.",
    "detail": "README.md"
  }
}
```

`locale/zh.json`
```json
{
  "meta": {
    "title": "Agy 子智能体",
    "description": "使用 agy（Google Antigravity CLI）原生 Gemini 认证和设置委派单个任务。",
    "detail": "README.zh.md"
  }
}
```

Rules (authoritative, from `package-meta` and `dsh-plugin-detail`):

- Only `meta.title` and `meta.description` are read as display text. If present they must be
  non-empty strings (whitespace-only or non-string is a metadata diagnostic, not a crash).
- English fallback: `title` falls back to the manifest `name`, `description` to the manifest
  `description`; a language file that omits a field simply contributes nothing.
- File name is the lowercased language id (`en.json`, `zh.json`, `ja.json`, …); ids must match
  `/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*/`. Every locale file must live in the same directory as
  the resolved `en.json` and be exported (`./locale/*.json`). No `en.json` → only manifest
  fallbacks.
- `meta.detail` is optional: a `/`-separated `.md`/`.markdown` path relative to the package root,
  read by the plugin **detail** page in the user's language chain; malformed paths or missing
  files make the detail read fail (the README is not substituted then, so only declare it when
  the file ships in `files`). Without it the page falls back to `README.md`.
- Extra locale files (`de/es/fr/ja/pt/ru`) are optional; adding them costs nothing and mirrors
  the references. Keep `en.json` and `zh.json` mandatory for this project.
- The bundle-level display uses the package-root specifier (`<PACKAGE_NAME>`): title/
  description/icon from our locale + manifest. The **provider row** reuses that same metadata.
  The **tool row** displays `@deepseek-ai/dsh-tool-subagent`'s own locale
  (`"tool-subagent"` en / `"子智能体委派工具"` zh) and cannot be customized by this bundle.
- `dsh.meta` does not exist in 0.2.2-rc.1; do not look for plugin-page fields there.
- `README.i18n.yaml` is DSH-monorepo docs tooling only; no installed reader.

## 11. `icon.svg` requirements

From `package-meta` / `resolvePluginResource` / `dsh-package-manifest`:

- Declared by `package.json` `"icon"` as a **relative path inside the package directory**
  (absolute paths, URLs, and escapes outside the manifest directory are metadata errors).
  The file may alternatively be exposed as the package-owned `<PACKAGE_NAME>/icon` resource
  (declare `"./icon": "./icon.svg"` in `exports`); a declared `icon` outranks it.
- Accepted types: `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`; **≤ 256 KiB** raw; must be a regular
  file. Errors keep the text metadata and surface a diagnostic (the plugin stays manageable).
- Rendering contract: the reader embeds it as a `data:` URL in the plugin page; use a
  self-contained SVG (no external references, no scripts).
- Geometry used by both reference bundles: `width="36" height="36" viewBox="0 0 36 36"`, no
  intrinsic margin, `fill` via gradients. This bundle should ship its own agy “A” mark at the
  same 36 × 36 / `viewBox="0 0 36 36"` geometry (SVG uses `stroke`/`fill` freely; keep the
  artwork minimal).
- Keep the file small: the plugin **market** index accepts a relative icon URL or an inline
  `data:` icon whose decoded payload is at most 32 KiB, so a few KiB SVG works in both channel
  shapes. Do not reuse the official bundles' icon files unchanged (same art is not an identity).

## 12. Install, verify, and remove

### 12.1 What `plugin_manager install_bundle` needs

- `target` = the **absolute path to the package directory** (this repository root when
  `package.json` is at the root). Relative paths are refused by the install-spec parser
  (the Host's CWD is meaningless to a browser client); registry/git/tarball specs are the
  published-channel alternatives.
- An M/L session with `danger-full-access` or an approval for the call; installation executes
  package-manager code in-process. `pnpm` must be on `PATH` or configured
  (`plugin-manager` `pnpmCommand`).
- Optional `approvedBuilds` only when the result reports `pendingBuilds`; this package ships no
  install scripts, so it should never be needed.
- Result (`ChangeResult`): `application ∈ applied | restart-required | overridden | failed |
  cancelled`, `stage ∈ install | enable`, `bundle`/`version`, `error.code`
  (`invalid-spec | not-bundle | incompatible-version | unsupported-platform | already-installed
  | operation-error | …`), `pendingBuilds`, `packageResult`, `failedAt`.
- Local absolute-path installs are linked into the profile (pnpm's `link:` protocol, no
  dependency installation): the profile gets a symlink to this directory, edits are visible
  after a module reload/restart, and the recorded dependency is machine-local (verification
  only, not a publication surrogate). The peers-only manifest (§1) is what makes this work.

### 12.2 Verification sequence (web profile)

1. `plugin_manager` `list_bundles` → `<PACKAGE_NAME>` absent (or present as a known install).
2. `plugin_manager` `install_bundle` `{target: "<repo absolute path>"}` → expect
   `application: applied` (web profile has `patchReload: live`, so rows mount without restart).
3. Rows: `cordis_inspect_query` (platform `host`, provider `Config`, method `listConfigs`)
   with `name: "<PACKAGE_NAME>"` → the provider row id `subagent-agy`, its Config status/schema;
   the same call with `name: "@deepseek-ai/dsh-tool-subagent"` → the `tool-subagent-agy` row.
   `plugin_manager` `list_plugins` shows both rows enabled/active.
4. Tool visibility: `cordis_inspect_query` (platform `host`, provider `Tool`, method
   `listTools`) → the returned list contains **`subagent_agy`** (and its `cwd`/`description`/
   `prompt` schema). The current profile already lists `subagent_codex`/`subagent_claude_code`,
   which is the expected shape.
5. Functional smoke (costs Gemini quota): invoke `subagent_agy` once from a session, or run
   `node scripts/probe-agy.mjs` separately (bounded, opt-in; see `test-plan.md`).
6. On `restart-required` (`no-hmr`, `package-moved`, `host-module`, `module-comparison`):
   restart the app/profile, then repeat steps 3–4. Do not treat a restart-required install as a
   failure.

### 12.3 Removal on failure

1. `plugin_manager` `remove_bundle` `{target: "<PACKAGE_NAME>"}` → removes the profile dependency
   and deselects the bundle layer; the result reports `application` and any `error.code`
   (`bundle-in-use`, `stop-profile`, `not-removable`, `operation-error`).
2. Confirm the rollback: `list_bundles` no longer lists it; inspector `listTools` no longer
   contains `subagent_agy`; `list_plugins` no longer lists the two rows.
3. Hardware failure recovery: the profile keeps `cordis.patch.yml.known-good`; do not hand-edit
   the profile, but if the profile cannot boot after a failed install, restarting with the
   saved profile state (or removing the recorded dependency through `plugin_manager`) restores
   it. The manager restores `package.json`/`pnpm-lock.yaml` itself when an installation run
   fails; downloaded files may remain on disk.
4. A `restart-required` removal (bundle ran since startup) needs a restart before the rows
   disappear.

## 13. Compatibility and publication fields

- Compatibility: `engines.dsh` decides (see §1.1). Refusals name `engines.dsh` or the unmet
  peer; an exact-version exemption lives in the profile's `compatibility.json` (never in this
  package). Do not ship `workspace:` values.
- Publication (details in `docs/market/`): the market entry's `name`, `version`,
  `publishTimestamp`, `engines.dsh`, title/description and icon must match this package.
  Installing it through the plugin manager also requires the package to declare a readable
  `dsh.bundle.patch`; a package without a bundle patch is refused as `not-bundle` (the market
  validator itself does not check bundle declarations).
- `publishConfig.access: public`; a scoped name requires it and the market `name` must carry
  the scope.

## 14. Conformance checklist

- [ ] `package.json` matches §1 (fields, peers, `engines.dsh`, `files` completeness, icon).
- [ ] `cordis.patch.yml` is exactly §4; provider row first; `maxDepth: provider-managed`.
- [ ] `lib/index.js` exports `name`, `inject`, `Config`, `apply`; no async apply; provider
      advertises `NO_START_CAPABILITIES`, `inheritsParentContext = false`, no
      `prepareContinuable`/`agentRouteDefaults`.
- [ ] Config defaults and validation match §3; `disposeGraceMs` validation runs before any
      spawn; `MAX_TIMER_DELAY_MS` import is used.
- [ ] argv matches §7.1: prompt final token adjacent to `-p`; unique `--log-file` in `cwd`;
      no `--input-format`; no `--effort`.
- [ ] Parser tolerates malformed/unknown/oversized/partial lines and chunk splits, captures the
      first terminal `result`, accumulates `text_delta` (capped), ignores tool-step `ERROR`,
      `structured_output`, and `step_index` ordering (§7.2).
- [ ] Result mapping matches §7.3 (empty-response and `denied_actions` errors, non-`SUCCESS`
      statuses, partial text on failure/abort, exit-code facts).
- [ ] Prompt is the token immediately after `-p`; prompt cap (128 KiB) and NUL rejection run
      before spawn; `--log-file` is unique per run inside `cwd` (§7.1, §8.1).
- [ ] Diagnostics carry fixed facts only (status, finished_reason, exit code, denial names,
      counters) and rely on the seam's 4096-byte limit (§7.3, §8.3).
- [ ] Run id is `brandString(randomUUID())` (Session-id namespace, unique); dispose is
      idempotent; `waitForExit` (not `done`) proves quiescence; log file is removed (§8).
- [ ] Locale files match §10 and are exported; icon matches §11.
- [ ] Install/verify/removal steps in §12 were executed and their outputs captured
      (`evidence/INT-001/`).
