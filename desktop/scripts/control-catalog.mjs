// 登记控件的用途及其实现模块，不登记调用点或源码行号。Lucide 图标只用作图形。
export const components = {
  // 通用操作和表单
  WorkbenchAction: 'WorkbenchAction', WorkbenchSash: 'WorkbenchSash', Toggle: 'Toggle', DraftNumberInput: 'DraftNumberInput',
  App: 'App Field NumberField CanvasNumber Section BrandNibIcon SidebarIcon TrajectoryPreview',
  WindowControls: 'WindowControls', BatchPanel: 'BatchPanel BatchAssignment', ClipboardImport: 'ClipboardImport',
  // 页面、画布和校准
  PageNavigation: 'PageNavigation', LayoutPagesDialog: 'LayoutPagesDialog',
  PaperBackgroundWizard: 'PaperBackgroundWizard', PaperCornerEditor: 'PaperCornerEditor',
  CanvasEditing: 'NumericEdit', CanvasCoordinates: 'CanvasCoordinates', CanvasPointerOverlay: 'CanvasPointerOverlay',
  MachineReference: 'MachineReference', RegistrationHandles: 'RegistrationHandles',
  RegistrationPanel: 'RegistrationPrimaryButton RegistrationSettingsPanel',
  RouteComparison: 'RouteComparison', RouteOverlay: 'RouteOverlay',
  // 字体规则、字库、字形编辑
  FontRulesPanel: 'FontRulesPanel DualRangeSlider SingleRangeSlider',
  InkFontManager: 'InkFontManager CharacterCard CharacterGrid GlyphView VariantPage VariantList',
  InkFontImport: 'InkFontImport StepConnector',
  InkGlyphEditor: 'InkGlyphEditor InkGlyphView InkConfirm PropsToggleIcon Icon',
};

// 每一项是完整类名组合。专用变体只供对应模块使用。
export const buttons = {
  shared: ['button', 'button full', 'button small', 'button primary', 'button primary full',
    'button danger', 'button danger-icon', 'button full action-tile', 'text-button',
    'icon-button', 'icon-button bordered', 'icon-button header-ghost', 'icon-button danger-icon'],
  WorkbenchAction: ['button full workbench-action', 'button full workbench-action primary',
    'button full workbench-action task-pause-btn'],
  Toggle: ['toggle-row'],
  App: ['activity-settings', 'titlebar-brand', 'titlebar-brand open', 'template-card', 'template-item',
    'template-item active', 'upload-zone', 'legacy-picker', 'trajectory-zoom', 'button full action-tile code-button',
    'icon-button canvas-tool', 'icon-button canvas-tool selected', 'icon-button port-refresh-btn',
    'icon-button panel-toggle', 'icon-button toast-dismiss', 'text-button task-batch-summary',
    'text-button task-cancel-muted', 'jog up', 'jog down', 'jog left', 'jog right'],
  BatchPanel: ['button batch-item'],
  CanvasEditing: ['icon-button canvas-tool', 'ratio-lock', 'ratio-lock on'],
  WindowControls: ['icon-button window-close'],
  RouteComparison: ['button route-apply-btn'],
  PageNavigation: ['page-trigger'],
  FontRulesPanel: ['font-rule-add-btn', 'font-rule-nav-item', 'icon-button font-rule-delete-btn',
    'icon-button header-ghost font-preview-reset-btn', 'icon-button header-ghost font-preview-retry',
    'icon-button header-ghost font-rule-reset-btn', 'icon-button header-ghost font-rules-close',
    'icon-button header-ghost font-rules-io-btn'],
  InkFontImport: ['button danger ink-stop-cta', 'ink-zoom-value', 'icon-button header-ghost active',
    'ink-step', 'ink-step current', 'ink-step done', 'ink-step current done',
    'ink-char-tile', 'ink-char-tile selected', 'ink-char-tile excluded', 'ink-char-tile confirmed', 'ink-char-tile review'],
  InkFontManager: ['button ink-character-card'],
  InkGlyphEditor: ['button ink-stroke-chip', 'icon-button ink-props-toggle'],
};

// 这些列表的按钮由容器统一设置外观。其余按钮必须自带共享类。
export const buttonGroups = {
  App: 'application-menu recent-projects activity-rail workspace-tabs segmented run-readiness-actions',
  BatchPanel: 'run-readiness', CanvasEditing: 'context-menu', PageNavigation: 'paper-page-list page-add-options',
  PaperBackgroundWizard: 'paper-line-choice', InkFontImport: 'ink-mode-tabs',
};

