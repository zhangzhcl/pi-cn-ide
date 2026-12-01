import {
  type Component,
  CURSOR_MARKER,
  type Focusable,
  matchesKey,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { WorkspaceManager } from "../workspace.js";
import { FileModalComponent } from "./file-modal.js";
import { FileTreeComponent } from "./file-tree.js";
import { RightPanelComponent } from "./right-panel.js";
import { StatusBarComponent } from "./status-bar.js";

export interface IdeLayoutOptions {
  workspace: WorkspaceManager;
  onRequestRender: () => void;
  onSendPrompt?: (text: string) => void;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
  yellow: "\x1b[33m",
};

function padRightVisible(text: string, targetWidth: number): string {
  const truncated = truncateToWidth(text, targetWidth);
  const w = visibleWidth(truncated);
  return w < targetWidth ? truncated + " ".repeat(targetWidth - w) : truncated;
}

export class IdeLayoutComponent implements Component, Focusable {
  public focused = true;

  private readonly leftWidth = 28;
  private readonly rightWidth = 32;
  private totalHeight = 28;

  private workspace: WorkspaceManager;
  private onRequestRender: () => void;
  private onSendPrompt?: (text: string) => void;

  public readonly fileTree: FileTreeComponent;
  public readonly rightPanel: RightPanelComponent;
  public readonly statusBar: StatusBarComponent;
  public readonly fileModal: FileModalComponent;

  private chatMessages: string[] = [
    "欢迎使用 Pi 中文三栏终端 IDE 工作台。",
    "提示：左侧可浏览并点击打开文件，按 Alt+W 可确认切换检测到的外部工作区。",
  ];
  private inputBuffer = "";

  constructor(options: IdeLayoutOptions) {
    this.workspace = options.workspace;
    this.onRequestRender = options.onRequestRender;
    this.onSendPrompt = options.onSendPrompt;

    this.fileModal = new FileModalComponent({
      onClose: () => {
        this.focused = true;
      },
      onSaved: (filePath) => {
        this.rightPanel.appendLog(`已保存: ${filePath}`);
        this.fileTree.refresh();
      },
      onRequestRender: this.onRequestRender,
    });

    this.fileTree = new FileTreeComponent({
      width: this.leftWidth,
      height: this.totalHeight,
      workspace: this.workspace,
      onOpenFile: (filePath) => {
        this.fileModal.openFile(filePath);
      },
      onRequestRender: this.onRequestRender,
    });

    this.rightPanel = new RightPanelComponent({
      width: this.rightWidth,
      height: this.totalHeight,
      onRequestRender: this.onRequestRender,
    });

    this.statusBar = new StatusBarComponent();
  }

  public setHeight(height: number): void {
    this.totalHeight = Math.max(12, height);
    this.fileTree.setSize(this.leftWidth, this.totalHeight);
    this.rightPanel.setSize(this.rightWidth, this.totalHeight);
  }

  public appendChatMessage(line: string): void {
    this.chatMessages.push(line);
    if (this.chatMessages.length > 200) this.chatMessages.shift();
    this.onRequestRender();
  }

  private streamingStartIndex = -1;

  public setStreamingAssistantMessage(text: string): void {
    const lines = text.split(/\r?\n/);
    if (this.streamingStartIndex === -1) {
      this.streamingStartIndex = this.chatMessages.length;
    } else {
      this.chatMessages.splice(this.streamingStartIndex);
    }
    for (const l of lines) {
      this.chatMessages.push(l);
    }
    this.onRequestRender();
  }

  public finishStreamingAssistantMessage(): void {
    this.streamingStartIndex = -1;
  }

  public handleInput(data: string): void {
    // 浮窗打开时优先将键盘焦点交给浮窗
    if (this.fileModal.getIsOpen()) {
      this.fileModal.handleInput(data);
      return;
    }

    if (matchesKey(data, "alt+w")) {
      const res = this.workspace.confirmPendingWorkspace();
      if (res?.ok) {
        this.rightPanel.appendLog(`已切换工作区: ${res.path}`);
      }
      return;
    }

    if (data === "1") {
      this.rightPanel.setTab("monitor");
      return;
    }
    if (data === "2") {
      this.rightPanel.setTab("git");
      return;
    }
    if (data === "3") {
      this.rightPanel.setTab("logs");
      return;
    }

    if (matchesKey(data, "enter") || matchesKey(data, "return")) {
      const text = this.inputBuffer.trim();
      if (text) {
        this.appendChatMessage(`> ${text}`);
        this.inputBuffer = "";
        this.onSendPrompt?.(text);
      }
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "backspace")) {
      this.inputBuffer = this.inputBuffer.slice(0, -1);
      this.onRequestRender();
      return;
    }

    if (data.length > 0 && !data.startsWith("\x1b")) {
      this.inputBuffer += data;
      this.onRequestRender();
    }
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.x < this.leftWidth) {
      return this.fileTree.handleMouse(event);
    }

    const terminalWidth = process.stdout.columns || 120;
    const rightStart = Math.max(this.leftWidth + 20, terminalWidth - this.rightWidth);
    if (event.x >= rightStart) {
      return this.rightPanel.handleMouse({
        ...event,
        x: event.x - rightStart,
      });
    }

    if (this.fileModal.getIsOpen()) {
      return { handled: true };
    }

    return undefined;
  }

  public invalidate(): void {
    this.fileTree.invalidate();
    this.rightPanel.invalidate();
    this.statusBar.invalidate();
    this.fileModal.invalidate();
  }

  private renderCenterPanel(width: number, height: number): string[] {
    const w = Math.max(24, width);
    const innerW = w - 2;
    const lines: string[] = [];

    const title = " Pi 主对话区 ";
    const pct = " 53% ";
    const dashCount = Math.max(1, innerW - visibleWidth(title) - visibleWidth(pct));
    lines.push(
      `${ANSI.gray}┌${ANSI.reset}${ANSI.bold}${title}${ANSI.reset}${ANSI.gray}${"─".repeat(dashCount)}${pct}┐${ANSI.reset}`,
    );

    // 预留：顶部边框(1) + 输入框(3) + 状态条(1) + 底部边框(1) = 6
    const chatRows = Math.max(2, height - 6);
    const wrappedLines: string[] = [];
    for (const msg of this.chatMessages) {
      const parts = wrapTextWithAnsi(msg, innerW);
      if (parts.length === 0) {
        wrappedLines.push("");
      } else {
        wrappedLines.push(...parts);
      }
    }
    const visibleMsgs = wrappedLines.slice(-chatRows);
    for (let i = 0; i < chatRows; i++) {
      const msg = visibleMsgs[i] ?? "";
      lines.push(
        `${ANSI.gray}│${ANSI.reset}${padRightVisible(msg, innerW)}${ANSI.gray}│${ANSI.reset}`,
      );
    }

    // 输入框（同时输出视觉反色光标块 + CURSOR_MARKER，确保肉眼可见且输入法候选框紧跟）
    lines.push(`${ANSI.gray}├${"─".repeat(innerW)}┤${ANSI.reset}`);
    const isInputFocused = this.focused && !this.fileModal.getIsOpen();
    const visualCursor = isInputFocused ? "\x1b[7m \x1b[0m" : "";
    const imeMarker = isInputFocused ? CURSOR_MARKER : "";
    const rawPrompt = this.inputBuffer
      ? `${ANSI.cyan}> ${ANSI.reset}${this.inputBuffer}`
      : `${ANSI.gray}> 问 Pi 任何问题...${ANSI.reset}`;
    const truncatedPrompt = truncateToWidth(rawPrompt, Math.max(1, innerW - 2));
    const promptVisW = visibleWidth(truncatedPrompt) + (isInputFocused ? 1 : 0);
    const promptPad = promptVisW < innerW ? " ".repeat(innerW - promptVisW) : "";
    lines.push(
      `${ANSI.gray}│${ANSI.reset}${truncatedPrompt}${imeMarker}${visualCursor}${promptPad}${ANSI.gray}│${ANSI.reset}`,
    );
    lines.push(`${ANSI.gray}├${"─".repeat(innerW)}┤${ANSI.reset}`);

    // 底部中文 Powerline 状态条
    const statusLine = this.statusBar.render(innerW)[0] ?? "";
    lines.push(
      `${ANSI.gray}│${ANSI.reset}${padRightVisible(statusLine, innerW)}${ANSI.gray}│${ANSI.reset}`,
    );

    lines.push(`${ANSI.gray}└${"─".repeat(innerW)}┘${ANSI.reset}`);
    return lines;
  }

  public render(width: number): string[] {
    const totalW = Math.max(80, width);
    const centerW = Math.max(24, totalW - this.leftWidth - this.rightWidth);
    const h = this.totalHeight;

    this.fileTree.setSize(this.leftWidth, h);
    this.rightPanel.setSize(this.rightWidth, h);

    const leftLines = this.fileTree.render(this.leftWidth);
    const centerLines = this.renderCenterPanel(centerW, h);
    const rightLines = this.rightPanel.render(this.rightWidth);

    // 若代码浮窗打开，直接在中间栏居中替换对应行，保证等高等宽且不黑屏
    if (this.fileModal.getIsOpen()) {
      const modalW = Math.max(30, centerW - 4);
      this.fileModal.setHeight(Math.max(18, Math.floor(h * 0.65)));
      const modalLines = this.fileModal.render(modalW);
      const startRow = Math.max(1, Math.floor((h - modalLines.length) / 2));
      const padLeft = Math.max(0, Math.floor((centerW - 2 - modalW) / 2));
      const padRight = Math.max(0, centerW - 2 - modalW - padLeft);

      for (let i = 0; i < modalLines.length; i++) {
        const targetRow = startRow + i;
        if (targetRow >= 1 && targetRow < centerLines.length - 4) {
          const inner = `${" ".repeat(padLeft)}${padRightVisible(modalLines[i], modalW)}${" ".repeat(padRight)}`;
          centerLines[targetRow] = `${ANSI.gray}│${ANSI.reset}${inner}${ANSI.gray}│${ANSI.reset}`;
        }
      }
    }

    const composed: string[] = [];
    for (let i = 0; i < h; i++) {
      const l = padRightVisible(leftLines[i] ?? "", this.leftWidth);
      const c = padRightVisible(centerLines[i] ?? "", centerW);
      const r = padRightVisible(rightLines[i] ?? "", this.rightWidth);
      composed.push(`${l}${c}${r}`);
    }

    return composed;
  }
}
