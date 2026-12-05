# 项目协作约定

## 修改后自动重载

用户已明确要求：本项目后续修改完成后自动重载，无需再次提醒用户手动操作。

- 完成修改并通过相关检查后，在当前 DSH profile 中重载本项目插件。常规验证使用 `npm run check` 和 `npm test`。
- 使用 DSH 官方 `plugin_manager`；本项目已安装为 `@chavezayne/dsh-feishu-bot`，来源为 `link:/Users/charlie/dev/dsh-feishu-bot`，插件 entryId 为 `include:local-feishu-bot`。身份发生变化时先查询管理器确认。
- 重载时顺序调用 `set_plugin`：先将该 entryId 的 `enabled` 设为 `false`，再设为 `true`。停用后应立即恢复启用，即使中途发现其他问题也要确保最终状态。
- 已安装的相同本地包不使用 `install_bundle` 代替重载；该操作会返回 `already-installed`。不为重载卸载插件，不手改 profile 文件，不改动其他插件。
- 只有管理器返回 `application: applied` 才报告运行时重载已生效；同时检查并区分本插件与其他条目的 warnings。若工具失败或要求重启，准确说明实际状态。
- 重载后用可用的已认证连接检查插件状态；涉及 Client 修改时刷新现有 GUI 并核对。未实际测试飞书收发时不要声称消息链路已经验证。
- 此约定表示每次任务完成后的自动重载，不要求启动后台文件监听器，也不要求重启整个 DSH Host。
