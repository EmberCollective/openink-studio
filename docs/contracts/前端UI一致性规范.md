# 前端 UI 一致性规范

用户要求（2026-10-26）：前端风格统一，同类功能统一使用已有元素。此规范适用于后续所有前端新增与修改，不能以“功能已可用”替代样式和交互验收。

## 先复用，再扩展

写界面前先查找现有同类控件及其调用处。已有组件直接复用；多个页面需要同一控件时提取现有实现，不复制成不同版本。不为单个面板再建一套颜色、圆角、控件尺寸或焦点样式。

## 控件选用表

`npm --prefix desktop run lint:controls` 按组件来源、控件类型、类名组合和使用场景检查。代码清单见 [control-catalog.mjs](../../desktop/scripts/control-catalog.mjs)。新增交互先从下表选用。新增类别须说明差异，同步更新表、清单和允许与拒绝的测试用例。不要复制现有控件改名，或用点击事件把通用容器改作按钮。

| 使用场景 | 复用实现 | 状态与边界 |
| --- | --- | --- |
| 连接与断开设备 | `WorkbenchAction` 的 `connect`、`disconnect` | 连接使用主色，断开使用普通色。无串口、连接中和任务锁定的条件由调用处判断。任务提示中的“连接设备”只切换到设备页，保留文字入口。 |
| 插入文字或文件 | `WorkbenchAction` 的 `insertText`、`insertFile` | 素材栏底部只有一个插入入口。忙碌时显示进度并禁用。 |
| 开始、继续和暂停书写 | `WorkbenchAction` 的 `start`、`resume`、`pause` | 开始与继续使用主色，暂停保留浅色提示。禁止通过样式绕开就绪检查。停止保留独立操作。 |
| 开始校准与逐点确认 | `calibrate` 和 `RegistrationPrimaryButton` 内的 `toSecond`、`toThird`、`finishSecond`、`finishThird` | 全部由 `WorkbenchAction` 渲染。每个步骤仍由原控制器决定可用性和执行动作。 |
| 普通命令、弹窗确认和删除 | `.button`、`.button.primary`、`.button.danger` | `.full` 只表示占满宽度，`.small` 用于紧凑位置。含下一级内容的入口用 `.button.full.action-tile`。 |
| 工具栏图标、文字入口 | `.icon-button`、`.text-button` | 图标操作需提供可访问名称。状态切换使用 `aria-pressed`，保留键盘焦点。 |
| 开关与多选 | `Toggle`、登记的原生复选框 | 设置开关用 `.toggle-row` 和 `.switch`。原生复选框仅用于既有的多选列表及线路选项。 |
| 数值和单位 | `DraftNumberInput`、`NumberField`、`CanvasNumber`、`NumericEdit` | 允许输入中间值，失焦后提交校验。组合框由外层画边，单位与输入值共用一个轮廓。 |
| 文本、下拉及互斥选择 | `Field`、`.text-input`、`select`、`.segmented` | 多行文字复用 `textarea.text-input`。同组互斥操作复用分段选择。 |
| 说明、折叠和分页 | `.field-note`、`Section`、`.sub-fold`、`PageNavigation` | 读数和说明不做按钮。折叠保留输入状态，分页使用同一个入口。 |
| 字库、导入与字体规则 | `CharacterCard`、`CharacterGrid`、`VariantList`、`InkConfirm`、`SingleRangeSlider`、`DualRangeSlider` | 字形、页码缩略图和模板是可选项，沿用 4 px。专用列表、滑块与确认框限定在相应模块。 |
| 画布选择 | `CanvasEditing.tsx` | 单击选一笔；双击选同一素材（整字）的全部笔画；Shift 拖拽/单击加选、Alt 拖拽/单击减选；无修饰键拖拽时点中笔画为移动、点空白为框选。选中结果与移动、缩放、旋转、删除、复制共用同一 selection。 |
| 画布手柄 | SVG 手柄与现有坐标变换 | 保持屏幕可点击尺寸。定位点中心透明、编号旁置，禁止遮挡底稿；取消 SVG 默认大黑框，但保留局部可见键盘焦点。 |
| 局部放大窗 | `RegistrationHandles.tsx` | 复用画布内容，中心必须是实际定位点；不引入独立坐标映射，不发送机器指令。 |
| 侧栏分隔拖动条 | `WorkbenchSash.tsx` | 现有按钮与滑块不具备面板分界拖拽语义，因此新增独立 `role="separator"` 竖向拖动条（仅限 `editor-grid` 两侧面板间隙）。采用零占位绝对定位悬浮在原 `2px`（`--workbench-gap`）圆弧间隙正中，不增加面板间距；居中显示 3 颗 `2×2px` 竖排圆点（间距 `4px`，常态 `--border-strong`），含 `10px` 隐形热区，悬停 `120ms` 与拖动时整条亮起并复用全局滚动条同套灰阶（悬停 `--text-muted`、拖动 `--text-primary`）；支持鼠标拖拽（保护画布 `≥420px`）、本机宽度记忆、双击恢复当前窗口默认比例及键盘左右键/`Home` 调节。 |

