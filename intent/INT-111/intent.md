# INT-111: Make the CI test invocation work on Node 24

Owner: dsh-agent (lead)

Source: user_request

CI 从 INT-107 起一直失败：node --test test/ 在 CI 的 Node 24 上被当成模块路径（MODULE_NOT_FOUND）。改用显式测试文件 glob，补齐 lib/acp.js 与 scripts/fake-agy-acp.mjs 的语法检查，并同步 README 的验证命令。

## Acceptance requirements

- R147: the ci workflow runs node --test test/*.test.js and node --check covers lib/acp.js and scripts/fake-agy-acp.mjs; the workflow run for the fix commit is green
- R148: README.md and README.zh.md verification commands use node --test test/*.test.js

Specification, plan, delivery and feedback are linked from the project registry.
