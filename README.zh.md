# dsh-agy-subagent

[English](README.md) | 中文

面向 DeepSeek Harness（DSH）的一次性 Google Antigravity CLI（`agy`）subagent 提供方插件包。本包在 `ctx.subagents` 上注册外部 `agy` 提供方，并通过 `@deepseek-ai/dsh-tool-subagent` 向模型暴露 `subagent_agy` 委派工具。

## 仓库历史

2026-11-29 对公开历史做了一次重写：从文件内容和提交元数据中移除了个人身份与本地绝对路径；
索引里的每个版本都已重新固定到重写后的提交，安装不受影响。详见 `docs/security/public-repo-audit.md`。

## 前置条件

- **Node.js**：`>=24.9.0`
- **DeepSeek Harness**：`^0.2.2-rc.1 || ^0.3.0-rc.2`（通过 `engines.dsh` 声明，由它决定兼容性；0.2.x 与 0.3.x 两条运行时线都提供本插件使用的 subagent 接口）
- **Google Antigravity CLI（`agy`）**：已安装并在 `PATH` 中可用（或通过 `command` 指定路径），且已完成原生登录认证。
- **模型 ID**：可使用以下命令查看当前账号可用的模型 ID：

```bash
agy models
```

## 安装

本包**尚未发布到 npm**，请从本公开仓库或下方索引安装：

```bash
# 固定到当前发布提交，安装结果可复现
dsh plugin --profile <name> add github:sh-axiom/dsh-agy-subagent#<index.json 中 0.1.4 对应的提交>
```

由 Electron 应用托管的 profile（例如桌面版）必须由应用自身管理：请在它的“插件”页面安装，
或使用应用内置的插件管理器，不要用上面的命令行。

npm 发布完成后，`dsh plugin --profile <name> add dsh-agy-subagent` 会有同样的效果。

插件包内置 `cordis.patch.yml`，会自动插入两条 Host 配置项：

```yaml
- insert:
    - id: subagent-agy
      name: 'dsh-agy-subagent'
    - id: tool-subagent-agy
      name: '@deepseek-ai/dsh-tool-subagent'
      config:
        provider: agy
        toolName: subagent_agy
        maxDepth: provider-managed
```

### 从已发布的插件索引安装

本包通过自托管的 format-1 索引发布，DSH 用户不必知道具体提交哈希即可安装：

1. 打开 **自定义插件索引**（插件页 → 实验性插件 → 更多）。
2. 插件 → **发现** → **添加索引源**：
   `https://raw.githubusercontent.com/sh-axiom/dsh-agy-subagent/main/index.json`
3. 选择 `dsh-agy-subagent` 并安装所需版本（0.1.0 至 0.6.0）。

索引中的版本都固定到发布提交，安装结果可复现：

```bash
# 与索引等价、指向最新版本的显式安装命令
dsh plugin --profile <name> add git+https://github.com/sh-axiom/dsh-agy-subagent.git#<发布提交>
```

本插件只导入 DSH 运行时已提供的包，它们声明为**可选** peer，安装时不会再去装一份运行时副本。
若包管理器仍尝试安装（0.1.2 及更早版本会），请升级到 0.1.3 或更新；那类失败会报
`chmod ... EPERM`（指向 profile 里只读的运行时副本）。

## 与 `agy` 的通信方式

| | `transport: 'acp'`（默认） | `transport: 'print'` |
|---|---|---|
| 子进程命令 | `agy acp --stdio` | `agy -p <prompt> --output-format stream-json` |
| 提示词传输 | JSON-RPC `session/prompt`（stdio） | 命令行参数 |
| 握手 | `initialize` → `session/new` → `session/set_model`（仅配置了 `model` 时）→ `session/set_mode` → 可选 `session/set_config_option`（`thought_level`）→ `session/prompt` | 无 |
| 流式事件 | `session/update` 通知（`agent_message_chunk`、`agent_thought_chunk`、`tool_call`…） | `init` / `step_update` / `result` 行 |
| 选模型 | 可选：配置了 `model` 时先按 `availableModels` 校验再 `session/set_model`；未配置则沿用 agy 自身选择 | 仅配置时传 `--model` |
| 授权 | 应答 `session/request_permission`：仅 `skipPermissions: true` 时允许，否则拒绝 | `skipPermissions: true` 时传 `--dangerously-skip-permissions` |
| 取消 | `session/cancel` 通知 | 终止进程 |

两个值得注意的后果：

- **ACP 会话就绪后才发布 run**：握手、模型、模式与思考强度都在 `start()` 返回前校验；失败会拒绝启动，而不是产出一次 error run。
- **模型不存在会立即失败**：ACP 会话会公布可用模型目录，过期的 `model` 会在启动阶段报错并列出可用 ID，而不是悄悄换成一个别的模型跑。
- **额度上限是以普通文本返回的**：`agy` 把 `quota reached` 当作正常 agent 消息并给 `stopReason: end_turn`；本插件识别这种形态，报成 `stopReason: error` 且 `category: limit`，不会伪装成一次成功的空委派。

