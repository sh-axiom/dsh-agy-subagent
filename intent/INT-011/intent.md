# INT-011: Deterministic wiring tests without account quota

Owner: dsh-agent (lead)

Source: INT-010

agy 配额被限流时无法反复做真实 e2e；用确定性 stub 替代 CLI，把 spawn→解析→结算→产物校验与配额拒绝形状都纳入自动化测试

## Acceptance requirements

- R31: scripts/fake-agy.mjs reproduces the headless stream-json contract (init/step_update/result, artifact write, exit codes) and can simulate both success and a quota rejection
- R32: test/wiring.test.js drives the real provider path through the stub, asserting completed+artifact for success and error+provider reason for the simulated quota case, skipping when the prepared runtime copy is absent

Specification, plan, delivery and feedback are linked from the project registry.
