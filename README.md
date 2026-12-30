<h1 align="center">OpenInk Studio</h1>

<p align="center">
  <img src="./desktop/icons/icon.png" width="112" alt="OpenInk Studio Logo">
</p>

<p align="center">
  <strong>一切皆可手写</strong><br>
  把想法真实地写在纸上
</p>

<p align="center">
  <a href="#界面预览">界面预览</a> ·
  <a href="#从底稿到纸面">功能</a> ·
  <a href="#开始使用">快速开始</a> ·
  <a href="https://embercollective.github.io/openink-studio-wiki/">图文教程</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./docs/README.md">文档</a>
</p>

## 开始使用

从 [Releases](https://github.com/EmberCollective/openink-studio/releases) 下载 Windows x64 公开版安装包（`OpenInk-Studio-*-Windows-x64-public-setup.exe`，内置 Python、AutoTrace、离线手写识别依赖及 `.sha256` 校验），双击按向导安装即可。

新手可跟着 [OpenInk Studio 图文教程](https://embercollective.github.io/openink-studio-wiki/) 上手（截图范围见站内说明）：

- [在空白纸上写一句话](https://embercollective.github.io/openink-studio-wiki/guide/first-write/)：选 A4 画布、输文字、连设备，写出第一句“你好”。
- [把文字填进 PDF 底稿](https://embercollective.github.io/openink-studio-wiki/guide/pdf-write/)：导背景、排字、两点校准后在指定位置书写。

开发者见[从源码启动](#从源码启动)。

## 界面预览

左右侧栏可折叠并通过三点拖动条调宽（双击恢复默认比例），底栏整合旋转、分页与缩放，支持工具提示和多页底稿实时编辑。

![多页 PDF 底稿与可编辑的文字轨迹](assets/readme/workspace.webp)

<details>
<summary>查看版面比例与跨页应用</summary>

横纵比例随工程保存；旋转角为本次连接的临时值。

![版面中的横向比例、纵向比例和临时旋转提示](assets/readme/layout.webp)

一次选择页面，统一应用版面与横纵比例。

![选择页面并统一应用版面设置](assets/readme/pages.webp)

</details>

## 它是怎么工作的？

软件把文字、图片和 PDF 转为画布上的 SVG 矢量路径，书写时经路径规划生成 CNC / G-code；两点或三点校准将画布坐标映射到真实纸面，让每一笔落在实际位置。

## 从底稿到纸面

**导入底稿 → 编辑笔迹 → 对齐纸面 → 开始书写**，在同一个多页工程里完成。

### PDF 套打与纸面对位

导入多页 PDF 作底稿（每页独立存字迹），排好文字或 SVG 后用底稿特征点校准：

- **两点校准**：修正等比缩放与旋转，适合打印稿。
- **三点校准**：修正横纵独立缩放与旋转，适合拍照底稿。
- **逐点确认**：对准第一点后确认抬笔移向下一点预计位置，再点动微调。

### 纸张照片：拉平、确认横线，再排版

拍下横线纸后四角拉平（可选阴影净化），自动检测横线并支持框选、移动、删除与撤销，确认后文字直接沿横线排版，无需手动量行高。

流程：**导入背景 → 拉平与净化 → 确认横线 → 纸面定位**。背景只作底稿；要把图片内容转为书写线路，请用素材导入。

| 纸面实拍 | 软件执行 |
| --- | --- |
| ![横线纸上的手写字迹与写字机笔架实拍](assets/readme/paper-writing-result.png) | ![软件在横线纸背景上执行书写，任务面板显示进度](assets/readme/paper-writing-ui.png) |

### PNG / PDF：自动拟合线路，保留人工判断

图片或 PDF 页面可转为中心线轨迹（可用于写字、绘图或导入其他手写字迹），支持调节阈值、平滑与拟合误差，PDF 还能生成当前页的参数对照以检查点、钩和交叉处，预览后插入画布。

这是线路提取，**不是 OCR，也不保证恢复原始笔顺**。TTF / OTF 字体支持轮廓或中心线；自有素材也可提取或手绘为 `.inkfont` 字包。

### 编辑笔迹与优选走线

所有素材共用画布编辑层，可框选移动、缩放、旋转、复制粘贴、删除及撤销重做，改动同步用于预览、导出与书写。书写前可按原笔顺执行，或启用[线路优化](#线路优化)。

### 多页工程，保存后接着编辑

`.inkproj` 打包全部页面、笔迹、原始与处理后的背景、确认横线和排版设置，重开即可继续编辑；轨迹也支持导出为 SVG 或 `openink-trajectories` JSON 再次导入。

## 特色功能

### 多批次任务

单页需要换色书写时可拆分多个批次，路径规划按批次隔离，每批写完自动停下等待换笔。

### 完整的字体系统

覆盖 **字体录入 → 字体编辑 → 字体使用**：

- **录入**：从手写体、PDF 或照片自动切字识别生成 `.inkfont` 字包（高可信可一键批准，其余支持手动修正与重切），兼容旧版 OpenInk 与 InkStruct 1.0 字包；公开版不含原版 gfont 导入。
- **编辑**：随时增删调整笔画，支持单点笔画、超字框预览、批量基线对齐与同字多种写法；大字库内置目录索引与分页浏览。
- **使用**：结合照片横线一键排版，用双滑块字体规则与实时预览调节随机写法、笔画微差异、笔锋及字号/字距/行距/空格宽度。

![OpenInk 字库字形编辑页面](assets/readme/字体编辑页面.png)

### 线路优化

- 以缩短总书写时间为目标重排笔序并支持整笔反向，也允许保留原笔顺。
- 支持连笔、合并近端点与去重，减少抬笔空移。
- 提供空移与估算用时对照（支持按笔序检查单笔方向、滚轮缩放与拖拽平移）；估算不含加减速与通信等待，请结合字迹选用。

### 坐标系设置

- 支持对调 X / Y 轴与自定义坐标原点。
- 纸张横放时可仅转正编辑画布，不改变机器坐标方向。

## 从源码启动

以下为 Windows 开发环境：需准备 Node.js、Rust stable（含 C/C++ 构建工具）、WebView2 Runtime 与 Python 3，在根目录执行：

```powershell
python -m pip install -r desktop/helpers/requirements.txt
powershell -ExecutionPolicy Bypass -File desktop/dev.ps1
```

脚本会自动安装 npm 依赖并打开窗口。**PDF / PNG 中心线转换另需自行安装 AutoTrace**（加入 PATH 或在设置中指定，Python 路径同此）；缺少 AutoTrace 无法提取线路，详见[转换依赖](docs/contracts/公开与私有构建.md#转换依赖)。

首次建议先导入 SVG 或图片，在画布检查、编辑并保存 `.inkproj`；接机前先完成笔高标定、手动归位与纸面对位（连接本身不会自动移动设备）。

仅生成 G-code、不发送到设备：

```powershell
python tools/write_svg.py your-centerline.svg --dry-run
```

命令行串口工具另需 `pyserial`，完整构建与验证说明见[开发说明](docs/contracts/公开与私有构建.md)。

## 使用边界

| 范围 | 当前边界 |
| --- | --- |
| 设备兼容 | 主要面向 GRBL 1.1；笔控与机械参数须按机器分别验证，不能直接套用 |
| 坐标与恢复 | 手推机构、换纸或重连后须重新校准；不自动寻零，不自动续写旧任务 |
| 书写进度 | 基于设备已有回报在软件侧判断，书写中不追加查询或逐笔等待 |
| 转换质量 | 位图可能漏笔、粘连或产生噪声，发送前请检查预览；照片背景处理不能替代线路提取 |
| 发布与平台 | GitHub Actions 自动构建并提供 Windows x64 公开版安装包；跨平台源码结构不代表 macOS / Linux 或所有 GRBL 设备已实机验收 |
| 背景草稿 | 关闭窗口时可选择保存、放弃或取消；未应用的图片背景不会写入工程 |

## 代码、许可与资料

本项目面向写字机互操作与书写工作流，与原厂无关联或授权；公开源码不分发原厂程序、反编译产物、字体样本、密钥或私有 gfont 实现，素材使用权由使用者自行确认，此处不对全部实现来源或法律状态作绝对保证。

源码以 **GPL-3.0-only** 发布（见 [LICENSE](LICENSE)），第三方依赖沿用各自许可；制作并分发二进制须自行处理 `usvg`（Apache-2.0）、PDF helper 所用 `PyMuPDF`（AGPL-3.0）与本项目的组合兼容，源码公开不等于满足分发条件。

默认构建关闭 gfont，私有版显式启用 `private-gfont`；公开源码从私有主线导出至独立仓库（不共享历史，导出规则与检查工具仅留私有仓），详见[公开与私有构建](docs/contracts/公开与私有构建.md)。

| 入口 | 内容 |
| --- | --- |
| [开发与导出](docs/contracts/公开与私有构建.md) | 构建、转换依赖与两版维护 |
| [文档导航](docs/README.md) | 公开契约与定位图样 |
| [纸面对位](docs/contracts/PDF对位与两点校准.md) | 定位流程、坐标和校准边界 |
| [工程包协议](docs/contracts/工程包协议.md) | 多页工程的数据与兼容性 |
| `tools/` / `tests/` | Python 工具链与测试 |