ACP 的帧层使用 DSH 共享的 `@deepseek-ai/dsh-sdk-protocol` `JsonRpcLineTransport`（与官方 Codex provider 相同的行传输），外面套一个有界行拆分器，保留单帧 8 MiB 上限。

需要旧行为的话，固定 `transport: 'print'` 即可。

## 配置

可在 Profile 的 `cordis.patch.yml` 或插件配置界面中配置 `subagent-agy`。

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `providerName` | `string` | `'agy'` | 注册到 `ctx.subagents` 上的提供方名称，每个挂载实例必须非空且唯一。 |
| `command` | `string` | `'agy'` | 每次子进程运行调用的 CLI 可执行文件名称或路径。 |
| `model` | `string` | —（继承 agy） | 可选的模型 ID。配置后先按会话 `availableModels` 校验，再通过 `session/set_model`（ACP）或 `--model`（print）应用；不配置则沿用 agy 自身模型选择。 |
| `mode` | `'default' \| 'auto' \| 'accept-edits' \| 'plan'` | `'accept-edits'` | 执行模式。ACP：`session/set_mode`；print：`--mode`（`default` 不传该参数）。 |
| `agent` | `string` | — | 可选的 agy agent，通过 `--agent` 指定。 |
| `thoughtLevel` | `'low' \| 'medium' \| 'high' \| 'xhigh'` | — | 可选思考强度。ACP：`session/set_config_option`（`thought_level`）；print：`--effort`。 |
| `mcpServers` | `object[]` | `[]` | 仅 ACP：传给 `session/new` 的会话级 MCP 服务器定义。 |
| `cleanupConversation` | `boolean` | `false` | 仅 ACP：运行结束（或启动失败）后，用 `agy conversations clean --yes <sessionId>` 删除本次创建的 agy 会话。默认关闭，因为会删除 agy 历史。清理等待有上限（默认 `disposeGraceMs`）；失败只记 host 日志。 |
| `transport` | `'acp' \| 'print'` | `'acp'` | 通信协议：`acp` 启动 `agy acp --stdio` 并讲 Agent Client Protocol；`print` 走旧的 `agy -p … --output-format stream-json`。 |
| `skipPermissions` | `boolean` | `false` | 为 true 时传入 `--dangerously-skip-permissions` 并自动批准 ACP 权限请求。默认关闭：无交互审批的权限请求一律拒绝。 |
| `sandbox` | `boolean` | `false` | 是否传入 `--sandbox` 以启用终端沙箱限制。 |
| `addDirs` | `string[]` | `[]` | 附加工作区目录列表，将映射为重复的 `--add-dir` 参数。 |
| `env` | `Record<string, string>` | `{}` | 叠加在已清理凭证的父环境变量之上的显式子进程环境变量。 |
| `printTimeoutMs` | `number` | `0` | print 模式超时，单位为**毫秒**（大于 0 时传 `--print-timeout <值>ms`）；`0` 表示等待至轮次完成。 |
| `disposeGraceMs` | `number` | `3000` | 受管进程范围终止流程的宽限期（毫秒，需为正有限数且 `<= 2147483647`）。 |

> **环境变量说明：** `ctx.subprocess` 在启动子进程前会清理具有凭证特征的环境变量以及所有 `DSH_*` 变量。`env` 配置会在清理**之后**合并，因此需要传给 `agy` 子进程的密钥或自定义变量必须在 `env` 中显式声明。原生 `agy` 认证仍沿用宿主的 `HOME` 与系统凭据存储。

## 使用示例

### 从父智能体委派任务

挂载后，父模型会看到 `subagent_agy` 工具，并可委派独立、自包含的任务：

```text
请使用 subagent_agy 检查当前工作区源码结构，列出主要文件及其职责摘要。
```

父模型生成的工具调用参数示例：

```json
{
  "description": "检查源码结构",
  "prompt": "检查当前工作区中的源码文件，列出每个核心模块的文件路径及一句话职责说明。"
}
```

### 在 Profile 补丁中自定义配置

```yaml
- id: subagent-agy
  name: 'dsh-agy-subagent'
  config:
    model: gemini-4-carbon-high
    mode: plan
    skipPermissions: false
    sandbox: true
    addDirs:
      - ./shared-docs
    env:
      HTTPS_PROXY: http://127.0.0.1:8080
```

## 开发构建与验证

运行时源码是 `src/` 下的 TypeScript；`lib/` 由 `tsc`（`npm run build`）生成：编译后的 JS、source map
与 `lib/types/` 下的声明文件会提交并随包发布。运行时只需要预构建的 `lib/`；devDependencies 只用于构建
和运行依赖 DSH 的测试。

