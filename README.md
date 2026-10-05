# FF14 技能时间轴规划

一个非官方的《最终幻想 XIV》职业技能时间轴桌面工具。可以安排 GCD、能力技、开怪前技能和强化效果，拖拽调整顺序，缩放预览，并导出时间轴图片。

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
