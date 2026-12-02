import { FolderOpen, PanelBottom, PanelLeft, PanelRight, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { useChatStore } from "../../stores/chat-store";
import { useSettingsStore } from "../../stores/settings-store";
import { useWorkspaceStore } from "../../stores/workspace-store";

type OpenMenuKind = "file" | "view" | null;

export function TitleBar() {
  const t = useI18n();
  const openSettings = useSettingsStore((s) => s.openSettings);
  const chatVisible = useChatStore((s) => s.panelVisible);
  const toggleChat = useChatStore((s) => s.togglePanel);
  const [openMenu, setOpenMenu] = useState<OpenMenuKind>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const workspace = useWorkspaceStore((s) => s.workspace);
  const activeTabPath = useWorkspaceStore((s) => s.activeTabPath);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const tabsByPath = useWorkspaceStore((s) => s.tabsByPath);
  const explorerVisible = useWorkspaceStore((s) => s.explorerVisible);
  const bottomPanelVisible = useWorkspaceStore((s) => s.bottomPanelVisible);
  const openWorkspaceDialog = useWorkspaceStore((s) => s.openWorkspaceDialog);
  const saveTab = useWorkspaceStore((s) => s.saveTab);
  const saveAllTabs = useWorkspaceStore((s) => s.saveAllTabs);
  const toggleExplorer = useWorkspaceStore((s) => s.toggleExplorer);
  const toggleBottomPanel = useWorkspaceStore((s) => s.toggleBottomPanel);

  const activeTab = activeTabPath ? (tabsByPath[activeTabPath] ?? null) : null;
  const hasDirtyTabs = openTabs.some((p) => tabsByPath[p]?.isDirty);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [openMenu]);

  return (
    <header
      className="pc-drag flex h-[35px] shrink-0 items-center justify-between border-b border-[var(--pc-border)] bg-[var(--pc-bg-titlebar)] pl-3 pr-[142px] text-xs select-none"
      data-testid="titlebar"
    >
      <div ref={menuContainerRef} className="pc-no-drag relative flex items-center gap-1">
        <div className="mr-2 flex items-center gap-1.5 font-semibold tracking-tight text-[var(--pc-text-bright)]">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-[3px] bg-[var(--pc-accent)] text-[10px] font-bold text-white">
            π
          </span>
          <span>{t.app.name}</span>
        </div>

        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === "file" ? null : "file"))}
          className={`rounded px-2 py-1 text-xs transition-colors ${
            openMenu === "file"
              ? "bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
              : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
          }`}
        >
          {t.menu.file}
        </button>

        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === "view" ? null : "view"))}
          className={`rounded px-2 py-1 text-xs transition-colors ${
            openMenu === "view"
              ? "bg-[var(--pc-bg-active)] text-[var(--pc-text-bright)]"
              : "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
          }`}
        >
          {t.menu.view}
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            void openWorkspaceDialog();
          }}
          className="ml-1 flex items-center gap-1.5 rounded px-2 py-1 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
        >
          <FolderOpen className="h-3.5 w-3.5 text-[var(--pc-text-muted)]" />
          <span>{workspace ? workspace.name : t.menu.openFolderShort}</span>
        </button>

        {openMenu === "file" && (
          <div className="absolute top-8 left-0 z-50 w-52 rounded border border-[var(--pc-border-strong)] bg-[var(--pc-bg-menu)] py-1 shadow-xl">
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void openWorkspaceDialog();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white"
            >
              <span>{t.menu.openFolder}</span>
            </button>
            <div className="my-1 border-t border-[var(--pc-border)]" />
            <button
              type="button"
              disabled={!activeTab?.isDirty}
              onClick={() => {
                setOpenMenu(null);
                void saveTab();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <span>{t.menu.save}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+S</span>
            </button>
            <button
              type="button"
              disabled={!hasDirtyTabs}
              onClick={() => {
                setOpenMenu(null);
                void saveAllTabs();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <span>{t.menu.saveAll}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+Shift+S</span>
            </button>
            <div className="my-1 border-t border-[var(--pc-border)]" />
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                openSettings("providers");
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white"
            >
              <span>{t.menu.settings}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+,</span>
            </button>
          </div>
        )}

        {openMenu === "view" && (
          <div className="absolute top-8 left-16 z-50 w-52 rounded border border-[var(--pc-border-strong)] bg-[var(--pc-bg-menu)] py-1 shadow-xl">
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                toggleExplorer();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white"
            >
              <span>{t.menu.toggleExplorer}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+B</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                toggleBottomPanel();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white"
            >
              <span>{t.menu.togglePanel}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+`</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                toggleChat();
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-selection)] hover:text-white"
            >
              <span>{t.menu.toggleChat}</span>
              <span className="text-[11px] text-[var(--pc-text-muted)]">Ctrl+L</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-center px-4">
        <span className="truncate text-xs text-[var(--pc-text-muted)]">
          {workspace ? workspace.rootPath : t.app.name}
        </span>
      </div>

      <div className="pc-no-drag flex items-center gap-1">
        <button
          type="button"
          title={`${t.menu.toggleExplorer} (Ctrl+B)`}
          onClick={toggleExplorer}
          className={`rounded p-1 transition-colors ${
            explorerVisible
              ? "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
              : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)]"
          }`}
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={`${t.menu.togglePanel} (Ctrl+\`)`}
          onClick={toggleBottomPanel}
          className={`rounded p-1 transition-colors ${
            bottomPanelVisible
              ? "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
              : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)]"
          }`}
        >
          <PanelBottom className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-testid="toggle-chat-btn"
          title={`${t.menu.toggleChat} (Ctrl+L)`}
          onClick={toggleChat}
          className={`rounded p-1 transition-colors ${
            chatVisible
              ? "text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
              : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-bg-hover)]"
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-testid="open-settings-btn"
          title={`${t.settings.title} (Ctrl+,)`}
          onClick={() => openSettings("providers")}
          className="rounded p-1 text-[var(--pc-text)] transition-colors hover:bg-[var(--pc-bg-hover)] hover:text-[var(--pc-text-bright)]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
