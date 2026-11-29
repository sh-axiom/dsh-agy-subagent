# INT-008: Unit-test the real plugin module through a prepared runtime copy

Owner: dsh-agent (lead)

Source: INT-007

补上 lib/index.js 的单元测试（此前只能靠 e2e 间接验证）：用一个可导入的副本加载真实插件模块，覆盖 apply 注册、Config 默认值/校验、前置 abort

## Acceptance requirements

- R25: test/index.test.js loads the real lib/index.js through scripts/prepare-test-runtime.mjs and asserts the provider posture, Config defaults, Config rejection of invalid input, and the pre-abort guard, skipping cleanly when the copy is absent
- R26: A fresh checkout still runs node --test test/ without network or agy, and the README documents the preparation step in both languages

Specification, plan, delivery and feedback are linked from the project registry.
