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
3. 选择 `dsh-agy-subagent` 并安装所需版本（0.1.0 至 0.3.0）。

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
| 握手 | `initialize` → `session/new` → `session/set_model` → `session/set_mode` → `session/prompt` | 无 |
| 流式事件 | `session/update` 通知（`agent_message_chunk`、`agent_thought_chunk`、`tool_call`…） | `init` / `step_update` / `result` 行 |
| 选模型 | 先按会话的 `availableModels` 校验，再 `session/set_model` | `--model` 参数 |
| 授权 | 应答 `session/request_permission` | `--dangerously-skip-permissions` |
| 取消 | `session/cancel` 通知 | 终止进程 |

两个值得注意的后果：

- **模型不存在会立即失败**：ACP 会话会公布可用模型目录，过期的 `model` 会被报成错误并列出可用 ID，而不是悄悄换成一个别的模型跑。
- **额度上限是以普通文本返回的**：`agy` 把 `quota reached` 当作正常 agent 消息并给 `stopReason: end_turn`；本插件识别这种形态，报成 `stopReason: error`，不会伪装成一次成功的空委派。

需要旧行为的话，固定 `transport: 'print'` 即可，print 路径保持不变。

## 配置

可在 Profile 的 `cordis.patch.yml` 或插件配置界面中配置 `subagent-agy`。

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `providerName` | `string` | `'agy'` | 注册到 `ctx.subagents` 上的提供方名称，每个挂载实例必须非空且唯一。 |
| `command` | `string` | `'agy'` | 每次子进程运行调用的 CLI 可执行文件名称或路径。 |
| `model` | `string` | `'gemini-4-carbon-high'` | 传给 `agy --model` 的模型 ID；请用 `agy models` 查看**你本地 CLI 版本**实际提供的 ID —— 目录会随版本变化（agy 1.5.25 已移除 `gemini-4-argon-*`）。 |
| `mode` | `'auto' \| 'accept-edits' \| 'plan'` | `'accept-edits'` | 执行模式：print 模式走 `--mode`，ACP 模式走 `session/set_mode`。 |
| `transport` | `'acp' \| 'print'` | `'acp'` | 通信协议：`acp` 启动 `agy acp --stdio` 并讲 Agent Client Protocol；`print` 走旧的 `agy -p … --output-format stream-json`。 |
| `skipPermissions` | `boolean` | `true` | 是否传入 `--dangerously-skip-permissions`，以便在无交互模式下自动放行工具调用。 |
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

## 验证步骤

先准备一份可导入的副本（会把 DSH 运行时链接到 `.scratch/e2e-pkg`，未准备时相关测试自动跳过）：

```bash
node scripts/prepare-test-runtime.mjs
node --test test/
```

运行语法检查与单元测试（不调用真实 `agy`，不依赖外部 DSH 安装包）：

```bash
node --check lib/events.js lib/run.js lib/index.js scripts/probe-agy.mjs
node --test test/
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

- **`skipPermissions` 默认为 `true`**：在无头 `-p` 模式下，如果未跳过权限检查，`agy` 默认处于 `request-review` 模式并会拒绝文件写入与命令执行。由于外部一次性 subagent 无法在 DSH 中交互式确认审批，默认开启 `--dangerously-skip-permissions` 以保证实施类子任务可运行。对于只读或不受信任的任务，请显式配置 `skipPermissions: false`、`mode: 'plan'` 或 `sandbox: true`。
- **安全且受限的诊断信息**：返回给父会话的失败诊断严格限制在 4096 UTF-8 字节以内，仅包含结构化状态信息（阶段、状态、`denied_actions` 名称、退出码/信号、畸形行计数、stderr 字节数），绝不包含提示词文本、文件内容、原始 stderr 内容或环境变量值。
- **凭证隔离**：子进程默认从已清理敏感变量的环境启动，仅注入显式配置的 `env`。

- **stdout 有界**：单行上限 1088 KiB（超长行被丢弃并计数），保留的助手文本兜底上限 1 MiB（1,048,576 字符）。
- **提示词在 argv**：任务以单个进程参数传给 `agy -p <prompt>`，子进程运行期间同用户的其他进程可见；提示词上限
  120 KiB，低于实测的 execve 参数上限。`agy` 的 print 模式不提供 stdin 方式传入提示词。

## 已知限制

- **仅支持一次性执行**：每次调用均启动全新 `agy -p` 子进程（`inheritsParentContext = false`，`NO_START_CAPABILITIES`），不支持追加消息（`send_message`）、会话恢复或跨轮续接。
- **仅支持纯文本提示词**：空提示词或包含非文本内容块的请求会在启动进程前被拒绝；多段文本块以空行（`\n\n`）拼接。
- **仅使用 `stream-json` 传输**：固定通过 `agy -p <prompt> --output-format stream-json` 执行并解析事件流。
- **不支持共享启动扩展能力**：不支持 `agentOptions`、`agentPreset`、`outputSchema` 与宿主侧 `maxDepth`，工具配置固定使用 `maxDepth: provider-managed`。
