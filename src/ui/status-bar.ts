import { type Component, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export interface StatusBarState {
  modelName: string;
  thinkingLevel: string;
  gitBranch: string;
  contextUsed: number;
  contextTotal: number;
  costUsd: number;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  bgModel: "\x1b[48;5;153m\x1b[30m",
  bgThinking: "\x1b[48;5;203m\x1b[30m",
  bgGit: "\x1b[48;5;114m\x1b[30m",
  bgInfo: "\x1b[48;5;236m\x1b[97m",
};

function formatK(num: number): string {
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

export class StatusBarComponent implements Component {
  private state: StatusBarState = {
    modelName: "claude-sonnet-4-6",
    thinkingLevel: "高",
    gitBranch: "main*",
    contextUsed: 14200,
    contextTotal: 200000,
    costUsd: 0.04,
  };

  public update(partial: Partial<StatusBarState>): void {
    this.state = { ...this.state, ...partial };
  }

  public invalidate(): void {
    // 无需缓存清理
  }

  public render(width: number): string[] {
    const w = Math.max(20, width);
    const segModel = `${ANSI.bgModel}${ANSI.bold} ${this.state.modelName} ${ANSI.reset}`;
    const segThinking = `${ANSI.bgThinking} 思考深度: ${this.state.thinkingLevel} ${ANSI.reset}`;
    const segGit = `${ANSI.bgGit} 🌿 ${this.state.gitBranch} ${ANSI.reset}`;
    const segTokens = `${ANSI.bgInfo} ${formatK(this.state.contextUsed)} / ${formatK(this.state.contextTotal)} tokens │ $${this.state.costUsd.toFixed(2)} ${ANSI.reset}`;

    const full = `${segModel}${segThinking}${segGit}${segTokens}`;
    const truncated = truncateToWidth(full, w);
    const vis = visibleWidth(truncated);
    const pad = vis < w ? `${ANSI.bgInfo}${" ".repeat(w - vis)}${ANSI.reset}` : "";
    return [truncated + pad];
  }
}
