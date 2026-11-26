"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const emptySubscribe = (): (() => void) => () => {};

function useIsMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

export function ThemeToggle() {
  const { resolvedTheme, systemTheme, setTheme } = useTheme();
  const mounted = useIsMounted();

  const currentScheme = mounted && resolvedTheme === "dark" ? "dark" : "light";
  const nextScheme = currentScheme === "dark" ? "light" : "dark";
  const label =
    currentScheme === "dark" ? "Switch to light theme" : "Switch to dark theme";

  const handleToggle = () => {
    // Follow modern-web-guidance dark-mode-toggle two-state model:
    // if toggling back to the current OS preference, revert to "system"
    // rather than pinning an explicit override.
    if (systemTheme && nextScheme === systemTheme) {
      setTheme("system");
      return;
    }
    setTheme(nextScheme);
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleToggle}
            aria-label={mounted ? label : "Toggle color theme"}
            className="min-h-8 min-w-8"
          />
        }
      >
        {mounted && currentScheme === "dark" ? (
          <Sun aria-hidden="true" className="size-4" />
        ) : (
          <Moon aria-hidden="true" className="size-4" />
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {mounted ? label : "Toggle color theme"}
      </TooltipContent>
    </Tooltip>
  );
}
