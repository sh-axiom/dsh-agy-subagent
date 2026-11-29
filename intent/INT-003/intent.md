# INT-003: Address the independent review findings on dsh-agy-subagent

Owner: dsh-agent (lead)

Source: INT-002

把独立 agy 评审中已确认的缺陷修好并重新验证（printTimeoutMs 单位、终态结算与排空、行缓冲上限、usage 键过滤、启动错误信息、前置 abort 检查），发布 0.1.1

## Acceptance requirements

- R10: The print-timeout value is emitted with the configured millisecond unit and a test pins the exact argv
- R11: Terminal settlement no longer waits for process exit, trailing stdout is parsed before collection, and an oversized stdout line is dropped and counted without unbounded buffering
- R12: Untrusted child usage objects retain only finite numeric token counters and diagnostics expose finished_reason without leaking payload fields
- R13: Provider startup rejects an already-aborted request and reports fixed safe messages for cwd and executable failures
- R14: Package 0.1.1 passes the unit suite and a real provider end-to-end run, and the published index pins the new release commit

Specification, plan, delivery and feedback are linked from the project registry.
