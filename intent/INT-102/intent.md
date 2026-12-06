# INT-102: Fix the stale default model and the install instructions

Owner: dsh-agent (lead)

Source: user_request

agy 1.5.25 移除了 gemini-4-argon-*，插件默认模型失效导致开箱即失败；README 的安装主命令指向未发布的 npm 包

## Acceptance requirements

- R105: The shipped default model is one the current agy catalog accepts (gemini-4-carbon-high), overridable via config, and a live end-to-end run through the provider completes with a verified artifact
- R106: Both READMEs lead with a pinned git install command, state that npm is not published yet, list versions through 0.1.3, and document that the model catalog varies by CLI version

Specification, plan, delivery and feedback are linked from the project registry.
