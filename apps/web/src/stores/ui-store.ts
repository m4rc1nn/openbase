import { useSyncExternalStore } from "react";

export const UI_STORE_STORAGE_KEY = "openbase:ui:v1";

export type OrdersViewMode = "blocks" | "table";

export interface UiPreferencesState {
  readonly sidebarCollapsed: boolean;
  readonly soundEnabled: boolean;
  readonly ordersViewMode: OrdersViewMode;
  readonly bulkEditFields: Readonly<Record<string, readonly string[]>>;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly toggleSidebarCollapsed: () => void;
  readonly setSoundEnabled: (enabled: boolean) => void;
  readonly toggleSoundEnabled: () => void;
  readonly setOrdersViewMode: (mode: OrdersViewMode) => void;
  readonly setBulkEditFields: (
    scopeKey: string,
    fields: readonly string[],
  ) => void;
  readonly resetUiPreferences: () => void;
}

interface StoredUiPreferences {
  readonly sidebarCollapsed: boolean;
  readonly soundEnabled: boolean;
  readonly ordersViewMode: OrdersViewMode;
  readonly bulkEditFields: Readonly<Record<string, readonly string[]>>;
}

const DEFAULT_PREFERENCES: StoredUiPreferences = {
  sidebarCollapsed: false,
  soundEnabled: true,
  ordersViewMode: "blocks",
  bulkEditFields: {},
};

function parseBulkEditFieldsRecord(
  raw: unknown,
): Readonly<Record<string, readonly string[]>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, readonly string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) {
      const items = v.filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      );
      if (items.length > 0) {
        result[k] = items;
      }
    }
  }
  return result;
}

function readPersistedPreferences(): StoredUiPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(UI_STORE_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_PREFERENCES;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "state" in parsed &&
      typeof parsed.state === "object" &&
      parsed.state !== null
    ) {
      const inner = parsed.state;
      return {
        sidebarCollapsed:
          "sidebarCollapsed" in inner &&
          typeof inner.sidebarCollapsed === "boolean"
            ? inner.sidebarCollapsed
            : DEFAULT_PREFERENCES.sidebarCollapsed,
        soundEnabled:
          "soundEnabled" in inner && typeof inner.soundEnabled === "boolean"
            ? inner.soundEnabled
            : DEFAULT_PREFERENCES.soundEnabled,
        ordersViewMode:
          "ordersViewMode" in inner &&
          (inner.ordersViewMode === "blocks" ||
            inner.ordersViewMode === "table")
            ? inner.ordersViewMode
            : DEFAULT_PREFERENCES.ordersViewMode,
        bulkEditFields:
          "bulkEditFields" in inner
            ? parseBulkEditFieldsRecord(inner.bulkEditFields)
            : DEFAULT_PREFERENCES.bulkEditFields,
      };
    }
  } catch {
    // Ignore malformed or inaccessible localStorage
  }
  return DEFAULT_PREFERENCES;
}

function writePersistedPreferences(prefs: StoredUiPreferences): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(
      UI_STORE_STORAGE_KEY,
      JSON.stringify({ state: prefs, version: 1 }),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let currentPrefs: StoredUiPreferences = readPersistedPreferences();

function updatePrefs(patch: Partial<StoredUiPreferences>): void {
  currentPrefs = { ...currentPrefs, ...patch };
  state = { ...state, ...currentPrefs };
  writePersistedPreferences(currentPrefs);
  notify();
}

let state: UiPreferencesState = {
  ...currentPrefs,
  setSidebarCollapsed: (collapsed) =>
    updatePrefs({ sidebarCollapsed: collapsed }),
  toggleSidebarCollapsed: () =>
    updatePrefs({ sidebarCollapsed: !currentPrefs.sidebarCollapsed }),
  setSoundEnabled: (enabled) => updatePrefs({ soundEnabled: enabled }),
  toggleSoundEnabled: () =>
    updatePrefs({ soundEnabled: !currentPrefs.soundEnabled }),
  setOrdersViewMode: (mode) => updatePrefs({ ordersViewMode: mode }),
  setBulkEditFields: (scopeKey, fields) =>
    updatePrefs({
      bulkEditFields: {
        ...currentPrefs.bulkEditFields,
        [scopeKey]: [...fields],
      },
    }),
  resetUiPreferences: () => updatePrefs({ ...DEFAULT_PREFERENCES }),
};

const SERVER_STATE: UiPreferencesState = {
  ...DEFAULT_PREFERENCES,
  setSidebarCollapsed: state.setSidebarCollapsed,
  toggleSidebarCollapsed: state.toggleSidebarCollapsed,
  setSoundEnabled: state.setSoundEnabled,
  toggleSoundEnabled: state.toggleSoundEnabled,
  setOrdersViewMode: state.setOrdersViewMode,
  setBulkEditFields: state.setBulkEditFields,
  resetUiPreferences: state.resetUiPreferences,
};

export function useUiStore<T>(
  selector: (storeState: UiPreferencesState) => T,
): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(SERVER_STATE),
  );
}

useUiStore.getState = (): UiPreferencesState => state;