```bash
npm ci --ignore-scripts
npm run build        # src -> lib（以及 lib/types、source map）
npm run typecheck
node scripts/prepare-test-runtime.mjs   # 已安装 node_modules/@deepseek-ai 时优先使用它
node --test test/*.test.js
```

没有安装 devDependencies 时，`prepare-test-runtime.mjs` 会回退到宿主 DSH 安装；未准备测试运行时副本时，
依赖 DSH 的测试套件会自动跳过。CI 执行同样的构建，并用 `git diff --exit-code -- lib` 校验已提交的 `lib/`
与新构建一致，再从 devDependencies 准备运行时并跑全部测试（包括 ACP 与 cleanup 套件）。行为测试不需要
真实 `agy`；只有下面可选的真机探测会消耗配额。

```bash
node --check lib/events.js lib/run.js lib/acp.js lib/index.js scripts/fake-agy-acp.mjs scripts/probe-agy.mjs
```

确定性的接线测试不消耗配额：`scripts/fake-agy.mjs` 替代真实 CLI，`test/wiring.test.js` 跑通
「spawn → 解析 stream-json → 结算 → 校验产物」整条链路，并覆盖模拟的配额拒绝。

发布检查（清单形态、format-1 索引校验、pin 提交可达性、tarball 内容；`--offline` 跳过联网）：

```bash
node scripts/verify-publish.mjs
```

可选：显式运行真实 `agy` 集成探测脚本（会消耗账号配额）：

```bash
node scripts/probe-agy.mjs --model gemini-4-carbon-high
```

安装到 DSH Profile 后，可在插件/工具列表确认 `subagent_agy` 已注册，并发起一次简单委派验证端到端返回文本。

## 安全说明

- **默认不自动批准**：外部一次性 subagent 没有交互式人工审批通道。`skipPermissions: false`（默认）时，ACP 的 `session/request_permission` 一律选择拒绝，未知客户端请求会让本次运行失败。只有受信任的任务才显式设 `skipPermissions: true`——它会开启 `--dangerously-skip-permissions`（print）并自动批准 ACP 权限请求。
- **固定事实诊断**：返回给父会话的失败诊断限制在 4096 UTF-8 字节，仅包含固定事实（`stage`、`category`、`reason`、status/stop/finished、mode/model、退出码/信号、计数器）。产品自撰文本（CLI 错误行、回答、工具标题）只写 host 日志，不进父会话可见诊断；提示词文本、文件内容与环境变量值绝不回显。
- **凭证隔离**：子进程从已清理敏感变量的环境启动，仅注入显式配置的 `env`。
- **不覆盖 `--log-file`**：provider 保留 CLI 默认日志位置；把日志写进调用方工作区会污染仓库，而宿主进程本身可以写 CLI 状态目录。需要隔离时通过 `env`/`HOME` 配置子进程。
- **流有界**：print 模式单行上限 1088 KiB（超长行丢弃并计数），保留兜底文本上限 1 MiB；ACP 模式单帧内容上限 8 MiB（不计行结束符；超限会使本次 run 失败）。
- **提示词传输**：print 模式把任务作为单个进程参数传给 `agy -p <prompt>`（同用户进程可见；上限 120 KiB）；ACP 模式把提示词放在子进程 stdio 的 JSON-RPC 里，不出现在命令行上。

## 已知限制

- **仅支持一次性执行**：每次调用启动全新 `agy` 子进程（`inheritsParentContext = false`，`NO_START_CAPABILITIES`）；不支持追加消息（`send_message`）、会话恢复或续接。
- **agy 会保留自己的会话历史**：在 agy 1.6.0 实测，`session/new` 会创建一条已保存会话（其 ID 等于 ACP 的 `sessionId`），且 `session/close` 不会删除它；ACP 协议与 `agy acp --help` 都没有禁用持久化的开关。配置 `cleanupConversation: true` 可在本次运行（或启动失败）后只删除本次会话；默认关闭，避免隐式删除用户历史；也可手动 `agy conversations clean --yes <sessionId>`。
- **仅支持纯文本提示词**：空提示词或非文本内容块在启动前被拒绝；多段文本以空行（`\n\n`）拼接。
- **两种传输**：默认 ACP（`agy acp --stdio`）；`transport: 'print'` 保留旧的一次性 `agy -p <prompt> --output-format stream-json` 路径。
- **ACP 没有墙钟超时**（官方 provider 同样如此）；`printTimeoutMs` 只对 print 生效。长任务由调用方取消，取消前已发生的文件改动不会回滚。
- **没有人工审批通道**：无交互的权限/elicitation 请求一律拒绝；见安全说明。
- **不支持共享启动扩展能力**：不支持 `agentOptions`、`agentPreset`、`outputSchema` 与宿主侧 `maxDepth`，工具配置固定为 `maxDepth: provider-managed`。
- **可选值会被校验**：配置了 CLI 不提供的 `model` 或 `thoughtLevel` 时，启动阶段失败并列出可用值；不配置则沿用 agy 自身设置。
