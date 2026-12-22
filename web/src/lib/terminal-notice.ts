

// 公开版无 i18n tr 体系：zh fallback 文本直通（这些 key 本身就是中文文案）。
const tr = (s: string): string => s;
// 解析 agent.terminalreason 写入活动 detail 的中断/错误 Markdown（存量与新增通用）。
// 不修改存储格式；解析失败的字段一律保留在 raw 原文中供 Markdown 渲染。

export type TerminalNoticeKind = "interrupted" | "budget" | "no-summary" | "error" | "unknown";
export type TerminalStage = "streaming" | "tools" | "general";

export interface TerminalNotice {
  kind: TerminalNoticeKind;
  raw: string;
  summary: string;
  stage?: TerminalStage;
  turns?: number;
  duration?: string;
  reasonShort?: string;
  abortCode?: string;
  abortReason?: string;
  terminalState?: string;
  terminalHint?: string;
  errorText?: string;
  verdict?: string;
  partialOutput?: string;
  tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  toolInFlight?: { name: string; duration?: string; returned?: boolean; input?: string };
  lastTool?: { name: string; duration?: string; returned?: boolean };
  noToolCalls?: boolean;
  extraFields: { label: string; value: string }[];
  hasDetails: boolean;
}

const RE_INTERRUPTED_SUMMARY = /^（运行被中断：(.*?)；停在(.*?)(?:，已运行\s*([\s\S]*?))?，未完成）$/;
const RE_BUDGET_SUMMARY = /^（达到运行预算上限\(([^)]*)\)/;
const RE_NOSUMMARY_SUMMARY = /^（无文字总结，终态 ([^：:]+)[：:]\s*([\s\S]*)）$/;
const RE_BULLET = /^- \*\*(.+?)\*\*(.*)$/;

const KNOWN_FIELD_PREFIXES = [
  "- **终态**",
  "- **中断原因**",
  "- **底层错误**",
  "- **判定**",
  "- **取消前已生成的部分输出**",
  "- **已执行**",
  "- **本次运行耗时**",
  "- **累计 token**",
  "- **工具调用**",
  "- **中断时正在执行的工具**",
  "- **中断前最后一个工具**",
];

function isKnownFieldLine(line: string): boolean {
  const trimmed = line.trimStart();
  return KNOWN_FIELD_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

function stageFromText(stage: string): TerminalStage {
  if (stage.includes("模型输出")) return "streaming";
  if (stage.includes("工具执行")) return "tools";
  return "general";
}

function parseProgress(progress: string | undefined): { turns?: number; duration?: string } {
  if (!progress) return {};
  const m = progress.match(/^(\d+)\s*轮(?:\s*\/\s*(.+))?$/);
  if (m) return { turns: Number(m[1]), duration: m[2]?.trim() || undefined };
  const turns = progress.match(/(\d+)\s*轮/);
  if (turns) {
    const rest = progress.replace(turns[0], "").replace(/^\s*\/?\s*/, "").trim();
    return { turns: Number(turns[1]), duration: rest || undefined };
  }
  return { duration: progress.trim() || undefined };
}

function parseToolMeta(meta: string | undefined): { duration?: string; returned?: boolean } {
  if (!meta) return {};
  const d = meta.match(/已运行\s*([^，）]+)/);
  const returned = meta.includes("已正常返回") ? true : meta.includes("未返回结果") ? false : undefined;
  return { duration: d?.[1]?.trim(), returned };
}

function collectFence(lines: string[], startIndex: number): { text?: string; next: number } {
  let i = startIndex;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i >= lines.length) return { next: startIndex };
  const first = lines[i].trimStart();
  if (!first.startsWith("```")) return { next: startIndex };
  i++;
  const body: string[] = [];
  while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
    const line = lines[i];
    body.push(line.startsWith("  ") ? line.slice(2) : line);
    i++;
  }
  if (i < lines.length) i++; // closing fence
  return { text: body.join("\n").trim(), next: i };
}

