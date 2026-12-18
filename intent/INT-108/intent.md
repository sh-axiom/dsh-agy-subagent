# INT-108: Align the agy provider with the official subagent conventions (P0-P3)

Owner: dsh-agent (lead)

Source: user_request

按与官方 codex/claude-code 插件的对比结论依次解决 P0-P3：默认权限与模型策略、启动发布语义与固定诊断分类、元数据/本地化/会话持久化披露、以及 thoughtLevel/agent/mcpServers/default 模式等能力

## Acceptance requirements

- R134: P0: model is optional with no default (omitted inherits agy settings), skipPermissions defaults to false and ACP permission requests are denied unless explicitly enabled, and both READMEs no longer describe print-only defaults
- R135: P1: the ACP run is published only after the handshake/model/mode/thought-level steps succeed and a startup failure rejects start; diagnostics of both transports carry a fixed category plus stage while product-authored text goes only to the host log
- R136: P2: package metadata gains repository, locale covers 8 languages, and ACP conversation persistence is measured and documented
- R137: P3: agent, thoughtLevel, mcpServers and mode=default are exposed, mapped to CLI flags/ACP calls, and covered by tests

Specification, plan, delivery and feedback are linked from the project registry.
