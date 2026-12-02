import type { ZenWorkspace } from "@browser-control-mcp/common";

interface WorkspaceTab {
  id: number;
  workspaceId?: string;
  workspaceName?: string;
  workspaceScope: "workspace" | "essential";
}

interface WorkspaceSnapshot {
  workspaces: ZenWorkspace[];
  tabs: WorkspaceTab[];
}

export async function getWorkspaceSnapshot(tabIds: number[]): Promise<WorkspaceSnapshot> {
  const api = (browser as typeof browser & {
    zenWorkspaces?: { snapshot(ids: number[]): Promise<string> };
  }).zenWorkspaces;
  if (!api) {
    throw new Error("Zen workspace API is unavailable; load the temporary extension in Zen");
  }
  return JSON.parse(await api.snapshot(tabIds)) as WorkspaceSnapshot;
}
