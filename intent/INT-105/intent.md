# INT-105: Ship lib/acp.js in the tarball and re-pin 0.2.0

Owner: dsh-agent (lead)

Source: user_request

0.2.0 的 files 列表是显式枚举，漏掉了新模块 lib/acp.js，打出来的包导入即失败；修复打包清单与发布检查，并把 0.2.0 的 pin 指到修复后的提交

## Acceptance requirements

- R121: The tarball contains every lib module on disk, verify-publish fails when any is missing, and an install of the packed release loads the entry point
- R122: index.json pins 0.2.0 to the packaging-fixed commit and verify-publish passes for it

Specification, plan, delivery and feedback are linked from the project registry.
