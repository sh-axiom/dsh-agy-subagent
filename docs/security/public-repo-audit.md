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

## Remediation performed now (non-destructive)

- Removed hard-coded absolute paths from the shipped scripts (`prepare-test-runtime.mjs`,
  `provider-e2e.mjs`, `verify-publish.mjs`); they now discover the DSH runtime via
  `DSH_RUNTIME_ROOT`, `npm root -g`, or the resolved `dsh` launcher.
- Added `scripts/scan-secrets.mjs` + `.security-baseline.json` (93 reviewed pre-existing
  findings, values hashed and shape-masked) so **no new** secret/PII can be committed; CI runs it.
- Added `SECURITY.md` with the delegation posture and this residual-exposure note.

## Remaining exposure and the decision it needs

The following cannot be fixed by editing files, because the content is part of sealed delivery
records and of git history:

1. A personal/corporate e-mail address and classic absolute paths inside `evidence/*.json`,
   `intent/`, `plans/`, `spec/`, `feedback/` and `task*.json`.
2. The same e-mail in **every commit's author/committer metadata** (that is the identity the
   repository was pushed with).

Options, in increasing aggressiveness:

| Option | Effect | Cost / risk |
|---|---|---|
| A. Accept and disclose (current state) | Exposure stays; documented in `SECURITY.md` and this audit | Highest residual privacy risk; zero technical risk |
| B. Sanitised history rewrite (`git filter-repo` on paths + author metadata, then force-push, then ask GitHub Support to purge cached views) | Removes both file and metadata exposure for new clones | Destructive: rewrites all commit ids, invalidates the recorded `sealed_git_revision` values of the delivery chain (`project check` would fail), forks/clones that already exist keep the old objects |
| C. Start a fresh public repository from a sanitised snapshot | Clean history | Loses the published release history and the pinned index commits; existing installs keep working via pinned SHAs only if the old repo stays |

Recommendation: **B** if the maintainer wants the identity removed for good, executed together
with re-establishing a fresh delivery chain in the new history (the old records can be archived
outside the repository). Otherwise **A** with this disclosure, plus never reusing that e-mail
address for public commits.

This audit deliberately does **not** rewrite history or change the identity on its own.
