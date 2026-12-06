# INT-103: Release 0.1.4 with the corrected default and re-pinned index

Owner: dsh-agent (lead)

Source: user_request

已发布的 0.1.3 仍带失效的默认模型，装到其他主机开箱即失败；需要发 0.1.4 并把索引 pin 到新提交

## Acceptance requirements

- R112: package.json and index.json advertise the same new version, pinned to a full 40-hex commit that exists in the published history, and verify-publish passes
- R113: The desktop and web profiles install the 0.1.4 pin and their resolved copies report the new default model

Specification, plan, delivery and feedback are linked from the project registry.
