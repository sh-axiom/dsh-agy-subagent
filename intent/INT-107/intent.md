# INT-107: Widen DSH compatibility to the 0.3 runtime line and release 0.3.0

Owner: dsh-agent (lead)

Source: user_request

桌面应用升级到 DSH 0.3.0-rc.2 后插件因 engines.dsh ^0.2.2-rc.1 被判定 incompatible-version；经核对 0.3.0-rc.2 的 subagent 接口与升级指南无破坏性变化，需要放宽兼容声明、发 0.3.0 并在 desktop/web 两个 profile 验证可再次注册

## Acceptance requirements

- R129: engines.dsh and all runtime peer ranges accept both the 0.2.x line and 0.3.x (>=0.3.0-rc.2 <0.4.0), and the manifest test asserts the widened range
- R130: Version 0.3.0 is pinned in index.json to a full 40-hex reachable commit, verify-publish passes, and both desktop (DSH 0.3.0-rc.2) and web (DSH 0.3.0-rc.4) profiles install it without an incompatibility error and register subagent_agy

Specification, plan, delivery and feedback are linked from the project registry.
