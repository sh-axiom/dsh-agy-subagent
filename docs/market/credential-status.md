# Credential and environment status — publication feasibility (2026-11-15)

Observed on this machine at 2026-11-15 ~14:55–15:05 (Asia/Shanghai), DSH 0.2.2-rc.1, profile `web`.
All commands were read-only; nothing was published, installed, logged in, or written outside this
repository. Values that could be secrets are reported as presence/absence only.

## Runtime

| Item | Observed | Source |
|---|---|---|
| DSH version | `0.2.2-rc.1` | `dsh --version` |
| npm | `12.2.2` | `npm --version` |
| pnpm | `10.33.3` | `pnpm --version` |
| Node | `v26.13.1` | `node --version` |
| npm default registry | `https://registry.npmjs.org/` | `npm config get registry` |
| pnpm registry | `https://registry.npmjs.org/` (same effective value) | `pnpm config get registry` |
| pnpm `minimumReleaseAge` | **unset** (`undefined` for both `minimumReleaseAge` and `minimum-release-age`) | `pnpm config get …` |

## npm authentication

| Check | Result |
|---|---|
| `npm whoami` | **FAILS**: `npm error code ENEEDAUTH`, "need auth … `npm login`" |
| `~/.npmrc` | **does not exist**; token-key count `grep -c '_authToken'` = 0 |
| npm write path | **read-only in this session**: `npm view …` fails `EROFS` on the npm cache/logs under the home directory (workspace-write sandbox; "Log files were not written …") |

Conclusion: **no npm credentials are available**, and this agent session cannot perform npm publish even
if they were, because the npm cache and logs live outside the writable workspace. Publishing must be run
by the user in their own terminal after `npm login --auth-type=web` (npm 12) or by providing a granular
publish token.

## npm name availability (registry HTTP status, `https://registry.npmjs.org/<name>`)

| Name | HTTP | Finding |
|---|---|---|
| `dsh-agy-subagent` | 404 | free |
| `dsh-antigravity-subagent` | 404 | free |
| `@kingxiao/dsh-subagent-agy` | 404 | free name, but scope ownership is unverified (npm scopes are lowercase; GitHub login is `account-b`) |
| `dsh-subagent-agy` | 200 | taken: latest `0.6.3`, author `mokngai`, repo `Michael-LY/dsh-subagent-agy`, 9 versions, created 2026-11-03; `engines.dsh = ">=0.2.2-rc.3 <0.3.0-0"` → incompatible with the running 0.2.2-rc.1 |
| `dsh-subagent-antigravity` | 200 | taken: latest `0.1.0`, author `PipeDream941`, repo `PipeDream941/dsh-subagent-antigravity`, 2 versions, created 2026-10-19; `engines.dsh = ">=0.2.1-rc.2 <0.3.0-0"` |
| `dsh-plugin-shop-catalog` | 200 | community catalog data package (LivXue), latest `2026.1113.0`, 142 versions |
| `awesome-dsh-plugin-feed` | 200 | community market-feed data package (bruc3van), latest `0.20261115.0`, 114 versions |

## GitHub authentication (`gh auth status`, `gh api user`, `gh api rate_limit`)

| Check | Result |
|---|---|
| Active account | **account-b** (keyring, Git protocol https) |
| Token scopes | `gist`, `read:org`, `repo`, `workflow` |
| Second account | `sh-axiom`, logged in but inactive |
| Account facts | user `account-b`, name "K ", email `null` (token lacks `user:email`), 13 public repos, created 2013-03-04 |
| API budget | GitHub REST rate limit 4816/5000 remaining (plenty) |
| `account-b/dsh-agy-subagent` | **404 — free** |
| `account-b/dsh-antigravity-subagent` | 404 — free |
| `account-b/agy-plugins` | 404 — free |

Conclusion: repository creation and pushes for a public repo are available **with the `repo` scope**, but
repository creation was **not exercised** (it would modify external state). Treat "can create repo" as
highly likely, not proven.

## Git identity for commits

| Check | Result |
|---|---|
| `git config --global user.name` | **empty** |
| `git config --global user.email` | **empty** |

Any release commit needs an identity, either set globally or passed per commit
(`git -c user.name=… -c user.email=… commit`). `account-b@users.noreply.github.com` is an acceptable
noreply identity.

## Registry and raw-host reachability (from this machine)

