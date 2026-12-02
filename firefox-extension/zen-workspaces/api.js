/* This Firefox experiment runs with browser chrome privileges. It only reads
 * workspace metadata and the workspace attributes of requested tabs. */
var zenWorkspaces = class extends ExtensionAPI {
  getAPI(context) {
    return {
      zenWorkspaces: {
        async snapshot(tabIds) {
          const workspaces = new Map();
          let supported = false;
          for (const win of Services.wm.getEnumerator("navigator:browser")) {
            if (!context.extension.canAccessWindow(win) || !win.gZenWorkspaces) {
              continue;
            }
            supported = true;
            for (const workspace of win.gZenWorkspaces.getWorkspaces()) {
              if (typeof workspace.uuid === "string" && typeof workspace.name === "string") {
                workspaces.set(workspace.uuid, { id: workspace.uuid, name: workspace.name });
              }
            }
          }
          if (!supported) {
            throw new Error("Zen workspace information is unavailable in this browser");
          }

          const tabs = [];
          for (const id of tabIds) {
            try {
              const tab = context.extension.tabManager.get(id).nativeTab;
              if (tab.hasAttribute("zen-essential")) {
                tabs.push({ id, workspaceScope: "essential" });
                continue;
              }
              const workspaceId = tab.getAttribute("zen-workspace-id");
              const workspace = workspaces.get(workspaceId);
              if (workspace) {
                tabs.push({ id, workspaceId, workspaceName: workspace.name, workspaceScope: "workspace" });
              }
            } catch (_) {
              // A tab may have closed while the snapshot was being collected.
            }
          }
          return JSON.stringify({ workspaces: Array.from(workspaces.values()), tabs });
        },
      },
    };
  }
};
