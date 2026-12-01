import fs from "node:fs";
import path from "node:path";
import {
  type Component,
  type Focusable,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

export interface FileModalOptions {
  onClose: () => void;
  onSaved?: (filePath: string) => void;
  onRequestRender: () => void;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  magenta: "\x1b[35m",
  gray: "\x1b[90m",
  bgModal: "\x1b[48;5;235m",
  bgHeader: "\x1b[48;5;238m",
  bgCursorLine: "\x1b[48;5;237m",
  fgWhite: "\x1b[97m",
};

function padRightVisible(text: string, targetWidth: number): string {
  const truncated = truncateToWidth(text, targetWidth);
  const w = visibleWidth(truncated);
  return w < targetWidth ? truncated + " ".repeat(targetWidth - w) : truncated;
}

function highlightLine(line: string): string {
  // 轻量级语法高亮：注释、关键字、字符串
  if (line.trimStart().startsWith("//") || line.trimStart().startsWith("#")) {
    return `${ANSI.gray}${line}${ANSI.reset}`;
  }
  return line
    .replace(
      /\b(import|from|export|const|let|var|function|async|await|return|if|else|interface|type|class)\b/g,
      `${ANSI.magenta}$1${ANSI.reset}`,
    )
    .replace(/(['"`][^'"`]*['"`])/g, `${ANSI.green}$1${ANSI.reset}`);
}

export class FileModalComponent implements Component, Focusable {
  public focused = false;

  private isOpen = false;
  private filePath = "";
  private lines: string[] = [];
  private cursorRow = 0;
  private cursorCol = 0;
  private scrollOffset = 0;
  private dirty = false;
  private statusMessage = "";
  private modalHeight = 18;

  private onClose: () => void;
  private onSaved?: (filePath: string) => void;
  private onRequestRender: () => void;

  constructor(options: FileModalOptions) {
    this.onClose = options.onClose;
    this.onSaved = options.onSaved;
    this.onRequestRender = options.onRequestRender;
  }

  public getIsOpen(): boolean {
    return this.isOpen;
  }

  public setHeight(height: number): void {
    this.modalHeight = Math.max(18, height);
  }

  public openFile(filePath: string): void {
    try {
      const content = fs.readFileSync(filePath, "utf8");
      this.filePath = filePath;
      this.lines = content.split(/\r?\n/);
      if (this.lines.length === 0) this.lines = [""];
      this.cursorRow = 0;
      this.cursorCol = 0;
      this.scrollOffset = 0;
      this.dirty = false;
      this.statusMessage = "";
      this.isOpen = true;
      this.focused = true;
      this.onRequestRender();
    } catch (err) {
      this.statusMessage = `读取失败: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  public close(): void {
    this.isOpen = false;
    this.focused = false;
    this.onClose();
    this.onRequestRender();
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      fs.writeFileSync(this.filePath, this.lines.join("\n"), "utf8");
      this.dirty = false;
      this.statusMessage = "已保存";
      this.onSaved?.(this.filePath);
      this.onRequestRender();
    } catch (err) {
      this.statusMessage = `保存失败: ${err instanceof Error ? err.message : String(err)}`;
      this.onRequestRender();
    }
  }

  public handleInput(data: string): void {
    if (!this.isOpen) return;

    if (matchesKey(data, "escape")) {
      this.close();
      return;
    }

    if (matchesKey(data, "ctrl+s")) {
      this.save();
      return;
    }

    if (matchesKey(data, "up")) {
      this.cursorRow = Math.max(0, this.cursorRow - 1);
      this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow]?.length ?? 0);
      if (this.cursorRow < this.scrollOffset) this.scrollOffset = this.cursorRow;
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "down")) {
      this.cursorRow = Math.min(this.lines.length - 1, this.cursorRow + 1);
      this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow]?.length ?? 0);
      if (this.cursorRow >= this.scrollOffset + 12) this.scrollOffset = this.cursorRow - 11;
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "left")) {
      this.cursorCol = Math.max(0, this.cursorCol - 1);
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "right")) {
      const len = this.lines[this.cursorRow]?.length ?? 0;
      this.cursorCol = Math.min(len, this.cursorCol + 1);
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "backspace")) {
      const line = this.lines[this.cursorRow] ?? "";
      if (this.cursorCol > 0) {
        this.lines[this.cursorRow] =
          line.slice(0, this.cursorCol - 1) + line.slice(this.cursorCol);
        this.cursorCol--;
        this.dirty = true;
      } else if (this.cursorRow > 0) {
        const prev = this.lines[this.cursorRow - 1];
        this.cursorCol = prev.length;
        this.lines[this.cursorRow - 1] = prev + line;
        this.lines.splice(this.cursorRow, 1);
        this.cursorRow--;
        this.dirty = true;
      }
      this.onRequestRender();
      return;
    }

    if (matchesKey(data, "enter") || matchesKey(data, "return")) {
      const line = this.lines[this.cursorRow] ?? "";
      const before = line.slice(0, this.cursorCol);
      const after = line.slice(this.cursorCol);
      this.lines[this.cursorRow] = before;
      this.lines.splice(this.cursorRow + 1, 0, after);
      this.cursorRow++;
      this.cursorCol = 0;
      this.dirty = true;
      this.onRequestRender();
      return;
    }

    // 普通可打印字符输入
    if (data.length > 0 && !data.startsWith("\x1b")) {
      const line = this.lines[this.cursorRow] ?? "";
      this.lines[this.cursorRow] =
        line.slice(0, this.cursorCol) + data + line.slice(this.cursorCol);
      this.cursorCol += data.length;
      this.dirty = true;
      this.statusMessage = "";
      this.onRequestRender();
    }
  }

  public invalidate(): void {
    // 无需额外缓存清理
  }

  public render(width: number): string[] {
    if (!this.isOpen) return [];
    const w = Math.max(40, width);
    const innerW = w - 2;
    const bodyRows = Math.max(14, this.modalHeight - 4);
    const out: string[] = [];

    const fileName = path.basename(this.filePath) || "未命名";
    const dirtyMark = this.dirty ? " *" : "";
    const status = this.statusMessage ? ` (${this.statusMessage})` : "";
    const title = ` 📝 ${fileName}${dirtyMark} [预览/编辑模式 - Ctrl+S 保存 | Esc 关闭]${status} `;

    out.push(`${ANSI.cyan}┌${"─".repeat(innerW)}┐${ANSI.reset}`);
    out.push(
      `${ANSI.cyan}│${ANSI.reset}${ANSI.bgHeader}${ANSI.fgWhite}${ANSI.bold}${padRightVisible(title, innerW)}${ANSI.reset}${ANSI.cyan}│${ANSI.reset}`,
    );

    for (let i = 0; i < bodyRows; i++) {
      const lineIdx = this.scrollOffset + i;
      if (lineIdx >= this.lines.length) {
        out.push(
          `${ANSI.cyan}│${ANSI.reset}${ANSI.bgModal}${" ".repeat(innerW)}${ANSI.reset}${ANSI.cyan}│${ANSI.reset}`,
        );
        continue;
      }

      const lineNo = String(lineIdx + 1).padStart(3, " ");
      const rawLine = this.lines[lineIdx] ?? "";
      const isCursorLine = lineIdx === this.cursorRow;
      let displayLine: string;
      if (isCursorLine && this.focused) {
        const before = rawLine.slice(0, this.cursorCol);
        const ch = rawLine[this.cursorCol] ?? " ";
        const after = rawLine.slice(this.cursorCol + 1);
        displayLine = `${highlightLine(before)}\x1b[7m${ch}\x1b[0m${highlightLine(after)}`;
      } else {
        displayLine = highlightLine(rawLine);
      }
      const bg = isCursorLine ? ANSI.bgCursorLine : ANSI.bgModal;
      const rowContent = `${ANSI.gray}${lineNo} ${ANSI.reset}${displayLine}`;

      out.push(
        `${ANSI.cyan}│${ANSI.reset}${bg}${padRightVisible(rowContent, innerW)}${ANSI.reset}${ANSI.cyan}│${ANSI.reset}`,
      );
    }

    out.push(`${ANSI.cyan}└${"─".repeat(innerW)}┘${ANSI.reset}`);
    return out;
  }
}
