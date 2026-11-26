import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const UI_STORE_STORAGE_KEY = "openbase:ui:v1";

export interface UiPreferencesState {
  readonly sidebarCollapsed: boolean;
  readonly soundEnabled: boolean;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly toggleSidebarCollapsed: () => void;
  readonly setSoundEnabled: (enabled: boolean) => void;
  readonly toggleSoundEnabled: () => void;
  readonly resetUiPreferences: () => void;
}

const DEFAULT_PREFERENCES = {
  sidebarCollapsed: false,
  soundEnabled: true,
};

export const useUiStore = create<UiPreferencesState>()(
  persist(
    (set) => ({
      ...DEFAULT_PREFERENCES,
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebarCollapsed: () =>
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSoundEnabled: (enabled) => set({ soundEnabled: enabled }),
      toggleSoundEnabled: () =>
        set((state) => ({ soundEnabled: !state.soundEnabled })),
      resetUiPreferences: () => set({ ...DEFAULT_PREFERENCES }),
    }),
    {
      name: UI_STORE_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        soundEnabled: state.soundEnabled,
      }),
    },
  ),
);