共享样式入口是 `desktop/ui/src/styles.css`。局部 CSS 只处理专属布局，优先移除与全局样式冲突的覆盖。修改共享组件须检查所有调用处。

侧栏内独立功能块（包括背景向导、选区属性空态）统一复用 `.section` 的内边距，左右留白为 16px；不能直接把表单或标题贴在侧栏边缘，也不要在局部样式中将横向内边距清零。

## 文字层级与字体规范

全应用在 `desktop/ui/src/workbench.css` 的 `:root` 中定义**唯一一组固定字号常量**，`:root` 基准正文字号为 `var(--font-size-body)`（12 px），普通界面文本统一使用常规字重 `400`（`font-synthesis: none`，不加粗），通过严格单调字号阶梯、三档前景明度（`--text-primary` / `--text-secondary` / `--text-muted`）与分隔线建立清晰层级，兼顾 Windows（`Microsoft YaHei UI` 仅有 400/700 字重、100%/125%/150% DPI 整像素）与 macOS（`PingFang SC` Retina）的一致渲染。

### 全局固定字号常量与字族

| 常量 | 像素值 | 字族规则 | 定位 |
| --- | --- | --- | --- |
| `--font-size-micro` | `11px` | 无衬线（快捷键、坐标读数、版本号、缩放读数用 `--font-mono`）+ `tabular-nums` | 纯单位、快捷键、微标、坐标 HUD、紧凑统计（不放长句中文说明） |
| `--font-size-body` | `12px` | `--font-sans`（输入数值、表格、计时加 `tabular-nums`；源码/日志用 `--font-mono`） | **全局默认正文字体**：顶栏、底栏、表单标签、输入框、按钮、侧栏卡片、中文辅助说明 |
| `--font-size-section` | `13px` | `--font-sans` | 左右侧栏二级分组标题、36 px 工作台主 CTA、独立弹窗正文与弹窗表单输入 |
| `--font-size-panel` | `14px` | `--font-sans` | 左右侧栏一级主标题与顶部分页标签、独立弹窗内二级分区标题 |
| `--font-size-dialog` | `16px` | `--font-sans` | 模态弹窗与全屏子视图主标题、36×36 单字校准砖 |
| `--font-size-glyph` | `28px` | `--font-sans`（**白名单专用**） | 仅限字库单字标本展示（`.ink-preview-glyph > span`、`.ink-canvas-character`） |

> 硬约束：全应用任意 `.css` 禁止直接写裸 `px` / `rem` / `em` `font-size` 或带字号的 `font:` 简写（仅允许 `font: inherit`）；非 SVG `<text>`/`<tspan>` 元素禁止内联设置字号、字重与行高；宽窗与窄窗保持同一套字号常量，不在断点中缩小标题；全站界面统一 `font-weight: 400`。唯一非 UI 豁免为画布 SVG 毫米回退样式 `paper.css .paper-guideline-label`（`2px`）与画布 `<text>` 缩放标注。

### 文字角色选用表（含本项目具体示例）

