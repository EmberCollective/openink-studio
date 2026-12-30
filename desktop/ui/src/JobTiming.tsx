import { useEffect, useState } from "react";
import { elapsedSeconds, remainingSeconds, type JobTimingState } from "./jobTimingModel";
function duration(seconds: number | null) {
  if (seconds === null) return "—";
  const rounded = Math.ceil(Math.max(0, seconds));
  return rounded >= 60 ? `${Math.floor(rounded / 60)} 分 ${rounded % 60} 秒` : `${rounded} 秒`;
}
export function JobTiming({ state }: { state: JobTimingState }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (state.phase !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.phase, state.epoch]);
  if (state.phase === "idle") return null;
  const elapsed = elapsedSeconds(state, now), remaining = remainingSeconds(state, now);
  const waiting = state.phase === "running" && (state.ackedAll || remaining === 0);
  return <div
    className="job-timing job-timing-inline"
    aria-label="任务时间估算"
    title="匀速估算，不含加减速和通信等待；已用时间暂停时冻结。"
  >
    <span className="job-timing-metric">预计总耗时 <strong>{duration(state.totalSeconds)}</strong></span>
    <span className="job-timing-sep">·</span>
    <span className="job-timing-metric">已用 <strong>{duration(elapsed)}</strong></span>
    <span className="job-timing-sep">·</span>
    <span className="job-timing-metric">预计剩余 <strong>{state.phase === "cancelled" ? "已取消" : duration(remaining)}</strong></span>
    <span className="job-timing-sep">·</span>
    <span className="job-timing-status" role="status">{state.phase === "pending" ? "等待任务开始" : state.phase === "paused" ? "已暂停" : state.phase === "completed" ? "设备已完成" : state.phase === "cancelled" ? "已取消" : waiting ? "等待设备完成" : "正在书写"}</span>
  </div>;
}