export const controls = {
  input: ['text-input', 'text-input page-jump-input'],
  DraftNumberInput: ['', 'text-input', 'ink-page-input'],
  textarea: ['text-input', 'text-input font-preview-textarea'],
  select: ['', 'text-input', 'full-select', 'zoom-value', 'text-input font-rule-set-select'],
  option: [''],
  label: ['', 'field', 'field-label', 'paper-field', 'calibration-confirm', 'legacy-weight', 'edit-numeric',
    'edit-numeric angle', 'font-rule-field scalar font-rule-meta-field', 'route-opt-check', 'route-opt-gap',
    'ink-page-check', 'ink-check-all', 'ink-check-all disabled', 'ink-search'],
  fieldset: ['', 'panel-fieldset', 'panel-fieldset layout-page-choices', 'calibration-controls', 'calibration-grid',
    'font-rules-settings', 'ink-editor-fieldset', 'modal-fieldset', 'recovery-lock', 'route-writing-options-bar'],
  details: ['sub-fold', 'sub-fold font-rule-line-fold', 'sub-fold registration-coordinate-details',
    'section section-collapsible', 'workspace-menu application-menu', 'recent-projects', 'parameter-notes'],
  summary: ['', 'section-heading section-summary'],
  form: ['paper-row'],
  dialog: ['font-rules-dialog', 'modal ink-confirm', 'modal inkfont-dialog'],
  progress: ['task-progress-bar', 'task-progress-bar indeterminate'],
};

// 原生复选框仅用于既有的多选列表和线路选项，不作为设置开关。
export const checkboxes = {
  App: { 'legacy-font-row': 1 }, LayoutPagesDialog: { 'calibration-confirm': 1 },
  InkFontImport: { 'ink-page-check': 1, 'ink-check-all': 1 }, RouteComparison: { 'route-opt-check': 2 },
};

// 非按钮上的既有事件用于拖拽、遮罩、事件隔离、画布或表格选择。
export const surfaces = {
  App: 'span.section-aside nav.application-menus div.titlebar-drag div.paper-scroll div.start-action-wrap div.modal-overlay div.legacy-font-row',
  WorkbenchSash: 'div.workbench-sash',
  LayoutPagesDialog: 'div.modal-overlay div.modal',
  useProjectFiles: 'div.modal-overlay',
  CanvasEditing: 'g.canvas-edit-layer g.selection-handles g.selection-handle g.selection-rotate-handle div.context-menu',
  CanvasPointerOverlay: 'div.canvas-pointer-wrapper',
  RegistrationHandles: 'g.registration-handle',
  RouteComparison: 'tr td.sticky-action-col div.route-comparison-canvas',
  FontRulesPanel: 'div.font-preview-paper',
  InkFontImport: 'div.ink-import div.ink-page-card label.ink-page-check div.ink-preview-viewport svg.ink-import-page rect circle',
  InkGlyphEditor: 'rect',
};

// 仅允许已有 CSS 上下文选择器命中控件。此表不授权在 JSX 中使用专用控件。
export const styleScopes = [
  // 窗口、菜单与工作台
  'topbar native-titlebar topbar-actions titlebar-about-popover window-controls statusbar sidebar-close rail-bottom rail-button',
  'left-panel right-panel editor-grid workspace-tab-content action-row action-stack left-action right-action',
  'workbench-sash workbench-sash-left workbench-sash-right workbench-sash-grip workbench-sash-dot dragging workbench-resizing',
  'modal-heading settings-panel sub-fold-body sub-fold-meta above toolbar-tooltip version-pill subtle-pill',
  // 编辑器、校准、任务与线路
  'canvas-bottom canvas-job-progress canvas-reset-btn canvas-reset-icon canvas-title canvas-toolbar canvas-tools',
  'history-tools transform-tools path-edit-toolbar selection-fields selection-inspector selection-properties',
  'view-rotation zoom-control fit-button inline-number number-input path-input field-grid field-note switch',
  'page-navigation page-popover page-view-controls paper-corner-stage paper-workflow pdf-pages bg-status-group',
  'reg-chevron registration-panel reference-details position-details position-card port-row jog-step pen-buttons',
  'batch-assignment batch-panel recover-card recovery-progress connection-badge online small-status job-progress',
  'task-buttons task-fixed task-progress-block task-progress-label task-progress-top',
  'route-comparison-table route-step-controls route-writing-options comparison-explanations comparison-link comparison-source',
  'advanced-trace glyph-extraction threshold-row variant-card editing-on outline-accent preview-badge',
  // 字体规则、字库及导入
  'dual-slider dual-slider-fill dual-slider-thumb dual-slider-track dual-slider-zero dual-slider-high dual-slider-low single-slider',
  'range-row scalar-row font-picker font-preview-zoom font-rule-input-box font-rule-label font-rule-list-item',
  'font-select-row legacy-modal-toolbar customized inherited ink-cal-queue-foot ink-canvas-panel ink-crop-actions',
  'ink-editor ink-empty ink-fit-glyphs ink-footer-progress ink-package-list ink-packages ink-param-section',
  'ink-progress-main ink-progress-meta ink-progress-right ink-progress-stage ink-properties ink-props-head',
  'ink-stage-footer ink-stepper ink-stroke-list ink-tabs ink-zoom-controls',
];
