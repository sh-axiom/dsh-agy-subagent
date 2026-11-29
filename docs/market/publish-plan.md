# Publication channel plan — dsh-agy-subagent (INT-001 R5)

Decision-ready comparison for publishing the agy subagent bundle through a DSH plugin channel.
Runtime facts: DSH **0.2.2-rc.1**, profile **`web`**, npm **12.2.2**, pnpm **10.33.3**, Node **26.13.1**,
`plugin-market` bundle already listed in the profile's `dsh.profile.bundles`, **no index source
configured**, npm unauthenticated, `gh` authenticated as **account-b** with `repo` scope.
Evidence for every claim below is recorded in [credential-status.md](docs/market/credential-status.md).

The DSH installation under `node_modules/@deepseek-ai/` states the channel situation itself:

- `@deepseek-ai/dsh-experimental-plugin-market-bundle/README.md`: "There is no official index; Discover
  lists only the index sources the user adds."
- `@deepseek-ai/dsh-plugin-market/README.md`: "No index source is configured by default, so the Host
  sends no index request until a user adds one."

So "publish on the DSH plugin channel" concretely means **one of**: an npm registry package, a Git-hosted
bundle listed in a format-1 index, or both. Discover can only consume format 1; community catalogs that
ship their own schema are separate delivery surfaces.

## Channel comparison

| | (a) npm public package | (b) public GitHub repo + self-hosted format-1 index | (c) community catalogs | (d) local install only |
|---|---|---|---|---|
| Credentials needed | npm auth (missing) | `gh`/git push as account-b (present) | none (automatic harvest) | none |
| Artifact | registry tarball, `name@version` | commit-pinned `git+https…#<commit>` | listed in someone else's catalog | package directory / `link:` dependency |
| Discovery in DSH Discover | only via an index entry (no official index) | **directly**, user adds one URL | LivXue via its shop plugin; bruc only if it clears review + top-1000-by-stars | none (local only) |
| Reproducible | yes, by version | yes, by 40-hex commit | depends on catalog | no |
| Release cooldown risk | pnpm ≥11 `minimumReleaseAge` may hold a fresh version | none | none | none |
| Provenance | only from CI OIDC | commit SHA is the provenance | n/a | n/a |
| Time to available | minutes after publish + index update | minutes after index push + user adds source | LivXue ~1 day; bruc review (days) + star rank | immediate |
| Blocker today | **no npm auth** | none (repo must be public) | acceptance gates | nothing |

## (a) npm public package

**Name availability** (registry check, 2026-11-15):

| Name | Status | Notes |
|---|---|---|
| `dsh-agy-subagent` | **404 — free** | passes npm name grammar; recommended name |
| `dsh-antigravity-subagent` | 404 — free | equally usable; less specific |
| `dsh-subagent-agy` | **taken** | third party `0.6.3` (author mokngai, repo `Michael-LY/dsh-subagent-agy`, 9 versions); its `engines.dsh` is `>=0.2.2-rc.3 <0.3.0-0`, so it is **not compatible with the running 0.2.2-rc.1** |
| `dsh-subagent-antigravity` | **taken** | `0.1.0` (author PipeDream941, repo `PipeDream941/dsh-subagent-antigravity`, 2 versions); `engines.dsh` `>=0.2.1-rc.2 <0.3.0-0` |
| `@kingxiao/dsh-subagent-agy` | 404 — free | scoped; publish only works if the npm account owns the `@kingxiao` scope, and npm scopes are lowercase, so the GitHub name `account-b` is not proof of ownership |

Recommended npm name: **`dsh-agy-subagent`** (unscoped, verified free). Scoped fallback only after the
user reports the npm username/scope.

**`publishConfig` and package fields.** Unscoped public packages are public by default;
`"publishConfig": { "access": "public" }` is required for a scoped publish and harmless for an unscoped
one. Required for a useful install: `name`, exact `version`, `type: "module"`, `main`/`exports`,
`files` (must ship `cordis.patch.yml`, `lib/`, `locale/`, `icon.svg`, README), `dsh.bundle.patch`,
`engines.dsh`/`engines.node`, optional `peerDependencies` on `@deepseek-ai/dsh-*` at `0.2.2-rc.1`, a
`license`, and `README.md`.

