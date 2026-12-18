# INT-106: Resolve the 0.2.0 rollout tail

Owner: dsh-agent (lead)

Source: user_request

解决 0.2.0 发布尾巴：CDN 缓存停在旧 pin、两个 profile 的声明 spec 落后、运行中桌面应用未验证 ACP 插件

## Acceptance requirements

- R125: The served main index resolves 0.2.0 to the packaging-fixed commit dcd401c and passes the DSH market validator
- R126: Both web and desktop profiles declare the dcd401c pin and have 0.2.0 installed with lib/acp.js
- R127: The running desktop app lists subagent_agy and an agent-level call reaches the ACP path, reporting an account limit as an error with transport acp

Specification, plan, delivery and feedback are linked from the project registry.
