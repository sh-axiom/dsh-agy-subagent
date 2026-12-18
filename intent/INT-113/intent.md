# INT-113: Migrate to TypeScript sources with a build step and full CI test coverage (0.6.0)

Owner: dsh-agent (lead)

Source: user_request

继续：把插件迁移为与官方插件一致的 TypeScript 源码 + 构建产物/source map，生成类型入口，补齐 CI 运行 DSH 依赖测试与构建校验，并发布 0.6.0

## Acceptance requirements

- R155: src/*.ts compiles via npm run build to lib/*.js with source maps and lib/types/*.d.ts; public Config/name/inject/apply and AgyMode/AgyThoughtLevel/AgyTransport types are preserved; package files/exports ship src, maps and types; committed lib matches a fresh build
- R156: CI installs devDependencies, builds, verifies lib is current, prepares the DSH runtime from devDependencies and runs all tests including ACP/cleanup (no skips); the final main workflow run is green
- R157: package version 0.6.0 is pinned in index.json, web/desktop profiles install it and register subagent_agy; READMEs and design notes document the build and test workflow

Specification, plan, delivery and feedback are linked from the project registry.
