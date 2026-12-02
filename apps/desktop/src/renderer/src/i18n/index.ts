import type { UiLocale } from "@picode/protocol";
import { useSettingsStore } from "../stores/settings-store";
import { type AppMessages, enMessages } from "./en";
import { zhCnMessages } from "./zh-cn";

export type { AppMessages };

export function getMessages(locale: UiLocale): AppMessages {
  return locale === "zh-CN" ? zhCnMessages : enMessages;
}

export function useI18n(): AppMessages {
  const locale = useSettingsStore((s) => s.locale);
  return getMessages(locale);
}
