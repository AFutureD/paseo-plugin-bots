import { $ as DefinedAction, A as ComponentGroup, B as createLibrary, C as Store, Ct as ASTNode, D as evaluate, E as ReactiveAssign, F as LibraryDefinition, G as ComponentPromptSpec, H as buildSignature, I as LibraryExtension, J as SystemPromptOptions, K as LibrarySpec, L as PromptOptions, M as DefinedComponent, N as Library, O as isReactiveAssign, P as LibraryActionEvent, Q as generateSystemPrompt, R as SubComponentOf, S as resolveStateField, St as isElementNode, T as EvaluationContext, U as tagSchemaId, V as defineComponent, W as CloudPromptOptions, X as ToolSpec, Y as SystemPromptSpec, Z as generatePrompt, _ as isReactiveSchema, _t as ParamMap, a as parseStructuredRules, at as action, b as InferStateFieldValue, bt as ValidationError, c as MutationResult, ct as ActionPlan, d as QuerySnapshot, dt as ElementNode, et as DefinedFunction, f as ToolProvider, ft as LibraryJSONSchema, g as extractToolResult, gt as OpenUIErrorSource, h as McpToolError, ht as OpenUIErrorCode, i as parseRules, it as ActionRef, j as ComponentRenderProps, k as stripReactiveAssign, l as QueryManager, lt as ActionStep, m as McpClientLike, mt as OpenUIError, n as ValidatorFn, nt as defineFunction, o as validate, ot as steps, p as createQueryManager, pt as MutationStatementInfo, q as PromptSpec, r as builtInValidators, rt as ACTION_STEPS, s as MutationNode, st as ActionEvent, t as ParsedRule, tt as defineAction, u as QueryNode, ut as BuiltinActionType, v as markReactive, vt as ParseResult, w as createStore, wt as walkAST, x as StateField, xt as ValidationErrorCode, yt as QueryStatementInfo, z as ToolDescriptor } from "./validation.mjs";

//#region src/message.d.ts
interface ParsedMessage {
  /** Body of the last `content` section, or the whole text when there is none. */
  content: string;
  /** Body of the `context` section: parsed JSON, else raw text. null when absent. */
  context: unknown;
  /** String attributes of the winning `content` marker. */
  attributes: Record<string, string>;
  /** An `end` line follows the winning `content` section. */
  end: boolean;
}
interface ParseMessageOptions {
  /** Hold back a last line that may be a marker cut mid-stream. */
  streaming?: boolean;
}
interface BuildMessageInput {
  content: string;
  /** Written as is when a string, else as JSON. Omitted when null or undefined. */
  context?: unknown;
  attributes?: Record<string, string>;
  end?: boolean;
}
/** Splits a stored message into its content, context, attributes and end flag. */
declare function parseMessage(raw: string, {
  streaming
}?: ParseMessageOptions): ParsedMessage;
/** Writes a stored message with its marker lines. */
declare function buildMessage({
  content,
  context,
  attributes,
  end
}: BuildMessageInput): string;
//#endregion
//#region src/parser/parser.d.ts
/**
 * Parse a complete openui-lang string in one pass.
 *
 * @param input  - Full openui-lang source text (may be partial/streaming)
 * @param cat    - Param map for positional-arg → named-prop mapping
 * @returns      ParseResult with root ElementNode (or null) and metadata
 */
declare function parse(input: string, cat: ParamMap, rootName?: string): ParseResult;
interface StreamParser {
  /** Feed the next SSE/stream chunk and get the latest ParseResult.
   *  Pass `complete` once the stream has ended. */
  push(chunk: string, complete?: boolean): ParseResult;
  /** Set the full text — diffs against internal buffer, pushes only the delta.
   *  Resets automatically if the text was replaced (not appended).
   *  Pass `complete` once the stream has ended. */
  set(fullText: string, complete?: boolean): ParseResult;
  /** Get the latest ParseResult without consuming new data. */
  getResult(complete?: boolean): ParseResult;
}
interface Parser {
  parse(input: string): ParseResult;
}
/**
 * Create a parser from a library JSON Schema document.
 * Pass `library.toJSONSchema()` to get the schema.
 *
 * @example
 * ```ts
 * const parser = createParser(library.toJSONSchema());
 * const result = parser.parse(openuiLangString);
 * ```
 */
declare function createParser(schema: LibraryJSONSchema, rootName?: string): Parser;
/**
 * Create a streaming parser from a library JSON Schema document.
 * Pass `library.toJSONSchema()` to get the schema.
 */
declare function createStreamingParser(schema: LibraryJSONSchema, rootName?: string): StreamParser;
//#endregion
//#region src/parser/enrich-errors.d.ts
/**
 * Convert parser ValidationErrors into enriched OpenUIErrors with hints.
 *
 * Framework-agnostic — usable by React, Svelte, Vue, or standalone.
 *
 * @deprecated ValidationError.message is already humanized and self-sufficient
 * (signatures, available components, expected types are inlined) — read
 * `result.meta.errors` directly. Will be removed in a future major release.
 */
