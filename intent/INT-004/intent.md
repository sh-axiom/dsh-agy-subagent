# INT-004: Cross-model review rework and 0.1.2 release

Owner: dsh-agent (lead)

Source: INT-003

用 Codex 与 Claude Code 做跨模型审核，修复已确认的发现并发布 0.1.2；同时处理 agy 额度耗尽后的真实 e2e 缺口

## Acceptance requirements

- R15: Confirmed cross-model findings are fixed: the prompt cap sits below the measured execve limit with a boundary test, duplicate diagnostic fields and the no-op wrapper are removed, and apply() resolves configuration through the exported Config schema
- R16: The probe and the end-to-end script exercise the same argv and environment paths as production, and the README states the exact buffer caps and argv visibility
- R17: The diagnostic surfaces the CLI one-line reason (quota/model errors) in bounded safe form, and this failure shape is covered by a test
- R18: Package 0.1.2 passes the unit suite and, once the account quota resets, a real provider end-to-end run; the published index pins 0.1.2

Specification, plan, delivery and feedback are linked from the project registry.
