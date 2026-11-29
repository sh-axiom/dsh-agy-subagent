# INT-100: Sanitize public history and re-publish the pinned index

Owner: dsh-agent (lead)

Source: user_request

用户确认重写 git 历史：把个人/组织身份与本地绝对路径从公开仓库的文件内容与提交元数据中移除，并在新历史上重建交付链与发布 pin

## Acceptance requirements

- R100: No personal/organisational identity, credential, or absolute local path appears in the tracked tree or in any reachable commit's author/committer metadata
- R101: index.json pins every advertised version to a commit that exists in the rewritten history, and the repository/author metadata names this repository
- R102: A fresh delivery chain is established here and the retired chain is archived outside the repository, with the sanitization documented in the public audit and SECURITY.md

Specification, plan, delivery and feedback are linked from the project registry.
