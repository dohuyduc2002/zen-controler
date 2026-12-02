/** @jest-environment node */
import { readFileSync } from "fs";
import { join } from "path";
import { runInNewContext } from "vm";

function loadApi(windows: unknown[], nativeTabs: Record<number, unknown>) {
  const source = readFileSync(join(__dirname, "../zen-workspaces/api.js"), "utf8");
  const scope: Record<string, any> = {
    ExtensionAPI: class {},
    Services: { wm: { getEnumerator: () => windows } },
  };
  runInNewContext(source, scope);
  const api = new scope.zenWorkspaces().getAPI({
    extension: {
      canAccessWindow: (win: { allowed?: boolean }) => win.allowed !== false,
      tabManager: { get: (id: number) => {
        if (!nativeTabs[id]) throw new Error("Tab closed");
        return { nativeTab: nativeTabs[id] };
      } },
    },
  });
  return api.zenWorkspaces;
}

test("reads workspace names and associates tabs without assigning essentials to one space", async () => {
  const tab = (workspace: string, essential = false) => ({
    hasAttribute: (name: string) => name === "zen-essential" && essential,
    getAttribute: () => workspace,
  });
  const api = loadApi([
    { gZenWorkspaces: { getWorkspaces: () => [
      { uuid: "one", name: "Home" }, { uuid: "two", name: "Cooking" },
    ] } },
    { allowed: false, gZenWorkspaces: { getWorkspaces: () => [{ uuid: "private", name: "Private" }] } },
  ], { 1: tab("one"), 2: tab("two"), 3: tab("one", true), 4: tab("missing") });
  const result = JSON.parse(await api.snapshot([1, 2, 3, 4, 5]));
  expect(result).toEqual({
    workspaces: [{ id: "one", name: "Home" }, { id: "two", name: "Cooking" }],
    tabs: [
      { id: 1, workspaceId: "one", workspaceName: "Home", workspaceScope: "workspace" },
      { id: 2, workspaceId: "two", workspaceName: "Cooking", workspaceScope: "workspace" },
      { id: 3, workspaceScope: "essential" },
    ],
  });
});

test("reports unsupported browsers rather than inventing workspace names", async () => {
  await expect(loadApi([{}], {}).snapshot([])).rejects.toThrow("workspace information is unavailable");
});
