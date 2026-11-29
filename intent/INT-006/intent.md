# INT-006: Make the published package installable from a git source

Owner: dsh-agent (lead)

Source: INT-005

发布后实测发现：用 index 里的 git 源安装会失败（pnpm 为 git-hosted 包安装 peerDependencies，撞上只读的 DSH 安装副本 EPERM）——需要修好并实测安装

## Acceptance requirements

- R20: A git-source install of the published package succeeds on the local profile (application applied) and the subagent_agy tool stays registered
- R21: The manifest no longer asks installers to materialize the host-provided runtime packages, while still documenting them; a unit/metadata check pins that
- R22: The published index pins the fixed release and the README notes the git-install caveat

Specification, plan, delivery and feedback are linked from the project registry.
