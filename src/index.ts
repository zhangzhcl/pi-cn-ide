import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { IdeLayoutComponent } from "./ui/layout.js";
import { WorkspaceManager } from "./workspace.js";

export default function piCnIdeExtension(pi: ExtensionAPI) {
  const workspace = new WorkspaceManager(process.cwd());
  let activeLayout: IdeLayoutComponent | null = null;

  // 1. 监听只读工具调用（read / grep / find），防止跨盘符自动乱跳工作区
  pi.on("tool_call", async (event) => {
    if (
      isToolCallEventType("read", event) ||
      isToolCallEventType("grep", event) ||
      isToolCallEventType("find", event)
    ) {
      const targetPath = (event.input as { path?: string }).path;
      workspace.inspectReadOnlyPath(targetPath);
      if (targetPath && !workspace.isInsideWorkspace(targetPath)) {
        activeLayout?.appendChatMessage(
          `⚡ ${event.toolName}: ${targetPath} (仅只读，保持当前工作区)`,
        );
      }
    }
  });

  // 2. 注册 switch_workspace 工具，供 LLM 显式请求切换工作区
  pi.registerTool({
    name: "switch_workspace",
    label: "切换工作区",
    description: "将左侧文件树与当前工作区正式切换到指定目录路径",
    parameters: Type.Object({
      path: Type.String({ description: "目标工作区目录路径" }),
    }),
    async execute(_toolCallId, params) {
      const result = workspace.switchWorkspace(params.path);
      if (!result.ok) {
        return {
          content: [{ type: "text", text: `切换工作区失败: ${result.error}` }],
          details: result,
        };
      }
      activeLayout?.rightPanel.appendLog(`工作区已切换至: ${result.path}`);
      return {
        content: [{ type: "text", text: `已成功切换工作区至: ${result.path}` }],
        details: result,
      };
    },
  });

  // 3. 注册 /cd <路径> 命令
  pi.registerCommand("cd", {
    description: "切换当前 IDE 工作区目录，例如: /cd D:\\Projects\\my-app",
    handler: async (args, ctx) => {
      const target = args.trim();
      if (!target) {
        ctx.ui.notify(`当前工作区: ${workspace.getActiveWorkspace()}`, "info");
        return;
      }
      const res = workspace.switchWorkspace(target);
      if (res.ok) {
        ctx.ui.notify(`已切换工作区至: ${res.path}`, "info");
        activeLayout?.rightPanel.appendLog(`工作区已切换至: ${res.path}`);
      } else {
        ctx.ui.notify(res.error ?? "切换失败", "error");
      }
    },
  });

  // 4. 注册 /ide 命令打开三栏中文终端 IDE 工作台，并在 session_start 时提示
  pi.registerCommand("ide", {
    description: "打开中文三栏终端 IDE 工作台",
    handler: async (_args, ctx) => {
      await ctx.ui.custom((tui, _theme, _kb, done) => {
        const layout = new IdeLayoutComponent({
          workspace,
          onRequestRender: () => tui.requestRender(),
          onSendPrompt: (text) => {
            if (text.startsWith("/cd ")) {
              const target = text.slice(4).trim();
              const res = workspace.switchWorkspace(target);
              layout.appendChatMessage(
                res.ok ? `✅ 已切换工作区: ${res.path}` : `❌ ${res.error}`,
              );
            } else if (text === "/exit" || text === "/quit") {
              done(undefined);
            } else {
              pi.sendUserMessage(text);
            }
          },
        });
        activeLayout = layout;
        layout.setHeight(Math.max(16, (process.stdout.rows || 28) - 2));
        return layout;
      });
      activeLayout = null;
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.notify("中文三栏终端 IDE 已就绪，输入 /ide 启动工作台", "info");
  });
}
