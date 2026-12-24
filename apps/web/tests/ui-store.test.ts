import { beforeEach, describe, expect, it } from "vitest";
import { UI_STORE_STORAGE_KEY, useUiStore } from "@/stores/ui-store";

describe("Zustand UI preferences store", () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.getState().resetUiPreferences();
  });

  it("initializes with expected defaults and persists updates under openbase:ui:v1", () => {
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
    expect(useUiStore.getState().soundEnabled).toBe(true);
    expect(useUiStore.getState().ordersViewMode).toBe("blocks");
    expect(useUiStore.getState().storageViewMode).toBe("variants");

    useUiStore.getState().toggleSidebarCollapsed();
    useUiStore.getState().setSoundEnabled(false);
    useUiStore.getState().setOrdersViewMode("table");
    useUiStore.getState().setStorageViewMode("products");

    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    expect(useUiStore.getState().soundEnabled).toBe(false);
    expect(useUiStore.getState().ordersViewMode).toBe("table");
    expect(useUiStore.getState().storageViewMode).toBe("products");

    const persistedRaw = localStorage.getItem(UI_STORE_STORAGE_KEY);
    expect(persistedRaw).not.toBeNull();

    const persisted = JSON.parse(persistedRaw ?? "{}") as {
      version: number;
      state: Record<string, unknown>;
    };
    expect(persisted.version).toBe(1);
    expect(persisted.state).toEqual({
      sidebarCollapsed: true,
      soundEnabled: false,
      ordersViewMode: "table",
      storageViewMode: "products",
      bulkEditFields: {},
    });
    expect(persisted.state["theme"]).toBeUndefined();
  });

  it("resets preferences cleanly", () => {
    useUiStore.getState().setSidebarCollapsed(true);
    useUiStore.getState().toggleSoundEnabled();
    useUiStore.getState().setOrdersViewMode("table");
    useUiStore.getState().setStorageViewMode("products");

    useUiStore.getState().resetUiPreferences();

    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
    expect(useUiStore.getState().soundEnabled).toBe(true);
    expect(useUiStore.getState().ordersViewMode).toBe("blocks");
    expect(useUiStore.getState().storageViewMode).toBe("variants");
  });
});
