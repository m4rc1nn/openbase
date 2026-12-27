"use client";

import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PasswordInputProps extends Omit<
  ComponentProps<typeof Input>,
  "type"
> {
  readonly showLabel?: string;
  readonly hideLabel?: string;
}

export function PasswordInput({
  className,
  showLabel,
  hideLabel,
  disabled,
  ...props
}: PasswordInputProps) {
  const tCommon = useTranslations("common");
  const [visible, setVisible] = useState(false);

  const resolvedShow = showLabel ?? tCommon("showPassword");
  const resolvedHide = hideLabel ?? tCommon("hidePassword");

  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={cn("pr-10", className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled}
        aria-label={visible ? resolvedHide : resolvedShow}
        aria-pressed={visible}
        onClick={() => setVisible((prev) => !prev)}
        className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
      >
        {visible ? (
          <EyeOff aria-hidden="true" className="size-4" />
        ) : (
          <Eye aria-hidden="true" className="size-4" />
        )}
      </Button>
    </div>
  );
}
