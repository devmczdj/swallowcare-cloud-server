# 数据库升级与逐餐自述、留言关联

`schema.sql` 用于了解 SQLite 表结构。应用以 `app/models.py` 为准。MySQL、PostgreSQL 和已有 SQLite 库沿用仓库的 SQLAlchemy 迁移流程。

1. 先备份并用隔离副本验证迁移。确认目标环境的数据库配置与现有发布流程一致。
2. 在 `backend/`、已激活项目虚拟环境的前提下运行 `python -m app.phase2_migration`。该命令包含仓库已有的历史迁移，使用了 `SWALLOWCARE_SKIP_STARTUP_MIGRATION=1` 的服务也要先完成迁移再切换实例。
3. 本次增加 `meal_observations` 表和 `checkin_id` 索引。外键分别指向 `daily_checkins.id` 和 `users.id`。不更改已有打卡列，不将旧勾选推断为进食感受。新表存放更正与撤回记录，按打卡行和餐次取最新一条。
4. 验收时核对历史打卡日期、勾选和杯数保持一致，旧记录的 `meal_entries` 应为空对象。联调用独立测试账号检查本人提交、授权读取、旧版本冲突和撤回。
5. 需回退时，先暂停逐餐写入和旧版对相关餐次的取消操作，再回退应用。保留新表及记录，避免在旧版服务上绕过撤回保护。恢复新版前核对回退期间的打卡变动。

同一次迁移也会创建 `care_message_links`。每条新留言以 `message_id` 关联一张工单和真实发送账号。`sender_user_id` 与 `client_message_id` 组成唯一约束，旧客户端允许提交空请求号。历史留言没有可靠关联，按原时间顺序展示，`alert_id` 为空。回退前应暂停留言写入，保留关联表，避免重试时丢失去重依据。
