import { CheckCircle2 } from "lucide-react";
import { useI18n } from "../../i18n";

export function ProblemsView() {
  const t = useI18n();
  return (
    <div
      data-testid="problems-container"
      className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[var(--pc-bg-sidebar)] px-4 text-xs text-[var(--pc-text-muted)]"
    >
      <CheckCircle2 className="h-5 w-5 text-[var(--pc-text-muted)] opacity-60" />
      <p>{t.panel.noProblems}</p>
    </div>
  );
}
