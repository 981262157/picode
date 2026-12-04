import { type Static, Type } from "typebox";

export const RuleModeSchema = Type.Union([
  Type.Literal("always"),
  Type.Literal("glob"),
  Type.Literal("intelligent"),
  Type.Literal("manual"),
]);
export type RuleMode = Static<typeof RuleModeSchema>;

export const RuleSourceSchema = Type.Union([
  Type.Literal("agents-md"),
  Type.Literal("project-rule"),
  Type.Literal("global-rule"),
]);
export type RuleSource = Static<typeof RuleSourceSchema>;

export const ProjectRuleSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  source: RuleSourceSchema,
  relPath: Type.String(),
  description: Type.String(),
  mode: RuleModeSchema,
  globs: Type.Array(Type.String()),
  body: Type.String(),
  estimatedTokens: Type.Integer({ minimum: 0 }),
});
export type ProjectRule = Static<typeof ProjectRuleSchema>;

export const ContextPriorityTierSchema = Type.Union([
  Type.Literal("P0"),
  Type.Literal("P1"),
  Type.Literal("P2"),
  Type.Literal("P3"),
]);
export type ContextPriorityTier = Static<typeof ContextPriorityTierSchema>;

export const ContextItemKindSchema = Type.Union([
  Type.Literal("rule"),
  Type.Literal("rule_index"),
  Type.Literal("explicit"),
  Type.Literal("diagnostics"),
  Type.Literal("retrieval"),
  Type.Literal("anchor"),
]);
export type ContextItemKind = Static<typeof ContextItemKindSchema>;

export const ContextPackItemSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  tier: ContextPriorityTierSchema,
  kind: ContextItemKindSchema,
  title: Type.String({ minLength: 1 }),
  relPath: Type.Optional(Type.String()),
  content: Type.String(),
  tokens: Type.Integer({ minimum: 0 }),
});
export type ContextPackItem = Static<typeof ContextPackItemSchema>;

export const ContextPackResultSchema = Type.Object({
  items: Type.Array(ContextPackItemSchema),
  droppedIds: Type.Array(Type.String()),
  totalTokens: Type.Integer({ minimum: 0 }),
  budgetTokens: Type.Integer({ minimum: 0 }),
  systemPromptAddon: Type.String(),
  userContextPrefix: Type.String(),
});
export type ContextPackResult = Static<typeof ContextPackResultSchema>;

export const SymbolKindSchema = Type.Union([
  Type.Literal("function"),
  Type.Literal("class"),
  Type.Literal("interface"),
  Type.Literal("type"),
  Type.Literal("const"),
  Type.Literal("enum"),
  Type.Literal("heading"),
]);
export type IndexedSymbolKind = Static<typeof SymbolKindSchema>;

export const IndexedSymbolSchema = Type.Object({
  relPath: Type.String(),
  name: Type.String({ minLength: 1 }),
  kind: SymbolKindSchema,
  line: Type.Integer({ minimum: 1 }),
  signature: Type.String(),
});
export type IndexedSymbol = Static<typeof IndexedSymbolSchema>;
