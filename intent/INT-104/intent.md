# INT-104: Switch the provider default to the ACP transport

Owner: dsh-agent (lead)

Source: user_request

把 agy 子智能体与 DSH 的交互从一次性 print 模式改为 ACP（Agent Client Protocol）并作为默认，print 保留为可选项

## Acceptance requirements

- R116: transport config selects acp (default) or print; the acp path performs initialize, session/new, model validation plus session/set_model, session/set_mode, session/prompt, consumes session/update chunks, answers session/request_permission, and cancels through session/cancel
- R117: An account-limit message, a refusal, an empty answer and an unoffered model each settle as stopReason error with a bounded diagnostic naming the stage and reason; a successful run returns the assembled text and verifies the artifact
- R118: Both transports are covered by deterministic tests with a stub server, and a live ACP delegation completes end to end

Specification, plan, delivery and feedback are linked from the project registry.
