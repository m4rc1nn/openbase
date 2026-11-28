"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { setLocale } from "@/i18n/actions";
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  isSupportedLocale,
} from "@/i18n/config";

export function LocaleSwitcher() {
  const locale = useLocale();
  const t = useTranslations("locale");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const currentLocale = isSupportedLocale(locale) ? locale : "en";

  const handleLocaleChange = (nextValue: string | null) => {
    if (!isSupportedLocale(nextValue) || nextValue === currentLocale) {
      return;
    }
    startTransition(async () => {
      await setLocale(nextValue);
      router.refresh();
    });
  };

  return (
    <Select
      value={currentLocale}
      onValueChange={handleLocaleChange}
      disabled={isPending}
    >
      <SelectTrigger
        size="sm"
        aria-label={t("switchLanguage")}
        className="w-auto min-w-22 gap-1.5 sm:w-28"
      >
        <Languages
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
        <SelectValue>{LOCALE_LABELS[currentLocale]}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {SUPPORTED_LOCALES.map((item) => (
          <SelectItem key={item} value={item}>
            {t(item)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
