"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import {
  formatHumanError,
  formatWorkerError,
  type ErrorTranslateFn,
  type FormatErrorOptions,
  type HumanErrorPresentation,
} from "./human-errors";

export function useHumanError() {
  const t = useTranslations("errors");
  const translate: ErrorTranslateFn = useCallback(
    (key, values) => t(key, values),
    [t],
  );

  const presentError = useCallback(
    (error: unknown, options?: FormatErrorOptions): HumanErrorPresentation =>
      formatHumanError(error, translate, options),
    [translate],
  );

  const presentWorkerError = useCallback(
    (
      errorCode: string | null | undefined,
      rawMessage: string | null | undefined,
      options?: FormatErrorOptions,
    ): HumanErrorPresentation =>
      formatWorkerError(errorCode, rawMessage, translate, options),
    [translate],
  );

  return {
    presentError,
    presentWorkerError,
    tErrors: t,
  };
}
