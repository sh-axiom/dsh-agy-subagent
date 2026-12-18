# INT-109: Use the shared DSH JSON-RPC transport and add opt-in conversation cleanup (0.5.0)

Owner: dsh-agent (lead)

Source: user_request

尽量共用 DSH 基础设施/和官方代码一致：ACP 改用共享 JsonRpcLineTransport，补上可选会话清理，并做真机复验后发布 0.5.0

## Acceptance requirements

- R142: ACP framing uses the shared @deepseek-ai/dsh-sdk-protocol JsonRpcLineTransport (same as the official Codex provider) behind a bounded line splitter that keeps the 8 MiB per-frame cap; the package declares it as an optional peer and tests cover normal and oversized frames
- R143: opt-in cleanupConversation (default false) deletes only this run's agy conversation after the run or a startup failure using agy conversations clean --yes <sessionId>; README, types and tests are updated, and live cleanup is measured

Specification, plan, delivery and feedback are linked from the project registry.
