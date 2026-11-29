# INT-002: Release dsh-agy-subagent through the DSH plugin channel and verify the provider end to end

Owner: dsh-agent (lead)

Source: INT-001

用户选定发布渠道（npm 公共包 + GitHub 源码仓库 + 自托管 index.json，身份 sh-axiom / sh-axiom@users.noreply.github.com）后，实际发布插件并补齐端到端验证

## Acceptance requirements

- R7: A public GitHub repository hosts the package and a committed format-1 index.json that the installed parseMarketIndex validates and that resolves to an installable git spec
- R8: The plugin's public apply() export registers the agy provider against DSH's own subagent helpers and drives a real agy child to a verified side effect, recorded in the delivery report
- R9: npm publication state is explicitly recorded as released or blocked with the concrete blocker

Specification, plan, delivery and feedback are linked from the project registry.