export function parseTerminalNotice(text: string, opts?: { isError?: boolean }): TerminalNotice | null {
  const raw = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (!raw) return null;
  const lines = raw.split("\n");
  const summary = (lines[0] ?? "").trim();
  const notice: TerminalNotice = {
    kind: "unknown",
    raw,
    summary,
    extraFields: [],
    hasDetails: false,
  };

  if (summary.startsWith("（运行被中断：")) {
    notice.kind = "interrupted";
    const m = summary.match(RE_INTERRUPTED_SUMMARY);
    if (m) {
      notice.reasonShort = m[1]?.trim();
      notice.stage = stageFromText(m[2] ?? "");
      const progress = parseProgress(m[3]);
      notice.turns = progress.turns;
      notice.duration = progress.duration;
    }
  } else if (RE_BUDGET_SUMMARY.test(summary)) {
    notice.kind = "budget";
    const m = summary.match(RE_BUDGET_SUMMARY);
    notice.terminalState = m?.[1]?.trim();
    const prog = summary.match(/已运行\s*([^；）]+)/);
    const progress = parseProgress(prog?.[1]);
    notice.turns = progress.turns;
    notice.duration = progress.duration;
  } else if (RE_NOSUMMARY_SUMMARY.test(summary)) {
    notice.kind = "no-summary";
    const m = summary.match(RE_NOSUMMARY_SUMMARY);
    notice.terminalState = m?.[1]?.trim();
    notice.terminalHint = m?.[2]?.trim();
  } else if (opts?.isError) {
    notice.kind = "error";
  }

  let i = 1;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
      continue;
    }

    if (isKnownFieldLine(line)) {
      const m = line.match(RE_BULLET);
      const label = m?.[1]?.trim() ?? "";
      const tail = m?.[2] ?? "";
      notice.hasDetails = true;

      if (label === "终态") {
        const tm = tail.match(/^:\s*`([^`]+)`\s*(?:-\s*(.*))?$/);
        if (tm) {
          notice.terminalState = tm[1].trim();
          notice.terminalHint = tm[2]?.trim() || undefined;
        } else {
          notice.extraFields.push({ label, value: tail.replace(/^:\s*/, "") });
        }
        i++;
        continue;
      }
      if (label === "中断原因") {
        const am = tail.match(/^(?:\s*\(`([^`]+)`\))?\s*:\s*(.*)$/);
        if (am) {
          notice.abortCode = am[1]?.trim() || undefined;
          notice.abortReason = am[2]?.trim() || undefined;
        } else {
          notice.abortReason = tail.replace(/^:\s*/, "");
        }
        i++;
        continue;
      }
      if (label === "底层错误") {
        notice.errorText = tail.replace(/^:\s*/, "").trim().replace(/^`([\s\S]*)`$/, "$1");
        i++;
        continue;
      }
      if (label === "判定") {
        notice.verdict = tail.replace(/^:\s*/, "").trim();
        i++;
        continue;
      }
      if (label === "取消前已生成的部分输出") {
        const body: string[] = [];
        const inline = tail.replace(/^:\s*/, "");
        if (inline) body.push(inline);
        i++;
        while (i < lines.length && !isKnownFieldLine(lines[i])) {
          body.push(lines[i]);
          i++;
        }
        const out = body.join("\n").trim();
        if (out) notice.partialOutput = out;
        continue;
      }
      if (label === "已执行") {
        const tm = tail.match(/^:\s*(\d+)/);
        if (tm) notice.turns = Number(tm[1]);
        i++;
        continue;
      }
      if (label === "本次运行耗时") {
        notice.duration = tail.replace(/^:\s*/, "").trim() || undefined;
        i++;
        continue;
      }
      if (label === "累计 token") {
        const tm = tail.match(/输入\s*(\d+)\s*\/\s*输出\s*(\d+)\s*\/\s*缓存读\s*(\d+)\s*\/\s*缓存写\s*(\d+)/);
        if (tm) {
          notice.tokens = {
            input: Number(tm[1]),
            output: Number(tm[2]),
            cacheRead: Number(tm[3]),
            cacheWrite: Number(tm[4]),
          };
        }
        i++;
        continue;
      }
      if (label === "工具调用") {
        notice.noToolCalls = true;
        i++;
        continue;
      }
      if (label === "中断时正在执行的工具") {
        const tm = tail.match(/^:\s*`([^`]+)`(.*)$/);
        if (tm) {
          const meta = parseToolMeta(tm[2]);
          const fence = collectFence(lines, i + 1);
          notice.toolInFlight = { name: tm[1].trim(), duration: meta.duration, returned: meta.returned, input: fence.text };
          i = Math.max(i + 1, fence.next);
        } else {
          notice.extraFields.push({ label, value: tail.replace(/^:\s*/, "") });
          i++;
        }
        continue;
      }
      if (label === "中断前最后一个工具") {
        const tm = tail.match(/^:\s*`([^`]+)`(.*)$/);
        if (tm) {
          const meta = parseToolMeta(tm[2]);
          notice.lastTool = { name: tm[1].trim(), duration: meta.duration, returned: meta.returned };
        } else {
          notice.extraFields.push({ label, value: tail.replace(/^:\s*/, "") });
        }
        i++;
        continue;
      }
    }

    // 未映射的 - **字段**: 值（保持原文）
    const um = line.match(/^- \*\*(.+?)\*\*:\s*(.*)$/);
    if (um) {
      notice.extraFields.push({ label: um[1].trim(), value: um[2].trim() });
      notice.hasDetails = true;
    }
    i++;
  }

  if (notice.kind === "error" && notice.errorText == null && !notice.hasDetails) {
    notice.errorText = raw;
  }
  return notice;
}

