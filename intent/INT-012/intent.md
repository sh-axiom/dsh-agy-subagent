# INT-012: CI gate, secret/PII scan, and the public-repository security audit

Owner: dsh-agent (lead)

Source: user_request

用户要求：1) 增加 CI；2) 用火山引擎 Agent Plan 的 glm-5.4 对公开 GitHub 仓库做安全审核，检查是否把本地敏感信息上传到了公开仓库

## Acceptance requirements

- R33: The repository gains a CI workflow that runs syntax checks, the unit suite, the offline publish checks and the secret/PII scan on push and pull request
- R34: scripts/scan-secrets.mjs scans every tracked file, fails on a NEW credential/PII/absolute-path finding, and keeps reviewed pre-existing findings in a hashed baseline that stores no values
- R35: The public-repository audit is recorded with the GLM-5.4 (ARK Agent Plan) verdict, per-class findings, and the residual-exposure remediation options
- R36: Shipped scripts no longer contain hard-coded absolute paths to the DSH installation

Specification, plan, delivery and feedback are linked from the project registry.
