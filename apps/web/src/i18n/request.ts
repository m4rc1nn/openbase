import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import {
  LOCALE_COOKIE_NAME,
  isSupportedLocale,
  negotiateLocaleFromHeader,
  type AppLocale,
} from "./config";

async function loadMessages(locale: AppLocale) {
  switch (locale) {
    case "pl":
      return (await import("../../messages/pl.json")).default;
    case "en":
      return (await import("../../messages/en.json")).default;
  }
}

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;

  let locale: AppLocale;
  if (isSupportedLocale(cookieLocale)) {
    locale = cookieLocale;
  } else {
    const headerStore = await headers();
    locale = negotiateLocaleFromHeader(headerStore.get("accept-language"));
  }

  return {
    locale,
    messages: await loadMessages(locale),
  };
});
