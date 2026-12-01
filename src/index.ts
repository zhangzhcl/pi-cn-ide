import {
  type ExtensionAPI,
  type ExtensionContext,
  isToolCallEventType,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { IdeLayoutComponent } from "./ui/layout.js";
import { WorkspaceManager } from "./workspace.js";

export default function piCnIdeExtension(pi: ExtensionAPI) {
  const workspace = new WorkspaceManager(process.cwd());
  let activeLayout: IdeLayoutComponent | null = null;
  let streamingText = "";
  let generationStartMs = 0;
  let generatedChars = 0;

  function syncStatus(ctx: ExtensionContext): void {
    if (!activeLayout) return;
    const modelId = ctx.model?.id ?? "未选择模型";
    const thinking = pi.getThinkingLevel();
    const thinkingMap: Record<string, string> = {
      off: "关",
      minimal: "极简",
      low: "低",
      medium: "中",
      high: "高",
      xhigh: "极高",
    };
    const usage = ctx.getContextUsage();
    activeLayout.statusBar.update({
      modelName: modelId,
      thinkingLevel: thinkingMap[thinking] ?? thinking,
      contextUsed: usage?.tokens ?? 0,
      contextTotal: usage?.contextWindow ?? 200000,
    });
    if (usage) {
      activeLayout.rightPanel.updateMetrics({
        contextUsed: usage.tokens ?? 0,
        contextTotal: usage.contextWindow,
      });
    }
  }

  async function launchIde(ctx: ExtensionContext): Promise<void> {
    if (activeLayout || !ctx.hasUI) return;

    // 隐藏原版底部英文 footer
    ctx.ui.setFooter(() => ({
      render: () => [],
      invalidate() {},
    }));

    await ctx.ui.custom((tui, _theme, _kb, done) => {
      const layout = new IdeLayoutComponent({
        workspace,
        onRequestRender: () => tui.requestRender(),
        onSendPrompt: async (text) => {
          if (text.startsWith("/cd ")) {
            const target = text.slice(4).trim();
            const res = workspace.switchWorkspace(target);
            layout.appendChatMessage(
              res.ok ? `✅ 已切换工作区: ${res.path}` : `❌ ${res.error}`,
            );
            return;
          }

          if (text === "/model") {
            const models = ctx.modelRegistry.getAvailable();
            if (models.length === 0) {
              layout.appendChatMessage("❌ 当前没有可用的模型");
              return;
            }
            const items = models.map((m) => `${m.provider}/${m.id}`);
            const chosen = await ctx.ui.select("选择模型", items);
            if (chosen) {
              const target = models.find((m) => `${m.provider}/${m.id}` === chosen);
              if (target) {
                const ok = await pi.setModel(target);
                layout.appendChatMessage(
                  ok ? `✅ 已切换模型为: ${chosen}` : `❌ 切换模型失败: ${chosen}`,
                );
                syncStatus(ctx);
              }
            }
            return;
          }

          if (text === "/thinking") {
            const levels = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
            const chosen = await ctx.ui.select("选择思考深度", [...levels]);
            if (chosen) {
              pi.setThinkingLevel(chosen as (typeof levels)[number]);
              layout.appendChatMessage(`✅ 思考深度已设置为: ${chosen}`);
              syncStatus(ctx);
            }
            return;
          }

          if (text === "/exit" || text === "/quit") {
            done(undefined);
            return;
          }

          // 普通对话消息
          streamingText = "";
          pi.sendUserMessage(text);
        },
      });

      activeLayout = layout;
      layout.setHeight(Math.max(16, (process.stdout.rows || 28) - 2));
      syncStatus(ctx);
      return layout;
    });

    activeLayout = null;
  }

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

  // 2. 监听流式回复与工具执行，实时渲染到中间 Pi 主对话区并统计真实 tok/s
  pi.on("agent_start", async (_event, ctx) => {
    streamingText = "";
    generatedChars = 0;
    generationStartMs = Date.now();
    syncStatus(ctx);
  });

  pi.on("message_update", async (event) => {
    if (!activeLayout) return;
    const ev = event.assistantMessageEvent;
    if (ev.type === "text_delta" || ev.type === "thinking_delta") {
      streamingText += ev.delta;
      generatedChars += ev.delta.length;
      const elapsedSec = Math.max(0.1, (Date.now() - generationStartMs) / 1000);
      const estTokens = Math.round(generatedChars / 3);
      activeLayout.rightPanel.updateMetrics({
        outputTokens: estTokens,
        tokensPerSec: Number((estTokens / elapsedSec).toFixed(1)),
      });
      activeLayout.setStreamingAssistantMessage(streamingText);
    }
  });

  pi.on("tool_execution_start", async (event) => {
    activeLayout?.appendChatMessage(`\x1b[33m⚡ ${event.toolName}: 开始执行...\x1b[0m`);
  });

  pi.on("tool_execution_update", async (event) => {
    activeLayout?.appendChatMessage(`\x1b[36m⏳ ${event.toolName}: 执行中...\x1b[0m`);
  });

  pi.on("tool_execution_end", async (event) => {
    const mark = event.isError ? "\x1b[31m❌" : "\x1b[32m✅";
    activeLayout?.appendChatMessage(`${mark} ${event.toolName}: 完成\x1b[0m`);
  });

  pi.on("agent_end", async (_event, ctx) => {
    activeLayout?.finishStreamingAssistantMessage();
    syncStatus(ctx);
  });

  // 3. 注册 switch_workspace 工具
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

  // 4. 注册 /cd 与 /ide 命令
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

  pi.registerCommand("ide", {
    description: "打开中文三栏终端 IDE 工作台",
    handler: async (_args, ctx) => {
      await launchIde(ctx);
    },
  });

  // 5. 启动 pi 后默认直接进入三栏终端 IDE 工作台
  pi.on("session_start", async (_event, ctx) => {
    setTimeout(() => {
      void launchIde(ctx);
    }, 50);
  });
}
