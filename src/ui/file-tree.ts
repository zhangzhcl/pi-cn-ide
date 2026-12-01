import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  type Component,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { WorkspaceManager } from "../workspace.js";

export interface FileTreeNode {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  depth: number;
  expanded: boolean;
  gitStatus?: "M" | "U" | "A" | "D";
}

export interface FileTreeOptions {
  width?: number;
  height?: number;
  workspace: WorkspaceManager;
  onOpenFile: (filePath: string) => void;
  onRequestRender: () => void;
}

const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m",
  blue: "\x1b[34m",
  yellow: "\x1b[33m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  gray: "\x1b[90m",
  bgBanner: "\x1b[48;5;24m",
  fgBanner: "\x1b[97m",
  bgSelected: "\x1b[48;5;237m",
};

function padRightVisible(text: string, targetWidth: number): string {
  const truncated = truncateToWidth(text, targetWidth);
  const w = visibleWidth(truncated);
  return w < targetWidth ? truncated + " ".repeat(targetWidth - w) : truncated;
}

function getFileIcon(name: string, isDir: boolean, expanded: boolean): string {
  if (isDir) return expanded ? "▾ 📁" : "▸ 📁";
  const ext = path.extname(name).toLowerCase();
  if (ext === ".ts" || ext === ".tsx") return "  📘";
  if (ext === ".js" || ext === ".jsx") return "  📒";
  if (ext === ".json") return "  📋";
  if (ext === ".md") return "  📝";
  if (ext === ".css" || ext === ".scss") return "  🎨";
  return "  📄";
}

export class FileTreeComponent implements Component {
  private width: number;
  private height: number;
  private workspace: WorkspaceManager;
  private onOpenFile: (filePath: string) => void;
  private onRequestRender: () => void;

  private expandedDirs = new Set<string>();
  private flatNodes: FileTreeNode[] = [];
  private gitStatusMap = new Map<string, "M" | "U" | "A" | "D">();
  private scrollOffset = 0;
  private selectedIndex = 0;
  private bannerRowIndex = -1;
  private treeStartRowIndex = 2;

  constructor(options: FileTreeOptions) {
    this.width = options.width ?? 28;
    this.height = options.height ?? 24;
    this.workspace = options.workspace;
    this.onOpenFile = options.onOpenFile;
    this.onRequestRender = options.onRequestRender;

    this.expandedDirs.add(this.workspace.getActiveWorkspace());
    this.refresh();

    this.workspace.subscribe(() => {
      this.expandedDirs.add(this.workspace.getActiveWorkspace());
      this.scrollOffset = 0;
      this.selectedIndex = 0;
      this.refresh();
      this.onRequestRender();
    });
  }

  public setSize(width: number, height: number): void {
    this.width = Math.max(20, width);
    this.height = Math.max(6, height);
  }

  public refresh(): void {
    const root = this.workspace.getActiveWorkspace();
    this.loadGitStatus(root);
    this.flatNodes = [];
    this.buildTree(root, 0);
  }

