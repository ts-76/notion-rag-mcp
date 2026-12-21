import { validateAccess } from "./access";
import type { NotionRagMcpBindings } from "./bindings";
import { startScheduledNotionReindexes } from "../app/create-app";
import { notionRagMcpApplicationWorker } from "./application";

export {
  createNotionRagMcpHonoApp,
  notionRagMcpApp,
  NotionIndexWorkItemWorkflow,
  NotionReindexWorkflow,
} from "../app/create-app";

export const notionRagMcpCloudflareWorker = {
  async fetch(request: Request, env: NotionRagMcpBindings): Promise<Response> {
    const { hostname, pathname } = new URL(request.url);
    const internal =
      hostname === "notion-rag-mcp.internal" && pathname === "/internal/workflow-step";
    if (pathname !== "/health" && !internal) {
      const failure = await validateAccess(request, env);
      if (failure) return failure;
    }
    return notionRagMcpApplicationWorker.fetch(request, env);
  },
  async scheduled(
    _controller: unknown,
    env: NotionRagMcpBindings = {},
    context: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    context.waitUntil(startScheduledNotionReindexes(env));
  },
};

export default notionRagMcpCloudflareWorker;
