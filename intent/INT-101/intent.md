# INT-101: Recreate the public repository from sanitized history

Owner: dsh-agent (lead)

Source: user_request

用户选择删库重建：删除旧公开仓库并从已清理的历史重建同名公开仓库，验证旧对象不再可达、发布 pin 与索引继续有效

## Acceptance requirements

- R103: The recreated repository serves the sanitized history, all four advertised pins resolve to it, and the served index names this repository
- R104: Pre-rewrite commit objects are no longer retrievable by SHA through the public raw or API endpoints, and the sanitization section of the public audit reflects the deletion and recreation

Specification, plan, delivery and feedback are linked from the project registry.
