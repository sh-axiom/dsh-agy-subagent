# INT-007: Record the live quota surface and the deferred end-to-end run

Owner: dsh-agent (lead)

Source: INT-006

额度恢复窗口内尝试真实 e2e；实际遇到 429 配额耗尽，插件按设计把 CLI 原因串透出给父代理；把这次实测记录留痕，e2e 继续 deferred

## Acceptance requirements

- R23: An actual quota-exhausted run through the provider surfaces stopReason error with the CLI's reset hint in the bounded diagnostic, and that observation is recorded
- R24: The served format-1 index resolves to a commit that exists (the pin matches a reachable commit) and the deferred live run is recorded with the reset window

Specification, plan, delivery and feedback are linked from the project registry.
