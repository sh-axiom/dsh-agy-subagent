# INT-013: Tighten the security scan after the audit commit

Owner: dsh-agent (lead)

Source: user_request

审核自身的提交引入了两条新告警（文档里的示例绝对路径、receipt 里的命令输出路径）与一处 receipt 噪音；收紧扫描与基线，让 gate 可长期使用

## Acceptance requirements

- R37: A generated receipt is scanned with credentials treated as blocking but identity/path patterns as report-only, the baseline holds only non-receipt findings, and the scan exits 0 on the clean tree while a NEW tracked credential still fails it
- R38: The audit document and the test-runtime helper no longer emit literal absolute paths, so regenerated receipts stay clean

Specification, plan, delivery and feedback are linked from the project registry.
