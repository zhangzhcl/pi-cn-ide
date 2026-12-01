import {
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

export type RightPanelTab = "monitor" | "git" | "logs";

export interface TokenMetrics {
  contextUsed: number;
  contextTotal: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  tokensPerSec: number;
}

export interface McpServiceInfo {
  name: string;
  status: "connected" | "disconnected";
}

export interface RightPanelOptions {
  width?: number;
  height?: number;
  onRequestRender: () => void;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  gray: "\x1b[90m",
  bgActiveTab: "\x1b[48;5;238m",
};

function padRightVisible(text: string, targetWidth: number): string {
  const truncated = truncateToWidth(text, targetWidth);
  const w = visibleWidth(truncated);
  return w < targetWidth ? truncated + " ".repeat(targetWidth - w) : truncated;
}

function formatK(num: number): string {
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function renderProgressBar(ratio: number, barWidth: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * barWidth);
  const empty = Math.max(0, barWidth - filled);
  return `${ANSI.cyan}${"█".repeat(filled)}${ANSI.gray}${"░".repeat(empty)}${ANSI.reset}`;
}

export class RightPanelComponent implements Component {
  private width: number;
  private height: number;
  private activeTab: RightPanelTab = "monitor";
  private onRequestRender: () => void;

  private metrics: TokenMetrics = {
    contextUsed: 14200,
    contextTotal: 200000,
    totalTokens: 11400,
    inputTokens: 2800,
    outputTokens: 8600,
    cacheHitRate: 82,
    tokensPerSec: 68.4,
  };

  private mcpServices: McpServiceInfo[] = [
    { name: "mcp-postgres", status: "connected" },
  ];

  private logs: string[] = ["工作台初始化完成"];

  constructor(options: RightPanelOptions) {
    this.width = options.width ?? 32;
    this.height = options.height ?? 24;
    this.onRequestRender = options.onRequestRender;
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(24, width);
    this.height = Math.max(10, height);
  }

  public setTab(tab: RightPanelTab): void {
    this.activeTab = tab;
    this.onRequestRender();
  }

  public updateMetrics(partial: Partial<TokenMetrics>): void {
    this.metrics = { ...this.metrics, ...partial };
    this.onRequestRender();
  }

  public setMcpServices(services: McpServiceInfo[]): void {
    this.mcpServices = services;
    this.onRequestRender();
  }

  public appendLog(message: string): void {
    this.logs.push(message);
    if (this.logs.length > 50) this.logs.shift();
    this.onRequestRender();
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "press" || event.button !== "left") return undefined;
    // 底部标签栏位于倒数第 2 行（height - 2）
    if (event.y === this.height - 2) {
      const third = Math.floor(this.width / 3);
      if (event.x < third) {
        this.setTab("monitor");
      } else if (event.x < third * 2) {
        this.setTab("git");
      } else {
        this.setTab("logs");
      }
      return { handled: true };
    }
    return undefined;
  }

  public invalidate(): void {
    // 无需额外缓存清理
  }

  public render(width: number): string[] {
    const w = Math.max(24, width || this.width);
    const innerW = w - 2;
    const innerH = Math.max(8, this.height - 2);
    const lines: string[] = [];

    const title = " 📊 会话与 Token 监控 ";
    const pct = " 25% ";
    const dashCount = Math.max(1, innerW - visibleWidth(title) - visibleWidth(pct));
    lines.push(
      `${ANSI.gray}┌${ANSI.reset}${ANSI.bold}${title}${ANSI.reset}${ANSI.gray}${"─".repeat(dashCount)}${pct}┐${ANSI.reset}`,
    );

    const bodyLines: string[] = [];
    if (this.activeTab === "monitor") {
      const ctxRatio =
        this.metrics.contextTotal > 0
          ? this.metrics.contextUsed / this.metrics.contextTotal
          : 0;
      const ctxPct = `${Math.round(ctxRatio * 100)}%`;

      bodyLines.push(`上下文占用`);
      bodyLines.push(`${renderProgressBar(ctxRatio, Math.max(8, innerW - 6))} ${ctxPct}`);
      bodyLines.push(`总 Token   ${formatK(this.metrics.totalTokens).padStart(innerW - 11, " ")}`);
      bodyLines.push(`输入       ${formatK(this.metrics.inputTokens).padStart(innerW - 11, " ")}`);
      bodyLines.push(`输出       ${formatK(this.metrics.outputTokens).padStart(innerW - 11, " ")}`);
      bodyLines.push(`缓存命中   ${`${this.metrics.cacheHitRate}%`.padStart(innerW - 11, " ")}`);
      bodyLines.push(
        `生成速度   ${`${this.metrics.tokensPerSec.toFixed(1)} tok/s`.padStart(innerW - 11, " ")}`,
      );
      bodyLines.push(`${ANSI.gray}${"─".repeat(innerW)}${ANSI.reset}`);
      bodyLines.push(`${ANSI.bold}🔌 插件 / MCP 服务${ANSI.reset}`);
      for (const svc of this.mcpServices) {
        const statusText =
          svc.status === "connected"
            ? `${ANSI.green}(已动态连接)${ANSI.reset}`
            : `${ANSI.yellow}(未连接)${ANSI.reset}`;
        bodyLines.push(`${ANSI.cyan}${svc.name}${ANSI.reset} ${statusText}`);
      }
    } else if (this.activeTab === "git") {
      bodyLines.push(`${ANSI.bold}🌿 Git 状态概览${ANSI.reset}`);
      bodyLines.push(`分支: main*`);
      bodyLines.push(`工作区已同步`);
    } else {
      bodyLines.push(`${ANSI.bold}📜 运行日志${ANSI.reset}`);
      for (const log of this.logs.slice(-Math.max(1, innerH - 3))) {
        bodyLines.push(`${ANSI.dim}• ${log}${ANSI.reset}`);
      }
    }

    // 预留最后 1 行给底部视图切换条
    const contentRows = Math.max(1, innerH - 1);
    for (let i = 0; i < contentRows; i++) {
      const row = bodyLines[i] ?? "";
      lines.push(
        `${ANSI.gray}│${ANSI.reset}${padRightVisible(row, innerW)}${ANSI.gray}│${ANSI.reset}`,
      );
    }

    const t1 = this.activeTab === "monitor" ? `${ANSI.bgActiveTab}[1:监控]${ANSI.reset}` : `[1:监控]`;
    const t2 = this.activeTab === "git" ? `${ANSI.bgActiveTab}[2:Git]${ANSI.reset}` : `[2:Git]`;
    const t3 = this.activeTab === "logs" ? `${ANSI.bgActiveTab}[3:日志]${ANSI.reset}` : `[3:日志]`;
    const tabBar = ` ${t1} ${t2} ${t3}`;
    lines.push(
      `${ANSI.gray}│${ANSI.reset}${padRightVisible(tabBar, innerW)}${ANSI.gray}│${ANSI.reset}`,
    );

    lines.push(`${ANSI.gray}└${"─".repeat(innerW)}┘${ANSI.reset}`);
    return lines;
  }
}
