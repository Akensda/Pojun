"use client";

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  CircleXIcon,
  InfoIcon,
  TriangleAlertIcon,
  Wrench,
  ZapOffIcon,
} from "lucide-react";

import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import {

  type TerminalNotice,
  localizeAbortShort,
  localizeStage,
  localizeTerminalState,
  parseTerminalNotice,
} from "@/lib/terminal-notice";

// 公开版无 i18n tr 体系：zh fallback 文本直通。
const tr = (key: string, params?: Record<string, unknown>): string => {
  if (!params) return key;
  let out = key;
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{{${k}}}`, String(v));
  }
  return out;
};

const TONES = {
  interrupted: {
    box: "border-warning/40 bg-warning/5",
    icon: "bg-warning/15 text-warning",
    Icon: TriangleAlertIcon,
  },
  budget: {
    box: "border-warning/40 bg-warning/5",
    icon: "bg-warning/15 text-warning",
    Icon: ZapOffIcon,
  },
  "no-summary": {
    box: "border-info/40 bg-info/5",
    icon: "bg-info/15 text-info",
    Icon: InfoIcon,
  },
  error: {
    box: "border-destructive/40 bg-destructive/5",
    icon: "bg-destructive/15 text-destructive",
    Icon: CircleXIcon,
  },
  unknown: {
    box: "border-border bg-muted/30",
    icon: "bg-muted text-muted-foreground",
    Icon: InfoIcon,
  },
} as const;

function noticeTitle(notice: TerminalNotice, isError: boolean): string {
  switch (notice.kind) {
    case "interrupted":
      return tr("运行被中断");
    case "budget":
      return isError ? tr("执行出错") : tr("达到运行预算上限");
    case "no-summary":
      return isError ? tr("执行出错") : tr("运行结束（无文字总结）");
    case "error":
      return tr("执行出错");
    default:
      return isError ? tr("执行出错") : tr("运行结果");
  }
}

function NoticeSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="min-w-0 break-words text-sm">{children}</div>
    </div>
  );
}

// TerminalNoticeCard renders an interrupted/error run detail as a readable card
// instead of raw Markdown text. Structured fields from agent.terminalreason are
// localized; the original Markdown stays available under 「原始详情」.
export function TerminalNoticeCard({ text, isError = false }: { text: string; isError?: boolean }) {
  const [showRaw, setShowRaw] = React.useState(false);
  const notice = React.useMemo(() => parseTerminalNotice(text, { isError }), [text, isError]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 详情文本随 SSE 补全变化时重新收起原始详情
  React.useEffect(() => {
    setShowRaw(false);
  }, [text]);

  if (!notice) return null;
  const tone = TONES[isError && notice.kind !== "interrupted" ? "error" : notice.kind];
  const Icon = tone.Icon;
  const title = noticeTitle(notice, isError);
  const abortShort = localizeAbortShort(notice.abortCode);
  const reasonText = abortShort ?? notice.reasonShort;

  const subtitleParts: string[] = [];
  if (notice.kind === "interrupted") {
    if (reasonText) subtitleParts.push(reasonText);
    if (notice.stage) subtitleParts.push(tr("停在{{stage}}", { stage: localizeStage(notice.stage) }));
  } else if (notice.kind === "budget" || notice.kind === "no-summary") {
    if (notice.terminalState) subtitleParts.push(localizeTerminalState(notice.terminalState));
  }

  const chips: string[] = [];
  if (notice.turns != null) chips.push(tr("{{n}} 轮", { n: notice.turns }));
  if (notice.duration) chips.push(tr("耗时 {{d}}", { d: notice.duration }));
  if (notice.tokens) {
    chips.push(
      tr("输入 {{input}} · 输出 {{output}} · 缓存读 {{read}} · 缓存写 {{write}}", {
        input: notice.tokens.input,
        output: notice.tokens.output,
        read: notice.tokens.cacheRead,
        write: notice.tokens.cacheWrite,
      }),
    );
  }

  const hasStructuredBody =
    notice.abortCode != null ||
    notice.errorText != null ||
    notice.verdict != null ||
    notice.partialOutput != null ||
    notice.toolInFlight != null ||
    notice.lastTool != null ||
    notice.noToolCalls ||
    notice.extraFields.length > 0;

  return (
    <div className={`min-w-0 max-w-full break-words rounded-lg border px-3 py-2.5 ${tone.box}`}>
      <div className="flex min-w-0 items-start gap-2">
        <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${tone.icon}`}>
          <Icon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-sm">{title}</span>
            {subtitleParts.length > 0 && (
              <span className="min-w-0 break-words text-muted-foreground text-xs">
                {subtitleParts.join(" · ")}
              </span>
            )}
          </div>
          {chips.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {chips.map((c) => (
                <Badge key={c} variant="outline" className="max-w-full truncate font-normal text-[10px]">
                  {c}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </div>

      {hasStructuredBody && (
        <div className="mt-2.5 flex min-w-0 flex-col gap-2 border-t pt-2.5">
          {(notice.abortCode || notice.abortReason) && (
            <NoticeSection label={tr("中断原因")}>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {notice.abortCode && (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {notice.abortCode}
                  </Badge>
                )}
                <span className="min-w-0 break-words text-xs">{abortShort ?? notice.reasonShort ?? notice.abortReason}</span>
              </div>
            </NoticeSection>
          )}

          {notice.errorText != null && (
            <NoticeSection label={tr("底层错误")}>
              <pre className="max-h-48 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-md border bg-background/70 p-2 font-mono text-xs leading-relaxed">
                {notice.errorText}
              </pre>
            </NoticeSection>
          )}

          {notice.verdict && (
            <p className="break-words text-muted-foreground text-xs leading-relaxed">{notice.verdict}</p>
          )}

          {notice.toolInFlight && (
            <NoticeSection label={tr("中断时正在执行的工具")}>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="font-mono font-medium text-xs">{notice.toolInFlight.name}</span>
                {notice.toolInFlight.duration && (
                  <span className="text-muted-foreground text-xs">
                    {tr("已运行 {{d}}", { d: notice.toolInFlight.duration })}
                  </span>
                )}
                {notice.toolInFlight.returned === false && (
                  <Badge variant="outline" className="border-warning/40 text-warning text-[10px]">
                    {tr("未返回结果")}
                  </Badge>
                )}
              </div>
              {notice.toolInFlight.input && (
                <pre className="mt-1 max-h-48 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-md border bg-background/70 p-2 font-mono text-[11px] leading-relaxed">
                  {notice.toolInFlight.input}
                </pre>
              )}
            </NoticeSection>
          )}

          {notice.lastTool && (
            <NoticeSection label={tr("中断前最后一个工具")}>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="font-mono font-medium text-xs">{notice.lastTool.name}</span>
                {notice.lastTool.duration && (
                  <span className="text-muted-foreground text-xs">
                    {tr("已运行 {{d}}", { d: notice.lastTool.duration })}
                  </span>
                )}
                {notice.lastTool.returned === true && (
                  <Badge variant="outline" className="text-[10px]">
                    {tr("已正常返回")}
                  </Badge>
                )}
              </div>
            </NoticeSection>
          )}

          {notice.noToolCalls && <p className="text-muted-foreground text-xs">{tr("本次运行还没有发出工具调用就结束了")}</p>}

          {notice.partialOutput && (
            <NoticeSection label={tr("取消前已生成的部分输出")}>
              <div className="min-w-0 rounded-md border bg-background/70 p-2.5">
                <Markdown text={notice.partialOutput} />
              </div>
            </NoticeSection>
          )}

          {notice.extraFields.map((f, i) => (
            <NoticeSection key={`${f.label}-${i}`} label={tr(f.label)}>
              <Markdown text={f.value} />
            </NoticeSection>
          ))}
        </div>
      )}

      {notice.kind === "error" && !notice.hasDetails && (
        <div className="mt-2 min-w-0 break-words border-t pt-2 text-sm">
          <Markdown text={notice.raw} />
        </div>
      )}

      <div className="mt-2">
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          aria-expanded={showRaw}
          className="flex items-center gap-1 text-muted-foreground text-xs transition-colors hover:text-foreground"
        >
          {showRaw ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          {showRaw ? tr("收起原始详情") : tr("查看原始详情")}
        </button>
        {showRaw && (
          <div className="mt-1.5 min-w-0 rounded-md border bg-background/70 p-2.5">
            <Markdown text={notice.raw} />
          </div>
        )}
      </div>
    </div>
  );
}