| 角色 | 常量 · 行高 · 字重 · 颜色 | 适用场景 | 不适用场景 | 本项目具体示例 |
| --- | --- | --- | --- | --- |
| **1. 弹窗与全屏视图主标题** | `var(--font-size-dialog)` (16 px) · 22 px · 400 · `--text-primary` | 模态弹窗顶部标题、字库管理/导入/字体规则全屏页眉、恢复连接遮罩主句、单字校准砖 | 主工作台顶栏、左右侧栏任意标题/卡片、画布工具栏、底栏 | 「转换工具设置」「我的模板库」「CNC / G-code 源码」「通信日志」「优化书写对照」「字体规则」「OpenInk 字库」「保存当前工程的更改？」（`.modal-heading h2`、`.font-rules-header h2`、`.ink-header strong`、`.ink-import-header h2`、`.ink-char-tile`） |
| **2. 侧栏一级主标题与分页** | `var(--font-size-panel)` (14 px) · 20 px · 400 · 主标题 `--text-primary` / 激活标签 `--accent-text` / 未选 `--text-secondary` | 左栏顶部面板主标题 `h2.sidebar-heading`、右栏顶部 `nav.workspace-tabs button` | 侧栏内部分组标题、表单字段、模板卡片、顶栏菜单、弹窗主标题 | 左栏「素材」「画板」（`.sidebar-heading`）；右栏「属性」「线路」「控制」「书写」（`.workspace-tabs button`） |
| **3. 弹窗二级分区标题** | `var(--font-size-panel)` (14 px) · 18–20 px · 400 · `--text-primary` / `--text-secondary` | 独立弹窗、设置分组卡片、字库/字体规则子视图的区块小标题、关于浮层应用名 | 主工作台侧栏二级分组（侧栏分组用 `13px`） | 「机器方向」「转换工具」「转换参数」（`.settings-panel-title`）、「通用规则」「字符规则」「实时预览」（`.font-rules-set-title`）、「我的字包」「字包中的字符」「批量转换参数」「字形属性」「快捷键」「跳转页面」 |
| **4. 侧栏二级分组标题** | `var(--font-size-section)` (13 px) · 18 px · 400 · `--text-primary` | 左右侧栏 `Section` 可折叠与固定分组标题、背景向导与选区属性区标题 | 不得加粗；不得用于表单标签、卡片标题或按钮（会造成层级倒挂） | 左栏「纸张背景」「版面设置」「纸面校准」「坐标与机器参考」「插入素材」「设置纸张背景」；右栏「第 1 页 · 任务批次」「线路规划」「设备连接」「手动控制」「指定位置与电动返回」「书写参数」「任务控制」「选区变换」（`.section-heading > span:first-child`、`.selection-empty strong`） |
| **5. 工作台主操作 CTA 与弹窗正文** | `var(--font-size-section)` (13 px) · CTA 行高 1（字距 `0.5px`）/ 弹窗正文 1.65–1.7 · 400 · 主色 `#ffffff` / 普通 `--text-primary` / 弹窗正文 `--text-secondary` | 36 px `WorkbenchAction` 主操作按钮、独立弹窗引导说明与弹窗表单标签/输入、空白画布主标题 | 侧栏内 32 px 常规按钮、`.action-tile`、侧栏输入框、顶栏/底栏 | 「插入文字到画布」「连接设备」「开始书写」「暂停书写」「开始校准」（`.button.workbench-action`）；弹窗说明「选择版面，或保存你的自定义设置…」（`.modal-description`）、设置弹窗「Python 可执行文件」（`.modal .field-label` / `.modal .text-input`）；画布空态「空白画布」（`.paper-empty strong`） |
| **6. 窗口顶栏与底栏 Chrome** | `var(--font-size-body)` (12 px) · 16 px · 400 · 菜单 `--text-primary` / 工程名与底栏 `--text-secondary`（数值加 `tabular-nums`） | 42 px 原生单层标题栏菜单与居中工程名、26 px 底栏旋转角度/页码/缩放（顶栏 : 底栏 = 1.615 ≈ φ） | 禁止让顶栏菜单继承 14 px 或加粗 | 顶栏「文件」「编辑」「工具」（`.native-titlebar .application-menu > summary`）与「未命名工程」（`.titlebar-project`）；底栏「0°」「1 / 1」「100%」（`.statusbar`） |
| **7. 普通正文、字段标签、控件与中文说明** | `var(--font-size-body)` (12 px) · 控件与标签 16 px / 多行文本 1.65 · 400 · 输入值/按钮/卡片标题 `--text-primary` / 标签与开关 `--text-secondary` / 中文辅助说明 `--text-muted` | **全局普通正文字体**：字段名、开关、二级折叠标题、输入框、下拉框、常规按钮、`.action-tile`、侧栏卡片标题、校准指标数值、任务批次与进度、中文提示说明、菜单项、G-code/日志正文（`--font-mono`） | 禁止在侧栏内放大到 13 px 或加粗到 500/600；中文多字说明不得降到 11 px | 字段「页面宽度」「字体来源」「移动速度」、开关「显示背景」「自动识别连接」、子折叠「比例缩放与跨页应用」「排版与对齐」、卡片「基础书写模板」、入口「导入 PDF 作为背景」「预览 CNC / G-code」、按钮「保存为新模板」「抬笔 Z0」、指标「100.00%」「0.000°」、说明「范围 2–10 mm（默认 4 mm），不修改固件」「已与 2 页共用，修改同步生效」、源码/日志（`.code-view`） |
| **8. 微标注、单位、快捷键与 HUD** | `var(--font-size-micro)` (11 px) · 16 px（单位/微标为 1）· 400 · `--text-muted`（气泡 `#ffffff`），纯数字/坐标/快捷键加 `tabular-nums` 或 `--font-mono` | 输入框单位后缀、字数计数、指标名称、卡片副行数值摘要、状态微标、`<kbd>` 快捷键、悬浮气泡、协议与步骤微标、画布指针坐标读数 | 禁止用于正文输入框、字段主标签、分组标题或多字中文解释句 | 单位「mm」「行」「mm/min」「°」、计数「12 字」「3 条路径」、副行「160 × 240 mm · 12 行 · 1 页共用」、微标「离线」「精确输入」「纸面校准」、协议「GRBL 1.1 · 115200 baud」、提示「方向键点动 · Shift ×2」、快捷键「Ctrl+S」、坐标「软件机器 X 12.50 · Y 34.00 mm」（`.canvas-pointer-readout`） |
| **9. 单字标本专用（白名单）** | `var(--font-size-glyph)` (28 px) · 1.3 · 400 · `--text` | 仅限字库预览缺字占位与字形编辑画布左上角当前字符水印 | 全应用其余任何页面与控件一律禁用 | 字形编辑画布当前字「永」（`.ink-canvas-character`）、字库缺失字占位（`.ink-preview-glyph > span`） |