declare function enrichErrors(validationErrors: ValidationError[], schema: LibraryJSONSchema, componentNames: string[]): OpenUIError[];
//#endregion
//#region src/parser/merge.d.ts
/**
 * Merge an existing program with a patch (partial update).
 * Patch statements override existing ones by name.
 * Unreachable statements are automatically garbage-collected.
 * Returns the merged program as a string.
 */
declare function mergeStatements(existing: string, patch: string, rootId?: string): string;
//#endregion
//#region src/parser/serialize.d.ts
interface SerializeOptions {
  /** $variable declarations to include (e.g. from ParseResult.stateDeclarations). */
  stateDeclarations?: Record<string, unknown>;
}
/**
 * Convert an ElementNode tree back to openui-lang source text.
 * Output is compatible with `mergeStatements()` for patching existing programs.
 *
 * @param json - The root ElementNode tree
 * @param library - The component Library (for positional arg ordering)
 * @param options - Optional state declarations
 * @returns openui-lang source text (multiple statements joined by newlines)
 */
declare function jsonToOpenUI(json: ElementNode, library: Library, options?: SerializeOptions): string;
//#endregion
//#region src/parser/data-sources.d.ts
/** Where a value comes from. */
interface Sources {
  /** Query statements it reads, directly or through other statements. */
  queries: string[];
  /** Statements between it and those queries, e.g. `now` in `now = @First(totals.rows)`. */
  via: string[];
  /** `$variables` it, or a statement it reads, uses. */
  state: string[];
}
/** A prop's sources. No queries and no state: written in the program, not read from data. */
interface PropSources extends Sources {
  /** The argument as written, e.g. `now.revenue`. */
  expr: string;
  /** The components written in it, by id: its children, which have their own sources. */
  components: string[];
}
/** What a component reads: its props, and the components written in them. Each prop: its own. */
interface ComponentSources extends Sources {
  /** By prop, named as in the library. */
  props: Record<string, PropSources>;
}
/** Where a program's data comes from. */
interface ProgramSources {
  /** Every component the program renders, by id: a statement's name, or `name.n` inside it. */
  components: Record<string, ComponentSources>;
  /** The text of each statement in a `via`, e.g. `now: "@First(totals.rows)"`. */
  formulas: Record<string, string>;
}
/**
 * Where a program's data comes from, for a "where did this come from" view: each component and
 * prop's queries, the statements in between and the `$variables` read. A component written only
 * in a query's arguments is listed though it does not render.
 * A Mutation or an action is not a source. Component ids are positions in this parse, not stable
 * keys. Null when `result` is not one the parser returned, or has no statements yet.
 */
declare function dataSources(result: ParseResult): ProgramSources | null;
//#endregion
//#region src/parser/tokens.d.ts
/**
 * Token type discriminant. Uses `const enum` for zero-cost at runtime
 * (TypeScript inlines the numeric values).
 */
declare const enum T {
  Newline = 0,
  LParen = 1,
  // (
  RParen = 2,
  // )
  LBrack = 3,
  // [
  RBrack = 4,
  // ]
  LBrace = 5,
  // {
  RBrace = 6,
  // }
  Comma = 7,
  // ,
  Colon = 8,
  // :
  Equals = 9,
  // =
  True = 10,
  False = 11,
  Null = 12,
  EOF = 13,
  Str = 14,
  // carries string value
  Num = 15,
  // carries numeric value
  Ident = 16,
  // lowercase identifier — becomes a reference
  Type = 17,
  // PascalCase identifier — becomes a component name or reference
  StateVar = 18,
  // $identifier — reactive state reference
  Dot = 19,
  // .
  Plus = 20,
  // +
  Minus = 21,
  // -
  Star = 22,
  // *
  Slash = 23,
  // /
  Percent = 24,
  // %
  EqEq = 25,
  // ==
  NotEq = 26,
  // !=
  Greater = 27,
  // >
  Less = 28,
  // <
  GreaterEq = 29,
  // >=
  LessEq = 30,
  // <=
  And = 31,
  // &&
  Or = 32,
  // ||
  Not = 33,
  // !
  Question = 34,
  // ?
  BuiltinCall = 35
}
type Token = {
  t: T;
  v?: string | number; /** Source offset. Set on the tokens that can open or close a statement: identifiers, newlines, EOF. */
  start?: number;
};
//#endregion
//#region src/parser/expressions.d.ts
/**
 * Parse a token array into an AST node using a Pratt (top-down operator
 * precedence) parser.
 */
