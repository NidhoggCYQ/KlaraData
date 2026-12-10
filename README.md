# KlaraData

本地优先的智能数据分析桌面工作台（Windows x64）。将数据读取、精确计算、可视化图表、指标口径、业务关系图、可核对的数据依据、正式结果与报告交付整合在统一的工作区中。

本项目基于 [DeepChat v1.1.1](https://github.com/ThinkInAIXYZ/deepchat/tree/ca75acfdc680fa3d0a2bbde13575fa711d08a3bd)（Apache-2.0）开源底座独立演进，保留上游许可证与版权声明，使用独立配置、协议与数据目录，不接收上游自动更新。

## 核心特性

| 模块 | 能力概览 |
| --- | --- |
| 极简统一工作台 | 深黑微灰单色界面、居中首屏对话台、框内工具栏、右侧文件面板、页内设置、定时任务与能力扩展 |
| 分析任务管理 | 支持新建、检索、目录绑定、右键一键删除任务，以及本地状态持久化与重启恢复 |
| 多源数据接入 | Excel / CSV 多文件多工作表解析、分页预览、来源指纹校验；支持 MySQL / PostgreSQL 与 Power BI 桥接 |
| 精确计算与方法 | 十进制精确汇总、筛选、分组、排名、占比、对比及多种受控分析方法，本地 Worker 执行 |
| 高级图表与视图 | 支持多类型统计图表、视图规范、指标口径版本与业务图谱，图形绑定实际结果并可回溯精确数值 |
| 数据依据与交付 | 输入单元格、公式、文件指纹与完整依据包；正式结果发布、版本冻结及 A4 / 16:9 PDF 与 JSON 导出 |
| 代码处理与巡检 | 声明式任务输入、本地代码执行与结果表登记；支持任务完整性定时巡检与项目备份恢复 |

> 自然语言分析需自行配置模型服务商与 API Key（或本地模型）；基础 Excel/CSV 读取与手动计算可完全离线在本地运行。

## 示例数据集

仓库内置虚构的服装门店账本示例 [examples/clothing-store-sample.xlsx](examples/clothing-store-sample.xlsx) 及核对说明 [examples/README.md](examples/README.md)，包含 24 个 SKU、360 笔订单、513 条销售明细、72 条进货、32 条退货与 12 条费用，可用于开箱验证多表汇总、图表、依据追踪与报告导出流程。

## 技术栈与本地开发

- **核心技术**：Electron 41 · Vue 3 · TypeScript · Vite · Pinia · Tailwind CSS / shadcn-vue · SQLite · SheetJS · Vitest · Playwright
- **环境要求**：Node `24.18.0`、pnpm `10.34.5`（完整编译 Power BI 桥接程序另需 `.NET SDK 10.0.403`）

```powershell
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run lint
pnpm run build
```

Windows 受控构建与目录模式增量更新脚本详见 [docs/replica/development.md](docs/replica/development.md) 与 [docs/replica/windows-release.md](docs/replica/windows-release.md)。

## 开源许可与致谢

本项目沿用 [Apache License 2.0](LICENSE)，完整保留上游 DeepChat 许可证、原作者版权及修改声明，详见 [SEMAPATH-REPLICA-NOTICE.txt](SEMAPATH-REPLICA-NOTICE.txt) 与 [docs/upstream/DeepChat-README.md](docs/upstream/DeepChat-README.md)。KlaraData 原创 Logo 源文件位于 [resources/klaradata-logo.svg](resources/klaradata-logo.svg)。
