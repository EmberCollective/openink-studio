import { Crosshair, LoaderCircle, Pause, PenLine, Play, Power, RefreshCw, Unplug } from "lucide-react";

// Keep the label, icon and emphasis together. The caller owns availability
// and dispatch, including every device interlock and calibration check.
const actions = {
  connect: <><Power size={15} />连接设备</>,
  disconnect: <><Unplug size={15} />断开连接</>,
  insertText: <><PenLine size={15} />插入文字到画布</>,
  insertFile: <><RefreshCw size={15} />插入文件到画布</>,
  start: <><Play size={15} fill="currentColor" />开始书写</>,
  pause: <><Pause size={15} fill="currentColor" />暂停书写</>,
  resume: <><Play size={15} fill="currentColor" />继续书写</>,
  calibrate: <><Crosshair size={15} />开始校准</>,
  toSecond: "已对齐第一点，确认并移向第二点",
  toThird: "已对齐第二点，确认并移向第三点",
  finishSecond: "已对齐第二点，完成校准",
  finishThird: "已对齐第三点，完成校准",
};

type Props = {
  action: keyof typeof actions;
  disabled?: boolean;
  busy?: string;
  onClick: () => void;
};

export function WorkbenchAction({ action, disabled, busy, onClick }: Props) {
  const variant = action === "pause" ? "task-pause-btn" : action === "disconnect" ? "" : "primary";
  return (
    <button
      type="button"
      className={`button full workbench-action ${variant}`}
      data-action={action}
      disabled={disabled || !!busy}
      onClick={onClick}
    >
      {busy ? <><LoaderCircle className="spin" size={15} />{busy}</> : actions[action]}
    </button>
  );
}
