# OpenInk Studio 界面开发

修改 `desktop/ui/src` 前先读[前端 UI 一致性规范](docs/contracts/前端UI一致性规范.md#控件选用表)。按功能查表，复用已有控件和状态。工作台的连接、插入、书写和校准操作统一使用 `WorkbenchAction`。矩形交互控件统一用 `var(--radius-sm)`（4 px）。

控件清单位于 `desktop/scripts/control-catalog.mjs`。新增功能优先组合现有控件。确需新增控件种类时，须说明现有实现无法满足的交互要求，同步更新选用表、清单及正反测试。不得自动扩充清单或通过局部 CSS、内联样式绕过检查。

并排区域共用从上到下贯通的单条竖线，独立面板各用圆角外框。仅内部横向长分隔线两端各留 4 px。

侧栏遵循[文字层级](docs/contracts/前端UI一致性规范.md#侧边栏文字层级)。主标题、分组、标签和说明依次使用 14、13、12、11 px，禁止局部改字号、字重和行高。用 `npm --prefix desktop run lint:typography` 检查。

运行 `npm --prefix desktop run lint`。在实际界面核对正常、悬停、键盘焦点、禁用和空态，并验证窄窗与侧栏收起状态。设备操作使用离线模拟。
