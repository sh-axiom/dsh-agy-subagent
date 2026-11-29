# Public-repository security audit (2026-11-29)

Scope: everything this repository publishes — tracked files on `main`, the published npm tarball
contents, and reachable git history of the public repo `sh-axiom/dsh-agy-subagent`.

Method:
1. Local deterministic scan (`scripts/scan-secrets.mjs`, now part of CI) over all 155 tracked
   files: credential patterns, personal identities, absolute local paths, session/account ids.
2. A history sweep (`git grep` across all 38 reachable commits) for the same high-risk patterns.
3. An independent review by **GLM-5.4** (`glm-5-4-261123`) on Volcengine ARK Agent Plan
   (profile `volc-main`), given the file list, the scan result and representative excerpts,
   asked to classify findings and rate exploitability.

## Findings

| Class | Present? | Detail | Severity |
|---|---|---|---|
| Credentials, keys, tokens | **No** | 0 hits for npm/GitHub tokens, Google OAuth tokens, AWS keys, generic API keys, private keys; no `.env`, no `.scratch/` contents, no session or cloud account ids | negligible |
| Personal / organisational identity | **Yes** | a personal/corporate e-mail address in `feedback/`, `intent/`, `plans/`, `spec/`, `task*.json` and in the **git author metadata** of every commit; a second GitHub handle (`account-b…@users.noreply.github.com`) quoted in `docs/market/*.md`; the local user name embedded in absolute home paths | **medium** — permanent de-anonymisation link between the publishing identity and a real person/organisation; phishing material |
| Internal infrastructure detail | **Yes** | 74 occurrences of an absolute global-install path (the DSH `@deepseek-ai` package directory under the system npm root) and 7 absolute home paths in development records; DSH version, runner names, timestamps | **low** — fingerprinting and phishing credibility; no exploit value |
| Business / customer data | **No** | only the plugin's own development records (intent/spec/plan/delivery/feedback/review/evidence) | negligible |

GLM-5.4's independent verdict (verbatim conclusion): the repository is *not* an immediate
security incident — "no credential leakage; the core risk is the permanent association between
the real e-mail/identity and the pseudonymous account, which also exists in git commit metadata
and can only be removed by rewriting history; path information is a low-severity information-
hygiene issue." It recommended rewriting history within hours if the repository is newly public.

## Sanitization executed (2026-11-29, destructive)

The maintainer approved option **B**, and it was executed after taking a full offline backup
(`git bundle --all`, verified restorable, plus a tree archive; the retired delivery records are
kept beside it):

- `git filter-repo` with literal replacements removed the personal/corporate e-mail, the alternative
  GitHub handle, the local user name, the profile name and the absolute home/install paths from
  **every commit's content**;
- a commit callback normalised **author and committer name/e-mail** to the neutral repository
  identity, so metadata no longer carries the personal address;
- `index.json` was re-pinned through `.git/filter-repo/commit-map`, so 0.1.0-0.1.3 still resolve
  to the rewritten commits;
- the old `release-0.1.3` remote branch was deleted so pre-rewrite objects are no longer reachable;
- the recorded delivery chain could not survive the rewrite (its `sealed_git_revision` values
  name commits that no longer exist), so it was archived outside the repository and a fresh chain
  starts here.

Result: `node scripts/scan-secrets.mjs` reports **0 findings with an empty baseline**, and
`git log --format='%an <%ae>' | sort -u` shows one neutral identity.

## Remediation performed before the rewrite (non-destructive)

- Removed hard-coded absolute paths from the shipped scripts (`prepare-test-runtime.mjs`,
  `provider-e2e.mjs`, `verify-publish.mjs`); they now discover the DSH runtime via
  `DSH_RUNTIME_ROOT`, `npm root -g`, or the resolved `dsh` launcher.
- Added `scripts/scan-secrets.mjs` + `.security-baseline.json` (93 reviewed pre-existing
  findings, values hashed and shape-masked) so **no new** secret/PII can be committed; CI runs it.
- Added `SECURITY.md` with the delegation posture and this residual-exposure note.

## Repository recreated (2026-11-29, after the rewrite)

The maintainer then deleted the repository and a fresh public repository with the same name was
created from the sanitized history. Verification of the result:

- the four pre-rewrite objects probed by SHA now return **404** on `raw.githubusercontent.com`,
  and the commits API answers `No commit found for SHA` — the orphaned objects are gone with the
  deleted repository, not merely unreachable;
- all four advertised pins (0.1.0-0.1.3) resolve to **200** in the new repository, and the served
  `index.json` lists them with this repository as author/homepage;
- because the commit graph was pushed unchanged, the recorded delivery seals and the index pins
  stayed valid — no re-pinning was needed.

## Residual exposure

None in the repository itself: content and commit metadata are clean and the scan baseline is
empty. Caveats outside our control:

- clones/forks and GitHub caches created before the force-push may still hold the old objects
  until GitHub garbage-collects them; asking GitHub Support to purge cached views is the only
  remaining lever, and it was not done here.
- already-published npm artefacts (none: the registry publish never completed) or third-party mirrors would
  keep their own copies.

The history rewrite is irreversible. The pre-rewrite state exists only in the maintainer's
offline backup.