  private loadGitStatus(root: string): void {
    this.gitStatusMap.clear();
    try {
      const output = execFileSync("git", ["status", "--porcelain"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      for (const line of output.split(/\r?\n/)) {
        if (line.length < 4) continue;
        const code = line.slice(0, 2);
        const relPath = line.slice(3).trim();
        const fullPath = path.resolve(root, relPath);
        if (code.includes("?")) {
          this.gitStatusMap.set(fullPath, "U");
        } else if (code.includes("M")) {
          this.gitStatusMap.set(fullPath, "M");
        } else if (code.includes("A")) {
          this.gitStatusMap.set(fullPath, "A");
        } else if (code.includes("D")) {
          this.gitStatusMap.set(fullPath, "D");
        }
      }
    } catch {
      // 非 Git 仓库时静默忽略
    }
  }

  private buildTree(dir: string, depth: number): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const filtered = entries
      .filter((e) => e.name !== ".git" && e.name !== "node_modules")
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    for (const entry of filtered) {
      const fullPath = path.join(dir, entry.name);
      const isDirectory = entry.isDirectory();
      const expanded = isDirectory && this.expandedDirs.has(fullPath);

      this.flatNodes.push({
        name: entry.name,
        fullPath,
        isDirectory,
        depth,
        expanded,
        gitStatus: this.gitStatusMap.get(fullPath),
      });

      if (isDirectory && expanded) {
        this.buildTree(fullPath, depth + 1);
      }
    }
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const innerHeight = Math.max(1, this.height - 2);
    const localRow = event.y - 1; // 减去顶部边框

    if (event.type === "wheel") {
      const deltaY = (event as { deltaY?: number }).deltaY ?? 0;
      const delta = deltaY < 0 ? -2 : 2;
      const maxScroll = Math.max(0, this.flatNodes.length - (innerHeight - this.treeStartRowIndex));
      this.scrollOffset = Math.max(0, Math.min(maxScroll, this.scrollOffset + delta));
      this.onRequestRender();
      return { handled: true };
    }

    if (event.type === "press" && event.button === "left") {
      if (this.bannerRowIndex !== -1 && localRow === this.bannerRowIndex) {
        this.workspace.confirmPendingWorkspace();
        return { handled: true };
      }

      const nodeIdx = localRow - this.treeStartRowIndex + this.scrollOffset;
      if (nodeIdx >= 0 && nodeIdx < this.flatNodes.length) {
        this.selectedIndex = nodeIdx;
        const node = this.flatNodes[nodeIdx];
        if (node.isDirectory) {
          if (this.expandedDirs.has(node.fullPath)) {
            this.expandedDirs.delete(node.fullPath);
          } else {
            this.expandedDirs.add(node.fullPath);
          }
          this.refresh();
        } else {
          this.onOpenFile(node.fullPath);
        }
        this.onRequestRender();
        return { handled: true };
      }
    }

    return undefined;
  }

  public invalidate(): void {
    this.refresh();
  }

  public render(width: number): string[] {
    const w = Math.max(20, width || this.width);
    const innerW = w - 2;
    const innerH = Math.max(4, this.height - 2);
    const lines: string[] = [];

    // 顶部边框：┌ 左侧文件树 ──── 22% ┐
    const title = " 左侧文件树 ";
    const pct = " 22% ";
    const dashCount = Math.max(1, innerW - visibleWidth(title) - visibleWidth(pct));
    lines.push(
      `${ANSI.gray}┌${ANSI.reset}${ANSI.bold}${title}${ANSI.reset}${ANSI.gray}${"─".repeat(dashCount)}${pct}┐${ANSI.reset}`,
    );

    const bodyLines: string[] = [];

    // 1. 当前工作区路径
    const activePath = this.workspace.getActiveWorkspace();
    bodyLines.push(`${ANSI.cyan}📁 ${activePath}${ANSI.reset}`);

    // 2. 若存在 pendingWorkspace，显示亮起确认条
    const pending = this.workspace.getPendingWorkspace();
    if (pending) {
      this.bannerRowIndex = bodyLines.length;
      const bannerText = `💡 检测到目标目录 [切换(Alt+W)]`;
      bodyLines.push(
        `${ANSI.bgBanner}${ANSI.fgBanner}${padRightVisible(bannerText, innerW)}${ANSI.reset}`,
      );
    } else {
      this.bannerRowIndex = -1;
    }

    this.treeStartRowIndex = bodyLines.length;
    const availableTreeRows = Math.max(1, innerH - this.treeStartRowIndex);

    for (let i = 0; i < availableTreeRows; i++) {
      const nodeIdx = this.scrollOffset + i;
      if (nodeIdx >= this.flatNodes.length) {
        bodyLines.push("");
        continue;
      }

      const node = this.flatNodes[nodeIdx];
      const indent = " ".repeat(node.depth * 2);
      const icon = getFileIcon(node.name, node.isDirectory, node.expanded);
      const statusBadge = node.gitStatus
        ? node.gitStatus === "U"
          ? ` ${ANSI.green}(U)${ANSI.reset}`
          : ` ${ANSI.yellow}(${node.gitStatus})${ANSI.reset}`
        : "";
      const nameColor = node.isDirectory ? ANSI.blue : "";
      const rowText = `${indent}${icon} ${nameColor}${node.name}${statusBadge}`;
      const padded = padRightVisible(rowText, innerW);
      if (nodeIdx === this.selectedIndex) {
        bodyLines.push(`${ANSI.bgSelected}${padded}${ANSI.reset}`);
      } else {
        bodyLines.push(`${padded}${ANSI.reset}`);
      }
    }

    for (let i = 0; i < innerH; i++) {
      const content = bodyLines[i] ?? "";
      lines.push(
        `${ANSI.gray}│${ANSI.reset}${padRightVisible(content, innerW)}${ANSI.gray}│${ANSI.reset}`,
      );
    }

    // 底部边框
    lines.push(`${ANSI.gray}└${"─".repeat(innerW)}┘${ANSI.reset}`);
    return lines;
  }
}