左栏首项用 `h2.sidebar-heading`，右栏首项用 `nav.workspace-tabs`，由按钮的 `aria-pressed` 标记当前页。分组复用 `Section`，标题放在 `.section-heading` 的第一个 `span` 中，附注放在 `.section-aside`；所有二级分组标题不再放置装饰性前置 SVG 图标，可折叠分组仅保留左侧展开箭头且折叠行高统一为 32 px（`padding: 6px var(--space-4); min-height: var(--control-h)`）。

`npm --prefix desktop run lint:typography` 全局检查固定字号常量、字重与工作台角色归属，拒绝裸 `px`、局部重写、内联样式及窄窗覆盖。`lint:workbench` 检查标题与面板骨架结构。验收时对照顶栏“文件/编辑/工具”与“未命名工程”、左右侧栏“画板 / 纸张背景 / 版面设置 / 任务控制”，并检查窄窗“控制”分页单行完整显示。

## 配色、边角与滚动条

- `npm --prefix desktop run lint:colors` 按 CSS 规则、内联样式对象或 SVG 元素核对颜色用途和组合。允许集合在 `desktop/scripts/color-combinations.txt`，取自 PR #11 的 `738af5c`。新用法须复用现有组合，不能把已有的前景色、背景色和边框色任意重组。检查不会自动扩充允许集合。
- `npm --prefix desktop run lint:radii` 检查圆角变量、简写、单角和内联样式。按 [unslop](https://heydamir.design/unslop)（Damir Sokolovsky，CC BY 4.0）区分控件与容器。全应用的矩形按钮、菜单项、输入、下拉、分段选项和可点击缩略图统一用 `var(--radius-sm)`，固定为 4 px。参考 [VS Code 按钮](https://github.com/microsoft/vscode/blob/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d/src/vs/base/browser/ui/button/button.css#L7-L13)。独立非交互卡片为 12–16 px，浮层和窗口为 14–20 px。
- 例外按轮廓限定。紧贴窗口边缘的系统操作按钮及下划线标签页用直角，保留连续的底边和完整点击区域。贴边指示条只圆外露两角。开关保留胶囊轨道，滑钮、拖动点和状态圆点保持圆形，以便识别。原生复选框及系统原生部件保留平台外观。
- `npm --prefix desktop run lint:spacing` 约束首页组件及段落间距，使用 `--space-1` 至 `--space-4`。标签到输入框、相邻工具用 4 px，横向控件和紧凑操作组用 8 px，普通段落和表单组用 12 px，侧栏内边距用 16 px。数值网格行距 12 px，列距 8 px。段落外边距归零，由父容器的 `gap` 控制，避免叠加。参考 [VS Code 欢迎视图的段落间距](https://github.com/microsoft/vscode/blob/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d/src/vs/workbench/browser/parts/views/media/views.css#L116-L123)，本项目取 12 px。拼接式标签页允许零间距，面板净距单独定义。
- 工作台采用双侧圆角与 **P2 黄金→白银连续比例曲线** + **可拖拽调宽**（`workbenchLayout.ts` + `WorkbenchSash.tsx`）。活动栏宽 44 px（顶栏品牌区宽 47 px 对齐竖缝），默认左栏 `clamp(224px, calc(114px + 8.75vw), 338px)`、右栏 `clamp(244px, calc(134px + 8.75vw), 358px)`：在 1200–1280 px 触达人因底线 `224–226 / 244–246 px`（画布 58.9%），在 1440×900 命中黄金分割 φ（外框 38.5% : 画布 61.5%，240 / 260 px），在 1920 px 过渡至三分法（33.2% : 66.8%，282 / 302 px），在 2560 px（2K）精确命中白银分割 δs = 1+√2（29.3% : 70.7%，338 / 358 px），超宽屏封顶防表单拉散；850 px 以下切换浮层抽屉并隐藏拖动条。用户拖动三点拖动条后覆盖默认曲线（上限 420 px 且始终保证画布 ≥420 px），偏好存本机 `localStorage`，双击拖动条一键恢复当前视口默认比例。右侧点动面板改由 `@container (max-width: 248px)` 自适应，手动拖窄同样不溢出。参考 VS Code 1.151.1 的[尺寸定义](https://github.com/microsoft/vscode/blob/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d/src/vs/platform/theme/common/sizes/baseSizes.ts#L91-L122)和[面板规则](https://github.com/microsoft/vscode/blob/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d/src/vs/platform/theme/common/sizes/semanticSizes.ts#L10-L45)。OpenInk 沿用 8 px 圆角和 1 px 描边，面板间与工作区四周严格保持统一的 `--workbench-gap: 2px`；`WorkbenchSash` 采用零占位绝对定位悬浮在 `2px` 缝隙正中，绝不撑宽面板间隙。左侧组合、画布、右侧属性栏共用 `.workbench-pane`、`--radius-lg` 和 `--border`，收起侧栏后对应拖动条一并隐藏，不留空栏。
- `npm --prefix desktop run lint:workbench` 检查工作台结构、分隔线、圆角与间距。侧栏表单、可折叠内容和底部操作栏左右各留 16 px。滚动条占用的宽度计入这 16 px，禁止再用 `scrollbar-gutter: stable` 给侧栏额外占位。滚动区域至少保留 4 px 供键盘焦点显示。检查窄窗、宽窗和侧栏展开时，文字框与底部按钮两端是否对齐。
- 工作台纵向四条横栏按黄金比例与紧凑模数标定：**最顶栏 42 px : 最底栏 26 px = 1.615 ≈ φ（误差 0.16%）**，底栏内部控件高 22 px（上下各留 2 px 呼吸边）；栏内顶条（左栏标题 / 画布工具栏 / 右栏分页）40 px（低于外顶栏 42 px，建立由外到内的视觉层级）；底部主操作行 48 px。工作台主操作统一高 36 px，字号 `var(--font-size-section)`（13 px），图标 15 px；左下设置、插入和右侧主操作共用 48 px 操作行（1 px 上边线，设置按钮下方预留 (48 − 1 − 36) / 2 = 5.5 px）。右侧固定任务控制区 `.task-fixed .section` 使用紧凑 8 px 上下内边距与单行就绪提示，确保 720–800 px 屏高下底部固定区不挤压中部滚动区。活动栏按钮内边距为零，保证图标在不同 WebView 中居中。验收时同时核对按钮和图标的中心线。
- `lint:radii` 同时检查卡片的行距和列距。字符网格与导入页缩略图用 8 px，写法列表与设置卡片用 12 px，转换对比和字包的字符、写法两栏用 16 px。窗口宽度不超过 1100 px 时字包两栏改用 12 px，叠为一列后沿用。新增同类卡片组时在 `lint-radii.mjs` 的 `cardGroups` 登记对应档位并补充测试。
- 活动栏与素材栏同属左侧组合，贴合处为直角。素材或画板栏沿起始侧绘制一条 1 px 实线，与外框上下相接，不留缺口，收起后随栏隐藏。左右并排的独立面板用各自的圆角外框和面板净距区分。各栏标题只绘下边，固定操作区只绘上边。仅内部横向长分隔线左右各留 4 px，完整外框和随正文内缩的短线保持原有边界。只有同页前面有可见分组时才绘制下一组的上边线。空态、末组下方和隐藏页之间不画线。整窗标题栏与底栏不再叠加分隔线，底栏贯穿窗口。控件与贴边标记按自身角色处理，独立卡片之间沿整条边保留间距。参考 [Fluent 2 的边角指引](https://fluent2.microsoft.design/shapes/)。
- 窗口外轮廓由 `desktop/src/window_frame.rs` 控制。macOS 普通窗口在原生内容层裁切 14 pt，最大化或全屏时取消裁切。Windows 11 通过 [DWM 系统圆角偏好](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-rounded-corners) 请求圆角，具体形状由系统决定。WebView 不再绘制第二层窗口边框。
- 非控件的同心嵌套优先满足 `内圆角 = max(4px, 外圆角 − 内边距)`。检查根据元素、类名、直接子选择器和明确的内边距判断。复杂选择器、运行时级联和实际嵌套关系仍需在渲染结果中核对。
- `npm --prefix desktop run lint:scrollbars` 要求 `styles.css` 统一引入 `scrollbars.css`。横纵轨道均为 10 px，滑块可见宽度 6 px，两侧各留 2 px。常态、悬停、拖动依次使用现有的 `--border`、`--text-muted`、`--text-primary`，交互时宽度不变。局部仅按布局需要设置 `scrollbar-gutter`。强制配色模式交给系统。参考 [VS Code 滚动条状态](https://code.visualstudio.com/api/references/theme-color#scrollbar-control)。
- 在最小、常用和宽窗口中展开及收起侧栏，检查分隔线、四角露底、滑块悬停和按下，再拖动至末端并松开，检查颜色还原与内容可达性。

## 功能区域

- 左侧：素材插入、画板、页面布局与纸面定位；素材追加，不清除已有内容。
- 中央视图上方：选择、拖动、复制、删除、旋转等编辑工具。
- 中央视图下方：历史操作、坐标读数；翻页与缩略图/页面导航集中。
- 右侧：属性、线路规划、设备控制与书写参数；校准点显示开关留在左侧纸面定位区域。
- 右侧使用“属性 / 线路 / 控制 / 书写”分页。连接、点动、移动速度、笔控、工作原点、指定点移动和电动返回归入控制页；纸面定位移至左侧画板的版面设置下方。开始、暂停、停止固定可见。工作原点由纸面校准自动建立，也可用工具栏单图标即时设置。
- 两侧隐藏按钮靠近对应侧栏；高频操作就近，同类操作放在一起。
- 画布顶部的选择、拖动、设置定位点 1 及编辑/历史工具均为单图标 SVG 按钮（统一 `size={16}`、`strokeWidth={1.75}`、28×28 px 点击框；删除图标禁用态使用中性 `--text-muted`，启用悬停使用 `--danger-bg` / `--danger`；竖分隔线高 16 px，仅存在编辑工具时显示），悬停显示说明；设置原点点击后直接执行，不再弹确认。画布只显示有效工作原点，不绘制“默认工作原点”占位标记；末点默认笔尖不能冒充实时机器坐标。

应用顶栏放打开/导出等文件操作；选区属性靠近编辑区；翻页、页码和缩放集中在画布下方右侧，撤销/重做固定在左侧。参考 [Inkscape界面分区](https://inkscape-manuals.readthedocs.io/en/latest/interface.html)，不引入用户已拒绝的标尺。

2026-10-27 更新：窗口使用单层标题栏，文件/编辑位于左侧，中央显示工程名及未保存状态，窗口按钮保留未保存关闭保护，不重复放打开/保存快捷按钮。四角调整直接位于主画布，复用定位点拖拽与放大镜；照片横线确认复用画布选择编辑能力。PDF 继续直接铺好全部页面，不进入照片向导。纸面定位在原面板内默认两点、可选三点，不增加独立页面。

2026-11-15 补充：底部「画布 °」仍是纸张相对机器的摆放角度，不再同时决定编辑视图方向。左侧「坐标与机器参考」的「编辑时画布转正」开关只把编辑显示角度置 0°，摆放角度仍用于机器坐标映射；纸面定位向导内不转正，机器方向参考保持固定。鼠标坐标继续由 SVG 屏幕矩阵逆变换得到，转正后编辑与定位点选择仍落在纸张编辑坐标。该开关复用 Toggle，偏好存本机设置。

2026-11-07 坐标约定：操作坐标仅有软件机器坐标与真实机器坐标。背景原点固定在未旋转纸张左上角，X 向右、Y 向下。底部画布旋转表示纸张在背景机器中的摆放；编辑几何保持原样，但定位、预览、导出与书写在统一边界转换为软件机器坐标，后端不接收纸张角度。改变摆放使旧对位失效，校准或作业中禁用。定位点1仅用于建立两套机器坐标的对应关系，不另设工作原点配置；工具栏选择定位点不发送运动命令。新建或重开工程须重新确认本次摆放与对位。

拟合横线为固定屏幕宽度 1 px 的细虚线，编号为 10 px，可在画板区独立隐藏。拖动内容时，选区实际笔迹包围框的底边中点在 6 屏幕像素内吸附至可见横线；斜线按该中点的 X 插值，隐藏的横线不吸附，Alt 临时绕过吸附。预览与松手提交使用同一计算，保留撤销与任务锁。

## 验收

2026-11-07 最新修订：背景方向固定，不再提供“坐标系跟随画布旋转”。淡灰单层轮廓仅作视觉参考，不表示真实尺寸、位置、行程或可书写范围，不参与越界判断。方向箭头表示软件机器轴，隐藏虚影仍保留箭头。说明默认折叠，不增加网格、导轨、标尺或范围提示。100% 与适应画布仍按纸张旋转后的包围框计算，轮廓每边仅留 12 屏幕像素；隐藏虚影不改变纸张大小。鼠标读数与精确定位点输入使用软件机器坐标，对位后可显示对应的真实机器回报坐标。

交付前检查实际渲染：常态、悬停、键盘焦点、禁用、展开/折叠；坐标、提示和编号不能遮住目标。对拖动检查移动、松开、取消、任务锁；对显示开关检查隐藏后坐标保留。构建或 jsdom 通过不能冒充桌面视觉验收；必须明确尚未检查的部分。用户正在实机测试时，不擅自重启其窗口。

## 放大窗参考

- [Adobe Acrobat Loupe zoom](https://helpx.adobe.com/acrobat/using/adjusting-pdf-views.html)：独立窗口展示选定区域，主文档保持整体视图。
- [Apple Window Zoom](https://support.apple.com/guide/iphone/zoom-in-iph3e2e367e/ios)：窗口式局部放大，支持跟随焦点。

本项目采用拖动定位点时临时显示的 4 倍局部窗，放在画布相对侧，中心留空细十字与坐标读数辅助对位；松手/取消即收起。参考上述交互原则，不复制其整套 UI。位图底稿放大受源分辨率限制，不能凭放大宣称纸面对位精度提高。
