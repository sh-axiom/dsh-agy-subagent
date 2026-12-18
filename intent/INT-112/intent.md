# INT-112: Address the independent review of the 0.5.0 transport and cleanup changes

Owner: dsh-agent (lead)

Source: user_request

修复独立评审发现的 Should-fix：cleanup 失败与超时、超大帧导致请求挂起、帧边界换行计数、stdin 写失败、parseJsonPrefix 前导括号、package.json 测试命令；并记录评审与验证

## Acceptance requirements

- R149: cleanupConversation logs rejected/nonzero cleanup outcomes, has a finite timeout that terminates the cleanup child, validates the session id, and the helper is covered by success/failure/timeout/invalid-id tests
- R150: an oversized ACP frame fails the run instead of leaving pending requests hanging, and the 8 MiB limit counts content bytes excluding LF/CRLF; boundary tests pass
- R151: transport closes when child stdin errors/closes, the dead EOF tail path is removed, the cleanup stub enforces --yes-before-id and the marker records the argv, and parseJsonPrefix tolerates leading bracket noise with tests
- R152: package.json test script uses node --test test/*.test.js; CI coverage of the DSH-dependent ACP tests is recorded as follow-up for the TypeScript/tooling intent

Specification, plan, delivery and feedback are linked from the project registry.