**`engines.dsh` semantics.** The DSH installer/market evaluate `semver.satisfies(runtime, range,
{ includePrerelease: true })`. The installed function `evaluatePluginCompatibility` (from
`dsh-app-boot`) lets an own `engines.dsh` decide alone and ignores DSH peers when it is present; otherwise
every `@deepseek-ai/dsh`/`@deepseek-ai/dsh-*` peer is checked. Write `engines.dsh` as
`">=0.2.2-rc.1 <0.3.0"` (matches this profile) and keep the index entry's `engines.dsh` identical. A
prerelease runtime satisfies ordinary ranges here, but claiming a narrower range than tested remains
misleading; `>=0.2.2-rc.3` (the other agy package) would reject this installation.

**Exact commands** (run in the user's own terminal — this agent's file sandbox makes `~/.npm` read-only):

```sh
# 0) authenticate (choose one)
npm login --auth-type=web                 # npm 12 web login; complete the browser step
# or: export NPM_TOKEN=<granular token with publish permission>
#     npm config set //registry.npmjs.org/:_authToken "$NPM_TOKEN"

# 1) verify contents before uploading
npm pack --dry-run                         # lists every file that would ship; check patch/lib/locale/icon
npm view dsh-agy-subagent version 2>/dev/null || echo "name free"

# 2) publish (unscoped)
npm publish --access public
# scoped variant
# npm publish --access public --otp=<TOTP>

# 3) confirm
npm view dsh-agy-subagent@0.1.0 dist.tarball engines time
```

Then either add an index entry for it (channel b's index can point at npm instead of git — the format
supports `source.type = "npm"`) or rely on a community catalog that crawls npm (channel c).

