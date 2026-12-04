import type { McpExposureMode, McpServerScope, McpTransport } from "@picode/protocol";
import { Plug, Plus, Power, Trash2, Wrench } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { useSettingsStore } from "../../stores/settings-store";

export function McpTab() {
  const t = useI18n();
  const mcpState = useSettingsStore((s) => s.mcpState);
  const saving = useSettingsStore((s) => s.saving);
  const hydrateMcpState = useSettingsStore((s) => s.hydrateMcpState);
  const saveMcpServer = useSettingsStore((s) => s.saveMcpServer);
  const toggleMcpServer = useSettingsStore((s) => s.toggleMcpServer);
  const deleteMcpServer = useSettingsStore((s) => s.deleteMcpServer);

  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<McpServerScope>("global");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [exposure, setExposure] = useState<McpExposureMode>("direct");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    void hydrateMcpState();
  }, [hydrateMcpState]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    const parsedArgs = argsText.trim().split(/\s+/).filter(Boolean);

    await saveMcpServer({
      name: trimmedName,
      scope,
      transport,
      enabled: true,
      exposure,
      ...(transport === "stdio"
        ? { command: command.trim(), args: parsedArgs }
        : { url: url.trim() }),
      ...(description.trim() ? { description: description.trim() } : {}),
    });

    setShowAddForm(false);
    setName("");
    setCommand("");
    setArgsText("");
    setUrl("");
    setDescription("");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--pc-border)] pb-2.5">
        <div>
          <h3 className="text-sm font-semibold text-[var(--pc-text-bright)]">
            {t.settings.mcpTitle}
          </h3>
          <p className="mt-0.5 text-[11px] text-[var(--pc-text-muted)]">{t.settings.mcpSubtitle}</p>
        </div>

        <button
          type="button"
          data-testid="mcp-add-btn"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="flex items-center gap-1 rounded-[3px] bg-[var(--pc-accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t.settings.mcpAddServer}</span>
        </button>
      </div>

      {showAddForm && (
        <form
          data-testid="mcp-add-form"
          onSubmit={(e) => void handleSave(e)}
          className="space-y-3 rounded-[4px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] p-3"
        >
          <div className="grid grid-cols-3 gap-2.5">
            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpNameLabel}
              </span>
              <input
                required
                data-testid="mcp-name-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. sqlite"
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpScopeLabel}
              </span>
              <select
                data-testid="mcp-scope-select"
                value={scope}
                onChange={(e) => setScope(e.target.value as McpServerScope)}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              >
                <option value="global">Global (~/.pi/mcp.json)</option>
                <option value="project">Workspace (.pi/mcp.json)</option>
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpTransportLabel}
              </span>
              <select
                data-testid="mcp-transport-select"
                value={transport}
                onChange={(e) => setTransport(e.target.value as McpTransport)}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              >
                <option value="stdio">stdio</option>
                <option value="http">http</option>
              </select>
            </label>
          </div>

          {transport === "stdio" ? (
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.mcpCommandLabel}
                </span>
                <input
                  required
                  data-testid="mcp-command-input"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="npx"
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 font-mono text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1 block text-[var(--pc-text-muted)]">
                  {t.settings.mcpArgsLabel}
                </span>
                <input
                  data-testid="mcp-args-input"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-filesystem ."
                  className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 font-mono text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
                />
              </label>
            </div>
          ) : (
            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpUrlLabel}
              </span>
              <input
                required
                type="url"
                data-testid="mcp-url-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/mcp"
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 font-mono text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpExposureLabel}
              </span>
              <select
                value={exposure}
                onChange={(e) => setExposure(e.target.value as McpExposureMode)}
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              >
                <option value="direct">direct (expose tools to chat)</option>
                <option value="codemode">codemode</option>
                <option value="deferred">deferred</option>
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-[var(--pc-text-muted)]">
                {t.settings.mcpDescLabel}
              </span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description..."
                className="w-full rounded-[3px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-input)] px-2 py-1 text-xs text-[var(--pc-text-bright)] outline-none focus:border-[var(--pc-accent)]"
              />
            </label>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              data-testid="mcp-save-btn"
              disabled={saving}
              className="rounded-[3px] bg-[var(--pc-accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--pc-accent-hover)] disabled:opacity-50"
            >
              {t.settings.saveModelSettingsButton}
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-[3px] border border-[var(--pc-border-strong)] px-3 py-1.5 text-xs text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
            >
              {t.tabs.cancel}
            </button>
          </div>
        </form>
      )}

      {mcpState && mcpState.errors.length > 0 && (
        <div className="rounded-[4px] border border-[var(--pc-danger-border)] bg-[var(--pc-danger-bg)] p-2 text-xs text-[var(--pc-danger-text)]">
          {mcpState.errors.map((err) => (
            <div key={err}>{err}</div>
          ))}
        </div>
      )}

      {!mcpState || mcpState.servers.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--pc-border)] bg-[var(--pc-bg-surface)] px-4 py-6 text-center text-xs text-[var(--pc-text-muted)]">
          {t.settings.mcpEmpty}
        </div>
      ) : (
        <div className="space-y-2">
          {mcpState.servers.map((srv) => (
            <div
              key={`${srv.scope}:${srv.name}`}
              data-testid={`mcp-server-item-${srv.name}`}
              className="rounded-[4px] border border-[var(--pc-border-strong)] bg-[var(--pc-bg-surface)] p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Plug className="h-3.5 w-3.5 shrink-0 text-[var(--pc-accent)]" />
                  <span className="truncate font-semibold text-[var(--pc-text-bright)]">
                    {srv.name}
                  </span>
                  <span className="rounded bg-[var(--pc-bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--pc-text-muted)]">
                    {srv.scope} · {srv.transport}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      srv.status === "connected"
                        ? "bg-[var(--pc-success-bg)] text-[var(--pc-success)]"
                        : srv.status === "disabled"
                          ? "bg-[var(--pc-bg-hover)] text-[var(--pc-text-muted)]"
                          : "bg-[var(--pc-bg-active)] text-[var(--pc-text)]"
                    }`}
                  >
                    {srv.status}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-testid={`mcp-toggle-${srv.name}`}
                    disabled={saving}
                    onClick={() =>
                      void toggleMcpServer({
                        name: srv.name,
                        scope: srv.scope,
                        enabled: !srv.enabled,
                      })
                    }
                    className="flex items-center gap-1 rounded-[3px] border border-[var(--pc-border-strong)] px-2 py-0.5 text-[11px] text-[var(--pc-text)] hover:bg-[var(--pc-bg-hover)]"
                  >
                    <Power className="h-3 w-3" />
                    <span>{srv.enabled ? t.settings.mcpDisable : t.settings.mcpEnable}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`mcp-delete-${srv.name}`}
                    disabled={saving}
                    onClick={() => void deleteMcpServer({ name: srv.name, scope: srv.scope })}
                    className="rounded-[3px] border border-[var(--pc-danger-border)] p-1 text-[var(--pc-danger-text)] hover:bg-[var(--pc-danger-bg)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="mt-1.5 truncate font-mono text-[11px] text-[var(--pc-text-muted)]">
                {srv.transport === "stdio"
                  ? `${srv.command ?? ""} ${(srv.args ?? []).join(" ")}`.trim()
                  : srv.url}
              </div>

              {srv.tools.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {srv.tools.map((toolName) => (
                    <span
                      key={toolName}
                      className="inline-flex items-center gap-1 rounded bg-[var(--pc-bg-input)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--pc-text)]"
                    >
                      <Wrench className="h-2.5 w-2.5 text-[var(--pc-accent)]" />
                      <span>{toolName}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
