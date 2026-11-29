# INT-010: Release verification tooling and a consolidated agy usage summary

Owner: dsh-agent (lead)

Source: INT-009

把发布检查做成一条命令（清单/索引/pin 可达性/tarball 内容），并把 agy 的能力表现汇总成一份可核对的报告（模型、时延、token、成功率）

## Acceptance requirements

- R29: scripts/verify-publish.mjs checks manifest shape, optional-peer documentation, index pin, format-1 validity, pinned-commit reachability and tarball contents, and exits non-zero on any failure; --offline skips the network probe
- R30: docs/recon/agy-usage-summary.md reports run counts, per-model tokens, durations and an honest success rate derived from capability-log.jsonl, and both READMEs document the release check

Specification, plan, delivery and feedback are linked from the project registry.