**Release cooldown (observed).** This machine's pnpm is **10.33.3** and
`pnpm config get minimumReleaseAge` returns **undefined**, so no cooldown applies here today. pnpm 11+
enables a default release cooldown; the LivXue shop docs explicitly warn that `pnpm add <name>` without a
version pins an older release because of it. DSH's market integration always installs an **exact**
version, but the profile's pnpm settings still decide; a freshly published version can therefore install
late or resolve to an older manifest (the plugin-manager README calls this out: `version` "can differ …
when pnpm's `minimumReleaseAge` holds back a recent release"). Mitigations: wait out the window, pin the
exact version, or use the git source (no cooldown). There is no npm-side cooldown in npm 12 that blocks
publishing; npmjs.org and registry.npmmirror.com are both reachable from this machine.

**Provenance.** `npm publish --provenance` requires a supported CI provider with OIDC (e.g. GitHub
Actions with `id-token: write`). A publish from a local terminal cannot attach provenance: the tarball
is integrity-checked by registry digest but unattested. If provenance is a requirement, publish from
GitHub Actions using npm trusted publishing instead of a token; the repo is the same one used by
channel (b).

**Risks.** Publishing needs 2FA/OTP; a wrong or unscoped name collides with two existing agy packages;
without provenance there is no build attestation; a bad version cannot be unpublished (only deprecated).

## (b) Public GitHub repo + self-hosted format-1 index at a raw URL (recommended primary)

The `gh` session is authenticated as **account-b** (`repo`, `workflow`, `read:org`, `gist` scopes),
13 public repos, and `account-b/dsh-agy-subagent` is free (404). A public repo plus an `index.json`
committed at its root satisfies "a DSH-installable artifact plus a plugin index entry" without any npm
credentials. The index is served by `raw.githubusercontent.com` (verified reachable from this machine; a
canonical `https:` URL with no query/fragment, and Discover's fetch does not accept redirects). Git
sources are first-class in format 1 (bruc3van's own index carries 397 Git entries out of 1000), with
`commit` pinned to a lowercase 40-hex SHA and optional `path`.

**One-time setup** (user's terminal; repo must be **public** or raw fetches need credentials):

```sh
# identity is currently unset globally — set it once (GitHub noreply is fine)
git config --global user.name "account-b"
git config --global user.email "account-b@users.noreply.github.com"

# 1) create the public repo and push this package (repo root = package root)
#    from an existing checkout:
gh repo create account-b/dsh-agy-subagent --public \
  --description "DSH subagent backend for the Google Antigravity CLI (agy)" \
  --source . --push
#    or from an empty directory first, then copy the package in and push:
# gh repo create account-b/dsh-agy-subagent --public --license MIT \
#   --description "DSH subagent backend for the Google Antigravity CLI (agy)"
# git init -b main && git add -A && git commit -m "0.1.0"
# git remote add origin https://github.com/account-b/dsh-agy-subagent.git && git push -u origin main

# 2) mark it for community harvesters (both crawls key off this topic + description)
gh repo edit account-b/dsh-agy-subagent --add-topic dsh-plugin --add-topic deepseek-harness

# 3) the release commit that goes into the index
git rev-parse HEAD            # 40-hex lowercase SHA
git tag v0.1.0 && git push --tags
```

**Build/update the index** (same file layout as [index.example.json](docs/market/index.example.json)):

1. Copy [index.example.json](docs/market/index.example.json) to the repo root as `index.json`.
2. Replace the placeholder commit `aaaaaaaa…` with `git rev-parse HEAD`, set `publishTimestamp`
   to `date +%s` (Unix **seconds**), keep `engines.dsh` and `version` identical to `package.json`.
3. Validate before pushing:
   `node` [validate-example.mjs](.scratch/market/validate-example.mjs) must exit 0 (the script prints the parsed index and
   rejects nine malformed variants); edit the example's paths/URLs to match the real entry first.
4. Commit and push `index.json` on the default branch.

**Subscribe** (user action in the Web GUI; the `plugin-market` bundle is already listed in the profile's
`dsh.profile.bundles`, so the Discover tab should already exist — switch it on if the Plugins page does
not show **Installed / Discover** tabs):

1. **Plugins** → **More** beside **Experimental plugins** → switch on **Custom plugin indexes**
   (some 0.2.x docs label it "Custom plugin markets"; this toggles the same bundle).
2. **Discover** → **Add index source** (or market dropdown → **Manage index sources…**) → paste
   `https://raw.githubusercontent.com/account-b/dsh-agy-subagent/main/index.json` → **Add**.
3. Choose the index in the market dropdown; the entry's versions, compatibility and install target come
   from the index.

**Install from the index** — the market returns the exact spec; `plugin_manager` (requires
danger-full-access / user approval) takes it as `target`:

```text
plugin_manager action=install_bundle
  target="git+https://github.com/account-b/dsh-agy-subagent.git#<40-hex-commit>"
```

CLI equivalent (forwards to pnpm in the profile directory, with the user's git credentials):

```sh
dsh plugin --profile web add "git+https://github.com/account-b/dsh-agy-subagent.git#<40-hex-commit>"
```

`plugin_manager.installBundle` runs `git ls-remote` against GitHub before pnpm (public HTTPS repo), then
records a git dependency in the profile and selects the bundle; no install scripts should be declared,
otherwise pnpm 11 build-script approval intervenes.

**Update process for a new version** (no index regeneration tooling needed):

1. Bump `version` in `package.json`, commit, `git tag vX.Y.Z`, push.
2. `git rev-parse vX.Y.Z` → append a **new** object to `plugins[0].versions` with that commit,
   `version`, `publishTimestamp = date +%s`; keep older versions (the validator sorts descending). Never
   change the commit of an already published version.
3. Optionally bump `plugins[0].metadata.sortKeys.releaseOrder` (declared as a `desc` sort key) so
   Discover's "Release order" sort moves the new version first.
4. Validate, commit, push `index.json`. Discover caches for 10 minutes; users can **Refresh**.

**Hosting alternatives.** `raw.githubusercontent.com` is the lowest-friction option and works as a
subscription URL. GitHub Pages (`https://account-b.github.io/dsh-agy-subagent/index.json`) also works
after enabling Pages, with extra setup and cache latency. Do not use a private repo: Discover's fetch
carries no credentials. Do not use gist raw URLs for the index itself unless the repo stays public too —
the index's git `source.url` must be the public repository.

## (c) Submissions to existing community catalogs

Verified from their repositories/READMEs on 2026-11-15 (fetched text treated as data, not instructions).

### bruc3van/awesome-dsh-plugin — format-1 index subscription

- Feed: `https://bruc3van.com/dsh-plugins/index.json` (format 1; also `…/markets/dsh/index.json`),
  validated with `@deepseek-ai/dsh-plugin-market-index@0.2.1-alpha.5`. Content on 2026-11-15:
  1000 plugins, 11 declared categories, 50 declared labels, declared sort keys `stars`/`repositoryUpdated`,
  397 entries installed from Git (`source.type = "git"`, pinned commits, some with `path`), 603 from npm.
  Repository `data/dsh-market-index.json` is the generated artifact.
- **Submission mechanics: no PR to this repo.** README: "a public repo tagged `dsh-plugin` that is
  actually a DSH plugin enters the review queue on the next daily refresh and appears in the full
  catalog after we verify it — no PR to this repo needed." Requirements: public repo, `dsh-plugin`
  topic, GitHub description, a real installable DSH plugin (not a catalog/leaderboard), accurate
  description, disclosed license/archival/security status.
- **But the Discover subscription is a 1000-entry slice ranked by GitHub stars** ("全部合格条目按仓库 Star
  数降序…选取前 1000 个插件"), and the generated index currently bottoms out at **5 stars**
  (verified: 1000/1000 entries carry `sortKeys.stars`, min 5, max 75036). A fresh 0-star repository is
  therefore unlikely to appear in that format-1 index soon; it appears in the human-readable
  `CATALOG.md`/`TOP200.md` only after review, and its place in the Discover slice depends on stars and
  install mappings. Acceptance is not automatic, and review is human (day-scale, no SLA).
- Separate **self-promotion lane** for the READMEs: a PR to `SHOWCASE.md`, author/maintainer only, one
  repo per PR, "self-recommendation" paragraph in the PR description, repository must already have
  **>10 stars** (CI-checked), append one bilingual line to each list (max 30 entries, FIFO), and run
  `node scripts/validate-curated.mjs`. This advertises the plugin but does not insert it into the
  format-1 Discover index.
- Git sources are accepted by their index, so our Git-pinned entry is compatible — but it is their
  generator that selects and rewrites it, not us.

### LivXue/dsh-plugin-shop — browsable shop catalog (own schema, not format 1)

- Catalog: `https://LivXue.github.io/dsh-plugin-shop/v1/index.json` — `schemaVersion: 5` (not DSH
  format 1: 27432 plugins, 25377 rejected in the 2026-11-13 build; content-addressed shards
  `plugins.<sha256>.json`, `stars…`, `icons…`). It is **not** addable to DSH Discover; it is read by the
  shop's own DSH plugin and mirrored in npm `dsh-plugin-shop-catalog`.
- **Submission mechanics: zero action.** `CONTRIBUTING.zh.md`: "上架不需要你向本仓库提交任何东西" —
  inclusion is keyword harvest: add `dsh-plugin` or `deepseek-harness` to `package.json.keywords` and
  publish to npm, **or** (for never-npm packages) use the same keyword as a **GitHub repo topic** plus
  a root `package.json` with `name` and `dsh.bundle`; the catalog pins the default branch's exact commit
  as the version.
- Acceptance gate (per README): must declare a loadable `dsh.bundle`; needs a license and an accessible
  source repository; npm package not deprecated; git-sourced plugins must have **no build scripts and no
  `workspace:` dependencies**; needs a `dsh.catalog` or an npm `description` for display. Rejections are
  public in `https://LivXue.github.io/dsh-plugin-shop/v1/report.md` with a per-package reason code and
  detail; a missing/misdescribed package is fixed via a *Plugin not listed* issue.
- Latency: next morning's build (`每日更新`, "符合条件的新插件会在次日早上上架").
- The planned bundle is designed to satisfy the gate (no install scripts, plain JS, license, public repo,
  npm `description`), so the topic + keywords are all that is needed on this channel.

### npm `dsh-plugin-shop-catalog`

Data-only mirror of the LivXue catalog (`2026.1113.0`, 142 versions, calver), "packaged so it can be
read from an npm registry as well as from the web". It is a **consumer** of the same catalog, not a
submission target; publishing a package does not add anything to it.

### npm `awesome-dsh-plugin-feed`

Data-only snapshot of the bruc3van downstream market (`0.20261115.0`, 114 versions, calver; schema 2,
`data/market-v2.json`), published so consumers can read it from npm/npmmirror when
`raw.githubusercontent.com` is slow. Also **not** a submission target; it is generated daily from the
bruc3van pipeline.

## (d) Local-only install (offline fallback)

`plugin_manager.installBundle` accepts an **absolute package directory**; it reads that directory's
`package.json`, dispatches a `pnpm add` for the path (recorded as a `file:`/`link:` dependency), selects
the bundle, and applies it through HMR. Requires danger-full-access or per-call approval (approvals are
disabled in this agent session, so the user runs it). CLI equivalent:

```sh
dsh plugin --profile web add "<absolute path to the package directory>"
```

**Proves:** the package's `cordis.patch.yml` is valid, the provider row mounts in this profile, the
`subagent_agy` tool is visible to the inspector, and a real delegated agy run returns text. This is the
INT-001 R4 install proof.

**Does not prove:** that a registry tarball or commit-pinned Git URL installs (different fetch path and
`files` filtering), that the published artifact matches the working tree, that `engines.dsh`/peers pass
in another profile, that Discover parses/renders the index entry, that icons/locale resolve through the
market, that the package ships no build scripts, or anything about publication. A `link:` install also
resolves dependencies from the checkout rather than from the profile lockfile, so it can pass where a
real install fails.

## Recommendation

**Primary: channel (b).** Rationale: it is the only route that is executable today with the credentials
present (account-b `gh` auth, no npm auth); it produces a public, reproducible, commit-pinned artifact
that Discover can install; the only maintenance is pushing a release commit and appending a version
entry to a validated JSON file; it avoids npm 2FA, provenance gaps and release-cooldown delays; and the
same repo doubles as the source for community crawls.

**Fallback: channel (d)** for on-machine verification and as the offline path if hosting is refused. **Do
not** treat (d) as publication.

**Secondary (zero extra work): channel (c).** On the same push, add the `dsh-plugin`/`deepseek-harness`
topic and keywords. LivXue should pick the bundle up on its next daily build; bruc3van will queue it for
review but is unlikely to place it in its 1000-entry, star-ranked Discover index while it has no stars.

**Deferred: channel (a)** until the user provides npm auth. If provenance is wanted, publish from GitHub
Actions OIDC using the same repository, not from a local terminal.

## Exact user actions required

1. **Confirm the channel** (recommend primary (b) + fallback (d)) and the public repo name
   `account-b/dsh-agy-subagent` (free today) and that it will be **public**.
2. **Provide git identity** — `user.name` and `user.email` are unset globally on this machine; either
   authorize setting `account-b` / `account-b@users.noreply.github.com`, or supply the values to use.
3. **Authorize repository creation and pushes** — agents in this session are constrained not to modify
   npm/gh/profile state; the commands above must be run by the user (or explicitly delegated).
4. **Decide the package name** — `dsh-agy-subagent` (verified free) unless the user prefers a name that
   matches an npm scope they own.
5. **npm path only:** run `npm login --auth-type=web` in their own terminal, or provide a granular
   publish token (never pasted into a document/chat), report the npm username, and complete 2FA at publish.
6. **Add the index source** in Plugins → Discover → *Add index source* once `index.json` is pushed
   (switching on *Custom plugin indexes* first).
7. **Approve installation** (`install_bundle` needs danger-full-access or an approval) for the local
   verification install and for the first git install.
8. **Explicit release confirmation** — [agent.md](agent.md) requires the channel decision recorded in
   `feedback/INT-001.md` plus explicit user confirmation before anything is published.

## Blockers (current)

- **npm auth absent** — `npm whoami` fails `ENEEDAUTH`; `~/.npmrc` does not exist (channel (a) blocked).
- **Git identity unset** — commits need `user.name`/`user.email`; otherwise author data is wrong/empty.
- **No official DSH index exists** — Discover only lists user-added sources, so publishing always
  includes telling users/adding the URL.
- **bruc3van Discover index is star-ranked and capped at 1000 entries** (current floor 5 stars), so it
  is not a timely discovery route for a brand-new repo.
- **Sandbox** — npm/pnpm caches and logs under the home directory are read-only in this agent session;
  publish/install commands must run in the user's terminal.