export function looksLikeTerminalNotice(text: string): boolean {
  const t = (text ?? "").trim();
  return (
    t.startsWith("（运行被中断：") ||
    t.startsWith("（达到运行预算上限(") ||
    t.startsWith("（无文字总结，终态 ") ||
    t.includes("- **中断原因**")
  );
}

// ---- 本地化标签（未知 code 原样返回） ----------------------------------------

export function localizeStage(stage?: TerminalStage): string {
  switch (stage) {
    case "streaming":
      return tr("模型输出阶段");
    case "tools":
      return tr("工具执行阶段");
    case "general":
      return tr("执行过程中");
    default:
      return "";
  }
}

export function localizeAbortShort(code?: string): string | undefined {
  switch (code) {
    case "paused_by_user":
      return tr("用户暂停了任务");
    case "paused_by_orchestrator":
      return tr("编排 Agent 暂停了任务");
    case "paused_egress_unreachable":
      return tr("目标连续不可达，平台自动暂停");
    case "task_deleted":
      return tr("任务被删除");
    case "paused_on_reload":
      return tr("后端恢复了任务的暂停状态");
    case "goal_met":
      return tr("规划者判定任务目标已达成");
    case "settle_drain_timeout":
      return tr("任务超时收尾的等待时间已用尽");
    case "idle_stop":
      return tr("无增量自动收场");
    case "intent_lease":
      return tr("意图租约到期");
    case "killed_by_planner":
      return tr("规划者终止了这条意图");
    case "work_paused_by_user":
      return tr("用户暂停了这条 Worker 意图");
    case "work_cancelled_by_user":
      return tr("用户删除了这条 Worker 意图");
    case "work_finished":
      return tr("Worker 已正常结束");
    case "paused_race_guard":
      return tr("任务暂停期间拒绝启动新运行");
    case "chat_stopped_by_user":
      return tr("用户停止了本轮对话");
    case "chat_paused_with_task":
      return tr("任务暂停并中止了主 Agent 对话");
    case "chat_turn_finished":
      return tr("本轮对话已正常结束");
    case "shutdown":
      return tr("后端进程正在关闭");
    case "run_hard_timeout":
      return tr("单次运行的硬超时兜底已触发");
    case "deadline_exceeded":
      return tr("上游 context 到达 deadline");
    case "canceled_no_cause":
      return tr("取消方未附加具名原因");
    default:
      return undefined;
  }
}

export function localizeTerminalState(state?: string): string {
  const key = (state ?? "").trim().toLowerCase();
  switch (key) {
    case "completed":
      return tr("模型正常结束");
    case "max_turns":
      return tr("达到步数上限");
    case "timeout":
      return tr("达到单次运行时间上限");
    case "model_error":
      return tr("模型调用失败");
    case "blocking_limit":
      return tr("上下文达到硬上限");
    case "prompt_too_long":
      return tr("提示词过长");
    case "image_error":
      return tr("模型不支持图片");
    case "stop_hook_prevented":
      return tr("Stop 钩子阻止结束");
    case "hook_stopped":
      return tr("钩子主动停止");
    case "aborted_streaming":
      return tr("模型输出阶段被取消");
    case "aborted_tools":
      return tr("工具执行阶段被取消");
    case "context_canceled":
      return tr("运行上下文已取消");
    default:
      return state ? state : tr("未知终态");
  }
}