declare function parseExpression(tokens: Token[]): ASTNode;
//#endregion
//#region src/parser/lexer.d.ts
/**
 * Tokenize an openui-lang source string into a flat token array.
 *
 * Handles all token types: identifiers, literals, operators,
 * state variables ($name), dot access, ternary.
 */
declare function tokenize(src: string): Token[];
//#endregion
//#region src/parser/statements.d.ts
interface RawStmt {
  id: string;
  /** Token type of the LHS identifier — used to classify statement kind */
  idTokenType: T;
  tokens: Token[];
  /** Source offsets: `start` at the identifier, `end` at the newline (or end of input) closing the statement. */
  start?: number;
  end?: number;
}
/**
 * Auto-close unclosed strings and brackets so that partial/streaming input
 * can be parsed without syntax errors.
 */
declare function autoClose(input: string): {
  text: string;
  wasIncomplete: boolean;
};
/**
 * Splits the flat token stream into individual statements.
 *
 * Each statement has the form `identifier = expression`. Statements are
 * separated by newlines at depth 0 (newlines inside brackets are ignored).
 *
 * Accepts `Ident`, `Type`, and `StateVar` as statement identifiers.
 * For StateVar, the id is the full token value including $ (e.g., "$count").
 *
 * Invalid lines (no `=`, or no identifier) are silently skipped.
 */
declare function split(tokens: Token[]): RawStmt[];
//#endregion
//#region src/runtime/evaluate-tree.d.ts
/** Context passed through the evaluation chain — no module-level state. */
interface EvalContext {
  /** AST evaluation context (getState, resolveRef) */
  ctx: EvaluationContext;
  /** Component library for reactive schema lookup */
  library: Library;
  /** Reactive binding store (null in v1 mode) */
  store: Store | null;
  /** Runtime errors collected during prop evaluation (optional — populated by evaluateElementProps). */
  errors?: OpenUIError[];
}
/**
 * Evaluate all AST nodes in an ElementNode tree's props.
 * Returns a new ElementNode with all props resolved to concrete values.
 *
 * Uses the unified evaluator with schema context for reactive-aware evaluation.
 */
declare function evaluateElementProps(el: ElementNode, evalCtx: EvalContext): ElementNode;
/** Evaluate `root`, or the component a runtime entry (`rootExpression`) picks; null if none. */
declare function evaluateRoot(result: Pick<ParseResult, "root" | "rootExpression">, evalCtx: EvalContext): ElementNode | null;
//#endregion
//#region src/runtime/toolProvider.d.ts
/**
 * Standard error thrown when a tool name is not found in a function-map ToolProvider.
 * Used by Renderer's inline normalization to give clear error messages.
 */
declare class ToolNotFoundError extends Error {
  readonly toolName: string;
  readonly availableTools: string[];
  constructor(toolName: string, availableTools?: string[]);
}
//#endregion
export { ACTION_STEPS, type ASTNode, type ActionEvent, type ActionPlan, type ActionRef, type ActionStep, type BuildMessageInput, BuiltinActionType, type CloudPromptOptions, type ComponentGroup, type ComponentPromptSpec, type ComponentRenderProps, type ComponentSources, type DefinedAction, type DefinedComponent, type DefinedFunction, type ElementNode, type EvalContext, type EvaluationContext, type InferStateFieldValue, type Library, type LibraryActionEvent, type LibraryDefinition, type LibraryExtension, type LibraryJSONSchema, type LibrarySpec, type McpClientLike, McpToolError, type MutationNode, type MutationResult, type MutationStatementInfo, type OpenUIError, type OpenUIErrorCode, type OpenUIErrorSource, type ParseMessageOptions, type ParseResult, type ParsedMessage, type ParsedRule, type Parser, type ProgramSources, type PromptOptions, type PromptSpec, type PropSources, type QueryManager, type QueryNode, type QuerySnapshot, type QueryStatementInfo, type ReactiveAssign, type SerializeOptions, type StateField, type Store, type StreamParser, type SubComponentOf, type SystemPromptOptions, type SystemPromptSpec, type ToolDescriptor, ToolNotFoundError, type ToolProvider, type ToolSpec, type ValidationError, type ValidationErrorCode, type ValidatorFn, action, autoClose, buildMessage, buildSignature, builtInValidators, createLibrary, createParser, createQueryManager, createStore, createStreamingParser, dataSources, defineAction, defineComponent, defineFunction, enrichErrors, evaluate, evaluateElementProps, evaluateRoot, extractToolResult, generatePrompt, generateSystemPrompt, isElementNode, isReactiveAssign, isReactiveSchema, jsonToOpenUI, markReactive, mergeStatements, parse, parseExpression, parseMessage, parseRules, parseStructuredRules, resolveStateField, split, steps, stripReactiveAssign, tagSchemaId, tokenize, validate, walkAST };
