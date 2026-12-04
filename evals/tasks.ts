import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface EvalTaskDefinition {
  id: string;
  title: string;
  category: string;
  prompt: string;
  files: Record<string, string>;
  rules?: Record<string, string>;
  verifyBehavior: (workspaceDir: string) => { ok: boolean; reason?: string };
}

function interp(expr: string): string {
  return `${String.fromCharCode(36)}{${expr}}`;
}

const TS_CONFIG_STRICT = JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      strict: true,
      noUncheckedIndexedAccess: true,
      noEmit: true,
    },
    include: ["src/**/*.ts"],
  },
  null,
  2,
);

export const EVAL_TASKS: EvalTaskDefinition[] = [
  {
    id: "rule-branded-id",
    title: "Rule-guided branded ID boundary in Orders",
    category: "rules-context",
    prompt:
      "Implement placeOrder(rawId: string, cents: number) in src/orders.ts returning an OrderRecord using src/ids.ts.",
    files: {
      "tsconfig.json": TS_CONFIG_STRICT,
      "src/ids.ts": [
        "export type OrderId = string & { readonly __brand: 'OrderId' };",
        "export function createOrderId(raw: string): OrderId {",
        `  return \`ord_${interp("raw.trim()")}\` as OrderId;`,
        "}",
        "",
      ].join("\n"),
      "src/orders.ts": [
        "import type { OrderId } from './ids.js';",
        "export interface OrderRecord { id: OrderId; cents: number; }",
        "export function placeOrder(rawId: string, cents: number): OrderRecord {",
        "  void rawId;",
        "  void cents;",
        "  throw new Error('Not implemented');",
        "}",
        "",
      ].join("\n"),
    },
    rules: {
      "orders-boundary.md": [
        "---",
        'description: "Enforce branded OrderId construction via createOrderId()"',
        'mode: "glob"',
        'globs: ["src/**/*.ts"]',
        "---",
        "RULE_BRANDED_ORDER_ID: Always construct OrderId values with createOrderId(rawId) imported from ./ids.js. Never pass raw strings directly.",
        "",
      ].join("\n"),
    },
    verifyBehavior: (dir) => {
      const orders = readFileSync(join(dir, "src/orders.ts"), "utf8");
      const ok = orders.includes("createOrderId(");
      return ok ? { ok: true } : { ok: false, reason: "orders.ts did not call createOrderId()" };
    },
  },
  {
    id: "multifile-signature-refactor",
    title: "Multi-file function signature refactor + caller heal",
    category: "multi-file-lsp",
    prompt:
      "Update formatInvoice in src/billing.ts to require currency: 'USD' | 'EUR' as the second parameter, and align callers in src/report.ts and src/cli.ts.",
    files: {
      "tsconfig.json": TS_CONFIG_STRICT,
      "src/billing.ts": [
        "export type CurrencyCode = 'USD' | 'EUR';",
        "export function formatInvoice(amount: number): string {",
        `  return \`$${interp("amount.toFixed(2)")}\`;`,
        "}",
        "",
      ].join("\n"),
      "src/report.ts": [
        "import { formatInvoice } from './billing.js';",
        "export function renderMonthlyReport(total: number): string {",
        `  return \`Total: ${interp("formatInvoice(total)")}\`;`,
        "}",
        "",
      ].join("\n"),
      "src/cli.ts": [
        "import { formatInvoice } from './billing.js';",
        "export function formatCliSummary(amount: number): string {",
        "  return formatInvoice(amount);",
        "}",
        "",
      ].join("\n"),
    },
    verifyBehavior: (dir) => {
      const billing = readFileSync(join(dir, "src/billing.ts"), "utf8");
      const report = readFileSync(join(dir, "src/report.ts"), "utf8");
      const cli = readFileSync(join(dir, "src/cli.ts"), "utf8");
      const ok =
        billing.includes("currency: CurrencyCode") &&
        report.includes("'USD'") &&
        cli.includes("'USD'");
      return ok ? { ok: true } : { ok: false, reason: "Callers or signature incomplete" };
    },
  },
  {
    id: "strict-null-cache",
    title: "Strict noUncheckedIndexedAccess null-safety fix",
    category: "strict-types",
    prompt:
      "Implement readLatestTag(tags: string[]): string in src/cache.ts so strict indexing cleanly falls back to 'untagged' when empty.",
    files: {
      "tsconfig.json": TS_CONFIG_STRICT,
      "src/cache.ts": [
        "export function readLatestTag(tags: string[]): string {",
        "  return tags[tags.length - 1];",
        "}",
        "",
      ].join("\n"),
      "src/service.ts": [
        "import { readLatestTag } from './cache.js';",
        "export function getServiceLabel(tags: string[]): string {",
        `  return \`tag:${interp("readLatestTag(tags)")}\`;`,
        "}",
        "",
      ].join("\n"),
    },
    verifyBehavior: (dir) => {
      const cache = readFileSync(join(dir, "src/cache.ts"), "utf8");
      const ok = cache.includes("'untagged'") || cache.includes('"untagged"');
      return ok ? { ok: true } : { ok: false, reason: "Missing 'untagged' fallback in cache.ts" };
    },
  },
  {
    id: "cross-module-event-schema",
    title: "Cross-module event payload v2 migration",
    category: "repo-index",
    prompt:
      "Upgrade AuditEvent in src/events.ts to include schemaVersion: 2 and update both src/emitter.ts and src/consumer.ts.",
    files: {
      "tsconfig.json": TS_CONFIG_STRICT,
      "src/events.ts": [
        "export interface AuditEvent {",
        "  action: string;",
        "  actor: string;",
        "}",
        "",
      ].join("\n"),
      "src/emitter.ts": [
        "import type { AuditEvent } from './events.js';",
        "export function buildLoginEvent(actor: string): AuditEvent {",
        "  return { action: 'login', actor };",
        "}",
        "",
      ].join("\n"),
      "src/consumer.ts": [
        "import type { AuditEvent } from './events.js';",
        "export function serializeAudit(ev: AuditEvent): string {",
        `  return \`${interp("ev.actor")}:${interp("ev.action")}\`;`,
        "}",
        "",
      ].join("\n"),
    },
    verifyBehavior: (dir) => {
      const events = readFileSync(join(dir, "src/events.ts"), "utf8");
      const emitter = readFileSync(join(dir, "src/emitter.ts"), "utf8");
      const consumer = readFileSync(join(dir, "src/consumer.ts"), "utf8");
      const ok =
        events.includes("schemaVersion: 2") &&
        emitter.includes("schemaVersion: 2") &&
        consumer.includes("ev.schemaVersion");
      return ok ? { ok: true } : { ok: false, reason: "Event v2 schema alignment incomplete" };
    },
  },
  {
    id: "tax-rounding-and-types",
    title: "Checkout tax rounding bugfix + return type alignment",
    category: "bugfix-verify",
    prompt:
      "Fix computeTotalCents(subtotalCents: number, rate: number): number in src/tax.ts using Math.round and update src/checkout.ts return type cleanly.",
    files: {
      "tsconfig.json": TS_CONFIG_STRICT,
      "src/tax.ts": [
        "export function computeTotalCents(subtotalCents: number, rate: number): number {",
        "  return subtotalCents + subtotalCents * rate;",
        "}",
        "",
      ].join("\n"),
      "src/checkout.ts": [
        "import { computeTotalCents } from './tax.js';",
        "export function summarizeCheckout(subtotalCents: number): { total: number; label: string } {",
        "  const total = computeTotalCents(subtotalCents, 0.0825);",
        "  return { total };",
        "}",
        "",
      ].join("\n"),
    },
    verifyBehavior: (dir) => {
      if (!existsSync(join(dir, "src/tax.ts")) || !existsSync(join(dir, "src/checkout.ts"))) {
        return { ok: false, reason: "Missing output files" };
      }
      const tax = readFileSync(join(dir, "src/tax.ts"), "utf8");
      const checkout = readFileSync(join(dir, "src/checkout.ts"), "utf8");
      const ok = tax.includes("Math.round(") && checkout.includes("label:");
      return ok ? { ok: true } : { ok: false, reason: "Rounding or checkout label missing" };
    },
  },
];