| Endpoint | Result |
|---|---|
| `https://registry.npmjs.org/` (via package metadata requests) | 200 |
| `https://registry.npmmirror.com/dsh-subagent-agy` | 200 |
| `https://raw.githubusercontent.com/.../README.md` (real file) | 200 |
| `https://LivXue.github.io/dsh-plugin-shop/v1/index.json` | 200 |
| `https://bruc3van.com/dsh-plugins/index.json` | 200 (format-1 index, 1.9 MB) |

## Profile / index state (read-only observation)

| Check | Result |
|---|---|
| Profile | `web` (the active profile directory; home-relative `~/.dsh/profiles/web`) |
| DSH profile bundles | includes `@deepseek-ai/dsh-experimental-plugin-market-bundle` → the `plugin-market` service and the Web Discover tab are available |
| Profile `cordis.patch.yml` | **no `plugin-market` override and no `indexes` configuration** → the service runs with its default `indexes: []`, i.e. **no index source configured** |
| Bundles installed from npm | `@deepseek-ai/dsh-subagent-claude-code`, `@deepseek-ai/dsh-subagent-codex` (0.2.2-rc.1) |
| DSH installation packages checked | `dsh-plugin-market`, `dsh-plugin-market-index`, `dsh-package-manifest`, `dsh-plugin-manager`, `dsh-experimental-plugin-market-bundle`, all `0.2.2-rc.1` |

Consequence: Discover will list nothing until the user adds an index source; there is no official index
to fall back on.

## Market-format validation evidence

| Check | Result |
|---|---|
| Validator copied read-only into `.scratch/market/validator/` (`lib/index.js` + `node_modules/semver` 7.8.6, copied from the DSH installation) | no install performed |
| `node` [validate-example.mjs](.scratch/market/validate-example.mjs) | **exit 0**: [index.example.json](docs/market/index.example.json) parses; icon resolves to
`https://raw.githubusercontent.com/account-b/dsh-agy-subagent/main/icon.svg`; install target
`git+https://github.com/account-b/dsh-agy-subagent.git#aaaa…`; 9/9 negative cases rejected with the
expected `MarketIndexError` paths |
| Output retained at | [validation-output.txt](.scratch/market/validation-output.txt) |

## Release-cooldown facts that could block a fresh publish

- pnpm here is 10.33.3 with `minimumReleaseAge` unset: a fresh npm publish installs normally **today**.
- pnpm 11+ enables a default release cooldown. The LivXue shop docs warn that installing without an
  explicit version can resolve to an older release because of it. DSH's market installs exact versions,
  but the profile's pnpm config still governs; a fresh version may be held back or resolved late.
  Mitigation: pin the exact version, wait out the window, or use the Git source (no cooldown).
- npm 12 has no publish-side cooldown; the blockers for channel (a) are authentication and, optionally,
  provenance (only attachable from a CI provider with OIDC).

## What the user must provide

1. **npm path (only if channel (a) is chosen):** run `npm login --auth-type=web` on this machine (or
   supply a granular publish token with publish permission, not pasted into documents/chat), report the
   npm **username** (to decide the scoped fallback name), and complete 2FA/`--otp` at publish time.
2. **Git identity:** authorize `user.name=account-b` / `user.email=account-b@users.noreply.github.com`
   (or supply other values).
3. **Repo name and visibility:** confirm `account-b/dsh-agy-subagent` (free) and **public** visibility;
   private repos cannot be fetched by Discover or installed by third parties.
4. **Authorization to create the repo and push** — this session's agents are limited to research and
   must not modify npm/gh/profile/DSH state; the user (or an explicitly authorized step) runs the
   commands in [publish-plan.md](docs/market/publish-plan.md).
5. **Install approval:** `plugin_manager` installation requires danger-full-access/approval; approvals
   are disabled in this agent session.
6. **Explicit release confirmation** and the channel decision recorded in `feedback/INT-001.md` before
   anything is published (per [agent.md](agent.md)).

## What remains blocked without the user

- Publishing to npm: **blocked** (no auth; sandbox cannot write npm cache).
- Creating the public repo and pushing: **blocked by policy for this session**, executable by the user.
- Adding the index source to the profile: needs the Discover/Settings UI (or a profile config change),
  both outside this task's writable scope.
- Appearing in bruc3van's format-1 Discover index: blocked by its human review plus the 1000-entry,
  star-ranked cap (current floor 5 stars), not by format support.
