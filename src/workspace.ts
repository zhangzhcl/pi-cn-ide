import fs from "node:fs";
import path from "node:path";

export type WorkspaceListener = (state: WorkspaceState) => void;

export interface WorkspaceState {
  activeWorkspace: string;
  pendingWorkspace: string | null;
}

/**
 * 工作区管理器（跨盘符防乱跳）
 * - 初始 activeWorkspace 为 process.cwd()
 * - 当只读工具（read/grep/find）访问工作区外部路径时，仅更新 pendingWorkspace，不自动切换
 * - 仅在用户确认（点击确认条、Alt+W、/cd、switch_workspace 工具）时正式切换
 */
export class WorkspaceManager {
  private activeWorkspace: string;
  private pendingWorkspace: string | null = null;
  private listeners = new Set<WorkspaceListener>();

  constructor(initialDir: string = process.cwd()) {
    this.activeWorkspace = path.resolve(initialDir);
  }

  public getState(): WorkspaceState {
    return {
      activeWorkspace: this.activeWorkspace,
      pendingWorkspace: this.pendingWorkspace,
    };
  }

  public getActiveWorkspace(): string {
    return this.activeWorkspace;
  }

  public getPendingWorkspace(): string | null {
    return this.pendingWorkspace;
  }

  public subscribe(listener: WorkspaceListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /**
   * 判断 targetPath 是否位于 baseDir 内部（兼容 Windows 跨盘符与大小写）
   */
  public isInsideWorkspace(targetPath: string, baseDir: string = this.activeWorkspace): boolean {
    const resolvedTarget = path.resolve(baseDir, targetPath);
    const resolvedBase = path.resolve(baseDir);

    const normalizedTarget =
      process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
    const normalizedBase =
      process.platform === "win32" ? resolvedBase.toLowerCase() : resolvedBase;

    const rel = path.relative(normalizedBase, normalizedTarget);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  /**
   * 向上查找包含项目标记（package.json / .git / Cargo.toml / go.mod）的根目录，否则返回其父目录
   */
  private detectProjectRoot(targetPath: string): string {
    const resolved = path.resolve(this.activeWorkspace, targetPath);
    let current = resolved;

    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        current = path.dirname(resolved);
      }
    } catch {
      current = path.dirname(resolved);
    }

    const markers = [".git", "package.json", "pyproject.toml", "Cargo.toml", "go.mod"];
    let probe = current;
    while (true) {
      for (const marker of markers) {
        if (fs.existsSync(path.join(probe, marker))) {
          return probe;
        }
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        break;
      }
      probe = parent;
    }

    return current;
  }

  /**
   * 处理只读工具（read / grep / find）的路径访问：
   * 若在当前工作区之外，仅设置 pendingWorkspace，绝不自动切换 activeWorkspace
   */
  public inspectReadOnlyPath(rawPath: string | undefined): void {
    if (!rawPath || typeof rawPath !== "string") return;
    const trimmed = rawPath.trim();
    if (!trimmed) return;

    const resolved = path.resolve(this.activeWorkspace, trimmed);
    if (this.isInsideWorkspace(resolved, this.activeWorkspace)) {
      return;
    }

    const candidateRoot = this.detectProjectRoot(resolved);
    if (candidateRoot !== this.pendingWorkspace) {
      this.pendingWorkspace = candidateRoot;
      this.emit();
    }
  }

  /**
   * 正式切换工作区（由 Alt+W、点击确认条、/cd 或 switch_workspace 触发）
   */
  public switchWorkspace(targetPath: string): { ok: boolean; path: string; error?: string } {
    const resolved = path.resolve(this.activeWorkspace, targetPath.trim());
    try {
      if (!fs.existsSync(resolved)) {
        return { ok: false, path: resolved, error: `目录不存在: ${resolved}` };
      }
      const stat = fs.statSync(resolved);
      const finalDir = stat.isDirectory() ? resolved : path.dirname(resolved);
      this.activeWorkspace = finalDir;
      this.pendingWorkspace = null;
      this.emit();
      return { ok: true, path: finalDir };
    } catch (err) {
      return {
        ok: false,
        path: resolved,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * 确认切换到 pendingWorkspace
   */
  public confirmPendingWorkspace(): { ok: boolean; path: string; error?: string } | null {
    if (!this.pendingWorkspace) return null;
    return this.switchWorkspace(this.pendingWorkspace);
  }

  /**
   * 忽略当前 pendingWorkspace 提示
   */
  public dismissPendingWorkspace(): void {
    if (this.pendingWorkspace !== null) {
      this.pendingWorkspace = null;
      this.emit();
    }
  }
}
