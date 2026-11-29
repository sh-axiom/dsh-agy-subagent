# Security policy

## Reporting a vulnerability

Open a private security advisory on this repository (Security → Advisories → Report a
vulnerability) rather than a public issue. Please include the affected version
(`package.json`), the plugin/tool involved, and a minimal reproduction. You can expect an
acknowledgement within a week; fixes target the current minor release.

## Supported versions

Only the newest release listed in `index.json` is supported. Older pins remain installable for
reproducibility but receive no fixes.

## What this plugin can do on your machine

Read this before delegating work to it:

- It spawns the locally installed `agy` CLI once per delegation, in the working directory the
  caller selects, and returns that child's final text.
- `skipPermissions` defaults to **true**, which passes `--dangerously-skip-permissions` to the
  child. The child's tools (file writes, shell commands) then run without prompting. Set
  `skipPermissions: false`, `mode: plan`, or `sandbox: true` for read-only or untrusted work.
- The delegated prompt travels on the process argument list (`agy -p <prompt>`), so it is visible
  to same-user process inspection while the run is alive; prompts are capped at 120 KiB.
- Diagnostics are bounded to 4096 bytes and contain only fixed facts (stage, CLI status, denied
  action names, exit facts, the CLI's one-line reason). Prompts, file contents, environment
  values and credentials are never echoed into them.

## Repository hygiene

`node scripts/scan-secrets.mjs` scans every tracked file for credential patterns, personal
identities and absolute local paths, and fails when a **new** finding appears. Reviewed
pre-existing findings live in `.security-baseline.json` (values are hashed, never stored). CI
runs the same scan.

The public history was sanitized on 2026-11-29: identity strings and absolute local paths were
removed from content and from commit author/committer metadata, and the secret scan now reports
zero findings with an empty baseline. The repository was then deleted and recreated from the sanitized
history, so the orphaned objects are no longer served at all (probed by SHA: 404). Copies taken
while it was public (clones, crawlers, event archives) cannot be recalled. Details:
`docs/security/public-repo-audit.md`.
