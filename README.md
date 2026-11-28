# FF14 技能时间轴规划器

这是一个非官方的《最终幻想 XIV》职业技能时间轴桌面工具。你可以规划从开怪前到爆发结束的技能循环，查看两个公共冷却（GCD）之间的能力技空位，以及爆发药和团辅覆盖了哪些技能。

**[下载最新版 Windows 安装包（64 位）](https://github.com/Peterseer/ffxiv-timeline/releases/latest/download/FF14-Timeline-Setup.exe)** · [查看最新版本说明](https://github.com/Peterseer/ffxiv-timeline/releases/latest)

[![龙骑士「标准开场 - 无后跳」界面预览。左侧是时间轴库和技能列表，右侧展示开怪前后的技能顺序，以及猛枪、爆发药和战斗连祷的覆盖范围。](docs/images/dragoon-opener.png)](docs/images/dragoon-opener.png)

## 主要功能

- **编排技能顺序。** 选择职业和等级，按中英文名称搜索技能。将战技、魔法或能力技拖到开怪线前后，拖动时可以看到当前落点能否插入。
- **微调能力技。** 选中图标即可查看它距离前后两个 GCD 各有多少秒。可以直接填写秒数，也可以按 0.01 秒微调或恢复格位居中。
- **核对爆发窗口。** 可分别设置战技与魔法的基础 GCD，以及能力技硬直。技能下方的状态条标出个人强化、爆发药和团辅的起止位置。例如，骑士「安魂祈祷」的状态条会在层数用尽时结束。
- **管理多套时间轴。** 编辑时自动保存。可以按职业、创建时间或修改时间分组，也可以只看收藏。单条时间轴和整个时间轴库都支持用 JSON 文件备份或分享。
- **导出开场图。** 用滚轮放大局部检查插入位置，或缩小查看整套循环。导出 PNG 时会保留完整时间轴及其原始排版，Windows 保存窗口支持中文文件名。

## 本地运行

需要 Node.js 和 npm。依次运行：

    npm ci
    npm run build
    npm run desktop

也可以运行 npm run dev 在浏览器中预览界面。原生文件保存对话框需要在 Electron 桌面版中使用。

## Windows 解包版

运行 npm run pack，输出位置为 release/win-unpacked。运行其中的 FF14 Timeline.exe。构建产物不会提交到 Git 仓库。

## 项目结构

- src/：React 界面、技能数据与时间轴计算
- electron/：桌面窗口、原生保存对话框
- public/icons/：职业与技能图标

技能资料来自游戏职业指南。此项目与 Square Enix 无关联；《最终幻想 XIV》名称、图标和相关游戏内容归其权利人所有。
