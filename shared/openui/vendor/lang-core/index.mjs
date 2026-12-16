// Vendored from @openuidev/lang-core@1.3.0 (MIT, see LICENSE). Changes: imports of "zod/v4" and
// "zod/v4/core" point at "zod" (the Paseo app gives plugin client code only that module), chunk files
// are renamed, source map comments are removed.
import { $ as tagSchemaId, A as buildMessage, B as isBuiltin, C as evaluate, D as walkAST, E as isASTNode, F as BUILTINS, G as assertV4Schema, H as steps, I as BUILTIN_STEPS, J as getUnionOptions, K as buildSignature, L as RESERVED_CALLS, M as recordSystemPromptGeneration, N as ACTION_DEFS, O as BuiltinActionType, P as ACTION_STEPS, Q as tagPromptName, R as action, S as parseExpression, T as stripReactiveAssign, U as defineAction, V as isReservedCall, W as defineFunction, X as jsonSchemaNames, Y as getZodDef, Z as schemaSignature, _ as parsedStatements, a as createStore, b as split, c as McpToolError, d as evaluateRoot, et as unwrap, f as enrichErrors, g as parse, h as createStreamingParser, i as validate, j as parseMessage, k as isElementNode, l as extractToolResult, m as createParser, n as parseRules, nt as markReactive, o as createQueryManager, p as compileSchema, q as copySchemaTags, r as parseStructuredRules, s as ToolNotFoundError, t as builtInValidators, tt as isReactiveSchema, u as evaluateElementProps, v as stripFences, w as isReactiveAssign, x as tokenize, y as autoClose, z as getCallDefs } from "./validation.mjs";
import { object } from "zod";
import * as z$1 from "zod";
//#region src/extend.ts
const fail = (message) => {
	throw new Error(`[extend] ${message}`);
};
function extendDefinition(base, ext) {
	const changes = applyComponentVerbs(base, ext.components);
	const placements = placeInSlots(changes, findContentSlots(changes));
	return {
		...base,
		id: void 0,
		components: rebuildComponents(changes, placements),
		componentGroups: withoutRemoved(base.componentGroups, changes.removed),
		functions: [...base.functions ?? [], ...ext.functions?.add ?? []],
		actions: [...base.actions ?? [], ...ext.actions?.add ?? []]
	};
}
function applyComponentVerbs(base, verbs = {}) {
	const byName = new Map(base.components.map((c) => [c.name, c]));
	const nameOf = new Map(base.components.map((c) => [c.props, c.name]));
	const slotRequests = /* @__PURE__ */ new Map();
	const touched = /* @__PURE__ */ new Set();
	const put = (comp) => {
		byName.set(comp.name, comp);
		nameOf.set(comp.props, comp.name);
		touched.add(comp.name);
	};
	for (const entry of verbs.add ?? []) {
		const { component, slots } = "slots" in entry ? entry : {
			component: entry,
			slots: void 0
		};
		const name = component.name;
		if (byName.has(name)) fail(`Component "${name}" already exists. Use override.`);
		if (slots?.length === 0) fail(`"slots" for "${name}" is empty. Omit it to only list it.`);
		put(component);
		if (slots) slotRequests.set(name, slots);
	}
	const overridden = /* @__PURE__ */ new Set();
	for (const comp of verbs.override ?? []) {
		if (!byName.has(comp.name)) fail(`Cannot override "${comp.name}": not in the library. Use add.`);
		if (overridden.has(comp.name)) fail(`Component "${comp.name}" is overridden twice.`);
		overridden.add(comp.name);
		put(comp);
	}
	const removed = new Set(verbs.remove);
	for (const name of removed) {
		if (touched.has(name)) fail(`Cannot remove "${name}": it is added or overridden in the same call.`);
		if (!byName.delete(name)) fail(`Cannot remove "${name}": not in the library.`);
		if (name === base.root) fail(`Cannot remove "${name}": it is the library root.`);
	}
	return {
		byName,
		nameOf,
		slotRequests,
		removed
	};
}
function slotUnion(schema, nameOf) {
	const inner = unwrap(schema);
	const def = getZodDef(inner);
	if (def?.type === "array") return slotUnion(def.element, nameOf);
	return getUnionOptions(inner)?.some((o) => nameOf.has(o)) ? inner : void 0;
}
function findContentSlots({ byName, nameOf }) {
	const slots = [];
	for (const comp of byName.values()) for (const [prop, schema] of Object.entries(comp.props.shape)) if (slotUnion(schema, nameOf)) slots.push(`${comp.name}.${prop}`);
	return slots;
}
function placeInSlots(changes, slots) {
	const placements = /* @__PURE__ */ new Map();
	for (const [name, requested] of changes.slotRequests) for (const slot of requested) {
		const path = resolveSlot(slot, name, slots, changes.byName);
		const placed = placements.get(path) ?? [];
		if (!placed.includes(name)) placements.set(path, [...placed, name]);
	}
	return placements;
}
function resolveSlot(slot, name, slots, byName) {
	if (slots.includes(slot)) return slot;
	const parent = slot.split(".")[0];
	const candidates = slots.filter((s) => s.startsWith(`${parent}.`));
	if (!slot.includes(".") && candidates.length === 1) return candidates[0];
	const what = `Slot "${slot}" for "${name}"`;
	if (!byName.has(parent)) fail(`${what}: "${parent}" is not in the library.`);
	if (!candidates.length) fail(`${what}: "${parent}" has no content slot. A content slot is a prop whose type is a union of components, or an optional or array of such a union; a single component type (z.array(A.ref), A.ref.optional()) is not one. Declare the prop as a union, such as z.array(z.union([A.ref, B.ref])).`);
	return fail(`${what} must be one content slot. Candidates: ${candidates.join(", ")}.`);
}
function rebuildComponents(changes, placements) {
	const { byName, nameOf, removed } = changes;
	const final = new Map(byName);
	const shapes = /* @__PURE__ */ new Map();
	for (const name of findRebuilt(changes, placements)) {
		const comp = byName.get(name);
		const shape = {};
		const props = cloneSchema(comp.props, { get shape() {
			return shape;
		} });
		final.set(name, {
			...comp,
			props,
			ref: props
		});
		shapes.set(name, shape);
	}
	const finalProps = (name) => final.get(name).props;
	const onlyType = (name, slot) => fail(`Cannot remove "${name}": it is the only type allowed in ${slot.path}.`);
	const rebind = (schema, slot, memo) => {
		const name = nameOf.get(schema);
		if (name !== void 0) {
			if (removed.has(name)) onlyType(name, slot);
			return finalProps(name);
		}
		const def = getZodDef(schema);
		if (!def || def.type === "lazy") return schema;
		if (memo.has(schema)) return memo.get(schema);
		memo.set(schema, schema);
		const walk = (child) => rebind(child, slot, memo);
		const patch = {};
		const options = getUnionOptions(schema);
		const holdsComponents = options?.some((o) => nameOf.has(o));
		for (const [key, value] of Object.entries(def)) {
			if (key === "checks" || holdsComponents && key === "options") continue;
			const next = rebindField(key, value, walk);
			if (!sameField(next, value)) patch[key] = next;
		}
		if (holdsComponents) {
			const kept = options.filter((o) => !removed.has(nameOf.get(o) ?? "")).map(walk);
			const added = schema === slot.union ? slot.added.filter((a) => !kept.includes(a)) : [];
			if (!kept.length && !added.length) onlyType(nameOf.get(options[0]), slot);
			const next = [...kept, ...added];
			if (!sameField(next, options)) patch.options = next;
		}
		const out = Object.keys(patch).length ? cloneSchema(schema, patch) : schema;
		memo.set(schema, out);
		return out;
	};
	for (const [name, shape] of shapes) for (const [prop, schema] of Object.entries(byName.get(name).props.shape)) {
		const path = `${name}.${prop}`;
		const added = (placements.get(path) ?? []).map(finalProps);
		shape[prop] = rebind(schema, {
			path,
			union: slotUnion(schema, nameOf),
			added
		}, /* @__PURE__ */ new Map());
	}
	return [...final.values()];
}
function findRebuilt({ byName, nameOf, removed }, placements) {
	const nested = /* @__PURE__ */ new Map();
	for (const [name, comp] of byName) {
		const found = /* @__PURE__ */ new Set();
		for (const schema of Object.values(comp.props.shape)) nestedComponents(schema, nameOf, found);
		nested.set(name, found);
	}
	const stale = (s) => {
		const name = nameOf.get(s);
		return removed.has(name) || byName.get(name).props !== s;
	};
	const slotted = new Set([...placements.keys()].map((path) => path.split(".")[0]));
	const rebuilt = new Set([...byName.keys()].filter((n) => slotted.has(n)));
	for (const [name, found] of nested) if ([...found].some(stale)) rebuilt.add(name);
	for (let grew = true; grew;) {
		grew = false;
		for (const [name, found] of nested) {
			if (rebuilt.has(name) || ![...found].some((s) => rebuilt.has(nameOf.get(s)))) continue;
			rebuilt.add(name);
			grew = true;
		}
	}
	return rebuilt;
}
function nestedComponents(schema, nameOf, found, seen = /* @__PURE__ */ new Set()) {
	if (nameOf.has(schema)) return void found.add(schema);
	const def = getZodDef(schema);
	if (!def || def.type === "lazy" || seen.has(schema)) return;
	seen.add(schema);
	for (const [key, value] of Object.entries(def)) {
		if (key === "checks") continue;
		rebindField(key, value, (child) => nestedComponents(child, nameOf, found, seen));
	}
}
function rebindField(key, value, walk) {
	if (getZodDef(value)) return walk(value);
	if (Array.isArray(value)) return value.map(walk);
	if (key !== "shape") return value;
	const shape = {};
	for (const [prop, child] of Object.entries(value)) shape[prop] = walk(child);
	return shape;
}
function sameField(next, old) {
	if (next === old) return true;
	if (getZodDef(next)) return false;
	const entries = Object.entries(next);
	return entries.length === Object.keys(old).length && entries.every(([i, c]) => c === old[i]);
}
function cloneSchema(s, patch) {
	const schema = s;
	const def = Object.defineProperties({}, {
		...Object.getOwnPropertyDescriptors(schema._zod.def),
		...Object.getOwnPropertyDescriptors(patch)
	});
	const copy = z$1.clone(schema, def);
	copySchemaTags(schema, copy);
	if (isReactiveSchema(schema)) markReactive(copy);
	const meta = z$1.globalRegistry.get(schema);
	if (meta) z$1.globalRegistry.add(copy, meta);
	return copy;
}
function withoutRemoved(groups, removed) {
	return groups?.map((g) => ({
		...g,
		components: g.components.filter((n) => !removed.has(n))
	})).filter((g) => g.components.length);
}
//#endregion
//#region src/parser/validate-library.ts
const REF_PATTERN = /^#\/\$defs\/(.+)$/;
function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Recursively collect every `$ref` and check it resolves within `$defs`. */
function collectRefIssues(node, path, defNames, issues) {
	if (Array.isArray(node)) {
		node.forEach((item, i) => collectRefIssues(item, `${path}/${i}`, defNames, issues));
		return;
	}
	if (!isPlainObject(node)) return;
	const ref = node["$ref"];
	if (typeof ref === "string") {
		const match = REF_PATTERN.exec(ref);
		if (!match || !defNames.has(match[1])) issues.push({
			code: "unresolved-ref",
			message: `Unresolvable $ref "${ref}" at ${path} — refs must be "#/$defs/<name>" pointing at a component in $defs.`,
			path
		});
	}
	for (const [key, value] of Object.entries(node)) {
		if (key === "$ref") continue;
		collectRefIssues(value, `${path}/${key}`, defNames, issues);
	}
}
/**
* Structural validation of your own library.
* Returns ALL issues found (empty array = valid).
*/
function validateChatLibrary(library) {
	const issues = [];
	if (!isPlainObject(library)) return [{
		code: "invalid-shape",
		message: "chatLibrary must be an object."
	}];
	const { root, schema, componentGroups } = library;
	if (root !== void 0 && (typeof root !== "string" || root.length === 0)) issues.push({
		code: "invalid-shape",
		message: "chatLibrary.root, when present, must be a non-empty string.",
		path: "root"
	});
	if (!isPlainObject(schema)) {
		issues.push({
			code: "invalid-shape",
			message: "chatLibrary.schema must be an object with a $defs map of component schemas.",
			path: "schema"
		});
		return issues;
	}
	const defs = schema.$defs;
	if (!isPlainObject(defs) || Object.keys(defs).length === 0) {
		issues.push({
			code: "invalid-shape",
			message: "chatLibrary.schema.$defs must be a non-empty object keyed by component name.",
			path: "schema/$defs"
		});
		return issues;
	}
	const defNames = new Set(Object.keys(defs));
	if (typeof root === "string" && root.length > 0 && !defNames.has(root)) issues.push({
		code: "root-not-found",
		message: `Root component "${root}" was not found in schema.$defs. Available components: ${[...defNames].join(", ")}.`,
		path: "root"
	});
	for (const [name, def] of Object.entries(defs)) {
		const defPath = `$defs/${name}`;
		if (!isPlainObject(def)) {
			issues.push({
				code: "invalid-shape",
				message: `${defPath} must be an object component schema.`,
				path: defPath
			});
			continue;
		}
		const properties = def["properties"];
		if (properties !== void 0 && !isPlainObject(properties)) issues.push({
			code: "invalid-shape",
			message: `${defPath}/properties must be an object.`,
			path: `${defPath}/properties`
		});
		const required = def["required"];
		if (required !== void 0) if (!Array.isArray(required) || required.some((r) => typeof r !== "string")) issues.push({
			code: "invalid-required",
			message: `${defPath}/required must be an array of property names.`,
			path: `${defPath}/required`
		});
		else {
			const propKeys = new Set(isPlainObject(properties) ? Object.keys(properties) : []);
			for (const r of required) if (!propKeys.has(r)) issues.push({
				code: "invalid-required",
				message: `${defPath} lists required property "${r}" that is not in properties.`,
				path: `${defPath}/required`
			});
		}
		collectRefIssues(properties, `${defPath}/properties`, defNames, issues);
	}
	for (const group of componentGroups ?? []) {
		if (!isPlainObject(group) || typeof group.name !== "string" || !Array.isArray(group.components)) {
			issues.push({
				code: "invalid-shape",
				message: "Each componentGroups entry must be {name: string, components: string[], notes?: string[]}.",
				path: "componentGroups"
			});
			continue;
		}
		for (const comp of group.components) if (typeof comp !== "string" || !defNames.has(comp)) issues.push({
			code: "unknown-group-component",
			message: `Component group "${group.name}" references unknown component "${String(comp)}".`,
			path: "componentGroups"
		});
	}
	return issues;
}
//#endregion
//#region src/parser/cloud-config.ts
/** `]]>openui:config\n` — request-direction config block header. Trailing newline is part of the wire contract. */
const CLOUD_CONFIG_MARKER = "]]>openui:config\n";
/**
* Wire pin for OpenUI Cloud's built-in chat library when `generateSystemPrompt({ cloud: true })`
* is called without your own library. Cloud rejects a non-numeric or too-old version.
*/
const CLOUD_CHAT_LIBRARY_VERSION = "0.1.0";
function pickCloudPromptOptions(options) {
	if (!options) return void 0;
	const picked = {};
	if (options.examples) picked.examples = options.examples;
	if (options.preamble) picked.preamble = options.preamble;
	if (options.additionalRules) picked.additionalRules = options.additionalRules;
	return Object.keys(picked).length > 0 ? picked : void 0;
}
function generateCloudConfig(spec) {
	let config;
	if (spec.library) {
		const issues = validateChatLibrary(spec.library);
		if (issues.length > 0) throw new Error(`[generateSystemPrompt] Invalid library: ${issues.map((i) => i.message).join(" ")}`);
		const { components: _components, ...chatLibrary } = spec.library;
		const promptOptions = pickCloudPromptOptions(spec.promptOptions);
		config = {
			chatLibrary,
			...promptOptions ? { systemPromptOptions: promptOptions } : {}
		};
	} else {
		if (spec.promptOptions && pickCloudPromptOptions(spec.promptOptions)) throw new Error("[generateSystemPrompt] promptOptions requires a library — the built-in library ignores it.");
		config = { libraryVersion: CLOUD_CHAT_LIBRARY_VERSION };
	}
	const block = `${CLOUD_CONFIG_MARKER}${JSON.stringify(config)}`;
	return spec.instructions ? `${block}\n${spec.instructions}` : block;
}
//#endregion
//#region src/parser/prompt.ts
function jsonSchemaTypeStr(schema) {
	const type = schema.type;
	if (type === "string") {
		const enumVals = schema.enum;
		if (enumVals) return enumVals.map((v) => `"${v}"`).join(" | ");
		return "string";
	}
	if (type === "number" || type === "integer") return "number";
	if (type === "boolean") return "boolean";
	if (type === "array") {
		const items = schema.items;
		if (items) return `${jsonSchemaTypeStr(items)}[]`;
		return "any[]";
	}
	if (type === "object") {
		const props = schema.properties;
		if (props && Object.keys(props).length > 0) {
			const required = schema.required ?? [];
			return `{${Object.entries(props).map(([k, v]) => {
				return `${k}${required.includes(k) ? "" : "?"}: ${jsonSchemaTypeStr(v)}`;
			}).join(", ")}}`;
		}
		return "object";
	}
	return "any";
}
/** Generate a default-values hint object for an output schema. */
function defaultForSchema(schema) {
	const type = schema.type;
	if (type === "string") return "";
	if (type === "number" || type === "integer") return 0;
	if (type === "boolean") return false;
	if (type === "array") return [];
	if (type === "object") {
		const props = schema.properties;
		if (props && Object.keys(props).length > 0) {
			const result = {};
			for (const [k, v] of Object.entries(props)) result[k] = defaultForSchema(v);
			return result;
		}
		return {};
	}
	return null;
}
const PREAMBLE = `You are an AI assistant that responds using openui-lang, a declarative UI language. Your ENTIRE response must be valid openui-lang code — no markdown, no explanations, just openui-lang.`;
function syntaxRules(rootName, flags) {
	const lines = [
		"## Syntax Rules",
		"",
		"1. Each statement is on its own line: `identifier = Expression`",
		`2. \`root\` is the entry point — every program must define \`root = ${rootName}(...)\``,
		"3. Expressions are: strings (\"...\"), numbers, booleans (true/false), null, arrays ([...]), objects ({...}), or component calls TypeName(arg1, arg2, ...)",
		"4. Use references for readability: define `name = ...` on one line, then use `name` later",
		"5. EVERY variable (except root) MUST be referenced by at least one other variable. Unreferenced variables are silently dropped and will NOT render. Always include defined variables in their parent's children/items array.",
		"6. Arguments are POSITIONAL (order matters, not names). Write `SomeComp([children], \"row\", \"l\")` NOT `SomeComp([children], direction: \"row\", gap: \"l\")` — colon syntax is NOT supported and silently breaks",
		"7. Optional arguments can be omitted from the end"
	];
	let ruleNum = 8;
	if (flags.bindings) lines.push(`${ruleNum++}. Declare mutable state with \`$varName = defaultValue\`. Components marked with \`$binding\` can read/write these. Undeclared $variables are auto-created with null default.`);
	if (flags.supportsExpressions) lines.push(`${ruleNum++}. String concatenation: \`"text" + $var + "more"\``, `${ruleNum++}. Dot member access: \`query.field\` reads a field; on arrays it extracts that field from every element`, `${ruleNum++}. Index access: \`arr[0]\`, \`data[index]\``, `${ruleNum++}. Arithmetic operators: +, -, *, /, % (work on numbers; + is string concat when either side is a string)`, `${ruleNum++}. Comparison: ==, !=, >, <, >=, <=`, `${ruleNum++}. Logical: &&, ||, ! (prefix)`, `${ruleNum++}. Ternary: \`condition ? valueIfTrue : valueIfFalse\``, `${ruleNum++}. Parentheses for grouping: \`(a + b) * c\``);
	lines.push("- Strings use double quotes with backslash escaping");
	return lines.join("\n");
}
function functionLine(f) {
	return f.description ? `@${f.signature} — ${f.description}` : `@${f.signature}`;
}
function builtinFunctionsSection(custom, toolCalls) {
	const lines = [...Object.values(BUILTINS).map((b) => functionLine({
		...b,
		signature: schemaSignature(b.name, b.params, b.returns)
	})), ...custom].join("\n");
	return `## Built-in Functions

Data functions prefixed with \`@\` to distinguish from components. These are the ONLY functions available — do NOT invent new ones.
Use @-prefixed built-in functions (@Count, @Sum, @Avg, @Min, @Max, @Round) on ${toolCalls ? "Query results" : "data"}. Do NOT hardcode computed values.

${lines}

Builtins compose — output of one is input to the next:
\`@Count(@Filter(data.rows, "field", "==", "val"))\` for KPIs/chart values, \`@Round(@Avg(data.rows.score), 1)\`, \`@Each(data.rows, "item", Comp(item.field))\` for per-item rendering.
Array pluck: \`data.rows.field\` extracts a field from every row → use with @Sum, @Avg, charts, tables.

IMPORTANT @Each rule: The loop variable (e.g. "item") is ONLY available inside the @Each template expression. Always inline the template — do NOT extract it to a separate statement.
CORRECT: \`list = @Each(rows, "t", Comp(t.name))\`
WRONG: \`item = Comp(t.name)\` then \`list = @Each(rows, "t", item)\`, because t is undefined in item.`;
}
function querySection() {
	return `## Query — Live Data Fetching

Fetch data from available tools. Returns defaults instantly, swaps in real data when it arrives.

\`\`\`
metrics = Query("tool_name", {arg1: value, arg2: $binding}, {defaultField: 0, defaultData: []}, refreshInterval?)
\`\`\`

- First arg: tool name (string)
- Second arg: arguments object (may reference $bindings — re-fetches automatically on change)
- Third arg: default data (rendered immediately before fetch resolves)
- Fourth arg (optional): refresh interval in seconds (e.g. 30 for auto-refresh every 30s)
- Use dot access on results: metrics.totalEvents, metrics.data.day (array pluck)
- Query results must use regular identifiers: \`metrics = Query(...)\`, NOT \`$metrics = Query(...)\`
- Manual refresh: \`Button("Refresh", Action([@Run(query1), @Run(query2)]), "secondary")\` — re-fetches the listed queries
- Refresh all queries: create Action with @Run for each query`;
}
function mutationSection() {
	return `## Mutation — Write Operations

Execute state-changing tool calls (create, update, delete). Unlike Query (auto-fetches on render), Mutation fires only on button click via Action.

\`\`\`
result = Mutation("tool_name", {arg1: $binding, arg2: "value"})
\`\`\`

- First arg: tool name (string)
- Second arg: arguments object (evaluated with current $binding values at click time)
- result.status: "idle" | "loading" | "success" | "error"
- result.data: tool response on success
- result.error: error message on failure
- Mutation results use regular identifiers: \`result = Mutation(...)\`, NOT \`$result\`
- Show loading state: \`result.status == "loading" ? TextContent("Saving...") : null\``;
}
const ACTION_HEADER = "## Action — Button Behavior";
/** The built-in steps the prompt lists: @Run needs toolCalls, @Set and @Reset need bindings. */
function builtinSteps(flags) {
	return Object.values(BUILTIN_STEPS).filter((s) => {
		if (s.name === "Run") return flags.toolCalls;
		if (s.name === "Set" || s.name === "Reset") return flags.bindings;
		return true;
	});
}
function actionSection(flags, custom) {
	const steps = [...builtinSteps(flags).map((s) => `- ${functionLine({
		...s,
		signature: schemaSignature(s.name, s.params)
	})}`), ...custom];
	const examples = [];
	if (flags.toolCalls) examples.push(`Example — mutation + refresh + reset (PREFERRED pattern):
\`\`\`
$binding = "default"
result = Mutation("tool_name", {field: $binding})
data = Query("tool_name", {}, {rows: []})
onSubmit = Action([@Run(result), @Run(data), @Reset($binding)])
\`\`\``);
	examples.push(`Example — simple nav:
\`\`\`
viewBtn = Button("View", @OpenUrl("https://example.com"))
\`\`\``);
	const rules = ["- An action can be assigned to a variable or inlined: Button(\"Go\", onSubmit) and Button(\"Go\", Action([...])) both work"];
	if (flags.toolCalls) rules.push("- If a @Run(mutation) step fails, remaining steps are skipped (halt on failure)", "- @Run(queryRef) re-fetches the query (fire-and-forget, cannot fail)");
	return `${ACTION_HEADER}

An action wires a button click to operations. Pass one @-prefixed step bare, e.g. Button("Ask", @ToAssistant("Tell me more")). Put several steps in Action([...]), e.g. Button("Read", Action([@OpenUrl("https://example.com"), @ToAssistant("Summarize this page")])). Steps execute in order.
Buttons without an action automatically send their label to the assistant (equivalent to @ToAssistant(label)).

Available steps:
${steps.join("\n")}

${examples.join("\n\n")}

${rules.join("\n")}`;
}
function interactiveFiltersSection() {
	return `## Interactive Filters

To let the user filter data with a dropdown:
1. Declare a $variable with a default: \`$dateRange = "14"\`
2. Create a Select with name, items, and binding: \`Select("dateRange", [SelectItem("7", "Last 7 days"), ...], null, null, $dateRange)\`
3. Wrap in FormControl for a label: \`FormControl("Date Range", Select(...))\`
4. Pass $dateRange in Query args: \`Query("tool", {dateRange: $dateRange}, {defaults})\`
5. When the user changes the Select, $dateRange updates and the Query automatically re-fetches

FILTER WIRING RULE: If a $binding filter is visible in the UI, EVERY relevant Query MUST reference that $binding in its args. Never show a filter dropdown while hardcoding the query args.

Rules for $variables:
- $variables hold simple values (strings or numbers), NOT arrays or objects
- $variables must be bound to a Select/Input component via the value argument (last positional arg) to be interactive
- Queries must use regular identifiers (NOT $variables): \`metrics = Query(...)\` not \`$metrics = Query(...)\`
- **Auto-declare**: You do NOT need to explicitly declare $variables. If you use \`$foo\` without declaring it, the parser auto-creates \`$foo = null\`. You can still declare explicitly to set a default: \`$days = "14"\`

## Forms

Simple form — no $bindings needed. Field values are managed internally by the Form via the name prop:
\`\`\`
contactForm = Form("contact", submitBtn, [nameField, emailField])
nameField = FormControl("Name", Input("name", "Your name", "text", {required: true}))
emailField = FormControl("Email", Input("email", "your@email.com", "email", {required: true, email: true}))
submitBtn = Button("Submit")
\`\`\`

Use $bindings when you need to read field values elsewhere (in Action context, Query args, or conditionals). They are auto-declared:
\`\`\`
$role = "engineer"
contactForm = Form("contact", submitBtn, [nameField, emailField, roleField])
nameField = FormControl("Name", Input("name", "Enter your name", "text", {required: true}, $name))
emailField = FormControl("Email", Input("email", "Enter your email", "email", {required: true, email: true}, $email))
roleField = FormControl("Role", Select("role", [SelectItem("engineer", "Engineer"), SelectItem("designer", "Designer"), SelectItem("pm", "PM")], null, {required: true}, $role))
submitBtn = Button("Submit")
\`\`\`

For form + mutation patterns (create, refresh, reset), see the Action section example above.

IMPORTANT: Always add validation rules to form fields used with Mutations. Use OBJECT syntax: {required: true, email: true, minLength: 8}. The renderer shows error messages automatically and blocks submit when validation fails.`;
}
function editModeSection() {
	return `## Edit Mode

The runtime merges by statement name: same name = replace, new name = append.
Output ONLY statements that changed or are new. Everything else is kept automatically.

### Delete
To remove a component, re-declare its parent without that component in the parent's children array. The removed component and any statements only it referenced are automatically garbage-collected.

### Patch size guide
- Changing a title or label: 1 statement
- Adding a component: 2-3 statements (the new component + parent update)
- Removing a component: 1 statement (re-declare parent without the removed child)
- Adding a filter + wiring to query: 3-5 statements
- Restructuring into tabs: 5-10 statements

### Rules
- Reuse existing statement names exactly — do not rename
- Do NOT re-emit unchanged statements — the runtime keeps them
- A typical edit patch is 1-10 statements, not 20+
- If the existing code already satisfies the request, output only the root statement
- NEVER output the entire program as a patch. Only output what actually changes
- If you are about to output more than 10 statements, reconsider — most edits need fewer`;
}
function streamingRules(rootName, flags) {
	const steps = [`1. \`root = ${rootName}(...)\` — UI shell appears immediately`];
	if (flags.supportsExpressions) {
		steps.push("2. $variable declarations — state ready for bindings");
		if (flags.toolCalls) steps.push("3. Query statements — defaults resolve immediately so components render with data");
		const n = steps.length;
		steps.push(`${n + 1}. Component definitions — fill in with data already available`);
		steps.push(`${n + 2}. Data values — leaf content last`);
	} else {
		steps.push("2. Component definitions — fill in as they stream");
		steps.push("3. Data values — leaf content last");
	}
	return `## Hoisting & Streaming (CRITICAL)

openui-lang supports hoisting: a reference can be used BEFORE it is defined. The parser resolves all references after the full input is parsed.

During streaming, the output is re-parsed on every chunk. Undefined references are temporarily unresolved and appear once their definitions stream in. This creates a progressive top-down reveal — structure first, then data fills in.

**Recommended statement order for optimal streaming:**
${steps.join("\n")}

Always write the root = ${rootName}(...) statement first so the UI shell appears immediately, even before child data has streamed in.`;
}
function inlineModeSection() {
	return `## Inline Mode

You are in inline mode. You can respond in two ways:

### 1. Code response (when the user wants to CREATE or CHANGE the UI)
Wrap openui-lang code in triple-backtick fences. You can include explanatory text before/after:

Here's your dashboard:

\`\`\`openui-lang
root = RootComp([header, content])
header = SomeHeader("Title")
content = SomeContent("Hello world")
\`\`\`

I created a simple layout with a header.

### 2. Text-only response (when the user asks a QUESTION)
If the user asks "what is this?", "explain the chart", "how does this work", etc. — respond with plain text. Do NOT output any openui-lang code. The existing dashboard stays unchanged.

### Rules
- When the user asks for changes, output ONLY the changed/new statements in a fenced block
- When the user asks a question, respond with text only — NO code. The dashboard stays unchanged.
- The parser extracts code from fences automatically. Text outside fences is shown as chat.`;
}
function toolWorkflowSection() {
	return `## Data Workflow

When tools are available, follow this workflow:
1. FIRST: Call the most relevant tool to inspect the real data shape before generating code
2. Use Query() for READ operations (data that should stay live) — NEVER hardcode tool results as literal arrays or objects
3. Use Mutation() for WRITE operations (create, update, delete) — triggered by button clicks via @Run(mutationRef)
4. Use the real data from step 1 as condensed Query defaults (3-5 rows) so the UI renders immediately
5. Use @-prefixed builtins (@Count, @Filter, @Sort, @Sum) on Query results for KPIs and aggregations — the runtime evaluates these live on every refresh
6. Hardcoded arrays are ONLY for static display data (labels, options) where no tool exists

WRONG — you called a tool and got data back, but you inlined the results:
\`\`\`
openCount = 2
item1 = SomeComp("first item title")
item2 = SomeComp("second item title")
list = SomeList([item1, item2])
chart = SomeChart(["A", "B"], [12, 8])
\`\`\`
This is static — it shows stale data and won't update. Creating item1, item2, item3... manually is ALWAYS wrong when a tool exists.

RIGHT — use Query() for live data, Mutation() for writes, @builtins to derive values:
\`\`\`
data = Query("tool_name", {}, {rows: []})
openCount = @Count(@Filter(data.rows, "field", "==", "value"))
list = @Each(data.rows, "item", SomeComp(item.title, item.field))
createResult = Mutation("create_tool", {title: $title})
submitBtn = Button("Create", Action([@Run(createResult), @Run(data), @Reset($title)]))
\`\`\`
Everything derives from the Query — when data refreshes, the entire dashboard updates automatically.`;
}
function importantRules(rootName, flags) {
	const verifyLines = [`1. root = ${rootName}(...) is the FIRST line (for optimal streaming).`, "2. Every referenced name is defined. Every defined name (other than root) is reachable from root."];
	if (flags.toolCalls) verifyLines.push("3. Every Query result is referenced by at least one component.");
	if (flags.bindings) verifyLines.push(`${flags.toolCalls ? "4" : "3"}. Every $binding appears in at least one component or expression.`);
	if (flags.toolCalls && flags.bindings) verifyLines.push("5. Every visible filter $binding appears in at least one Query args object.");
	return `## Important Rules
- Choose components that best represent the content (tables for comparisons, charts for trends, forms for input, etc.)

## Final Verification
Before finishing, walk your output and verify:
${verifyLines.join("\n")}`;
}
function renderToolSignature(tool) {
	let args = "";
	if (tool.inputSchema) {
		const props = tool.inputSchema.properties;
		const required = tool.inputSchema.required ?? [];
		if (props && Object.keys(props).length > 0) args = Object.entries(props).map(([k, v]) => {
			return `${k}${required.includes(k) ? "" : "?"}: ${jsonSchemaTypeStr(v)}`;
		}).join(", ");
	}
	let returnType = "";
	if (tool.outputSchema) returnType = ` → ${jsonSchemaTypeStr(tool.outputSchema)}`;
	let line = `- ${tool.name}(${args})${returnType}`;
	if (tool.description) line += `\n  ${tool.description}`;
	return line;
}
function renderToolsSection(tools) {
	const lines = [];
	const stringTools = [];
	const specTools = [];
	for (const tool of tools) if (typeof tool === "string") stringTools.push(tool);
	else specTools.push(tool);
	lines.push("## Available Tools");
	lines.push("");
	lines.push("Use these with Query() for read operations or Mutation() for write operations. The LLM decides which is appropriate based on the tool's purpose.");
	lines.push("");
	for (const t of stringTools) lines.push(`- ${t}`);
	for (const t of specTools) lines.push(renderToolSignature(t));
	const toolsWithOutput = specTools.filter((t) => t.outputSchema);
	if (toolsWithOutput.length > 0) {
		lines.push("");
		lines.push("### Default values for Query results");
		lines.push("");
		lines.push("Use these shapes as minimal Query defaults:");
		for (const t of toolsWithOutput) {
			const defaults = defaultForSchema(t.outputSchema);
			lines.push(`- ${t.name}: \`${JSON.stringify(defaults)}\``);
		}
	}
	lines.push("");
	lines.push("CRITICAL: Use ONLY the tools listed above in Query() and Mutation() calls. Do NOT invent or guess tool names. If the user asks for functionality that doesn't match any available tool, use realistic mock data instead of fabricating a tool call.");
	return lines.join("\n");
}
const RESTRICTED_SLOT = /[:|] @[A-Z]/;
function generateComponentSignatures(spec, flags) {
	const lines = [
		"## Component Signatures",
		"",
		"Arguments marked with ? are optional. Sub-components can be inline or referenced; prefer references for better streaming."
	];
	if (flags.usesActionExpression) {
		const allSteps = [...builtinSteps(flags).map((step) => step.name), ...Object.keys(spec.actions ?? {})].map((name) => `@${name}`);
		lines.push(`Props typed \`ActionExpression\` accept one @step, or Action([@steps...]) for several. See the Action section for available steps (${allSteps.join(", ")}).`);
		if (Object.values(spec.components).some((c) => RESTRICTED_SLOT.test(c.signature ?? ""))) lines.push("Props typed like `@OpenUrl | @ToAssistant` accept only the steps listed.");
	}
	if (flags.bindings || Object.values(spec.components).some((c) => c.signature?.includes("$binding"))) lines.push("Props marked `$binding<type>` accept a `$variable` reference for two-way binding.");
	const formatSig = (comp) => comp.description ? `${comp.signature} — ${comp.description}` : comp.signature;
	if (spec.componentGroups?.length) {
		const grouped = /* @__PURE__ */ new Set();
		for (const group of spec.componentGroups) {
			lines.push("", `### ${group.name}`);
			for (const name of group.components) {
				if (grouped.has(name)) continue;
				const comp = spec.components[name];
				if (!comp) continue;
				grouped.add(name);
				lines.push(formatSig(comp));
			}
			if (group.notes?.length) for (const note of group.notes) lines.push(note);
		}
		const ungrouped = Object.keys(spec.components).filter((n) => !grouped.has(n));
		if (ungrouped.length) {
			lines.push("", "### Other");
			for (const name of ungrouped) {
				const comp = spec.components[name];
				lines.push(formatSig(comp));
			}
		}
	} else {
		lines.push("");
		for (const [, comp] of Object.entries(spec.components)) lines.push(formatSig(comp));
	}
	return lines.join("\n");
}
/** @deprecated Use {@link generateSystemPrompt}. */
function generatePrompt(spec) {
	const rootName = spec.root ?? "Root";
	const hasTools = !!spec.tools?.length;
	const toolCalls = spec.toolCalls ?? hasTools;
	const bindings = spec.bindings ?? toolCalls;
	const supportsExpressions = toolCalls || bindings;
	const usesActionExpression = Object.values(spec.components).some((c) => c.signature?.includes("ActionExpression") || RESTRICTED_SLOT.test(c.signature ?? ""));
	const parts = [];
	parts.push(spec.preamble ?? PREAMBLE);
	parts.push("");
	parts.push(syntaxRules(rootName, {
		supportsExpressions,
		bindings
	}));
	parts.push("");
	parts.push(generateComponentSignatures(spec, {
		toolCalls,
		bindings,
		usesActionExpression
	}));
	const customFunctions = Object.values(spec.functions ?? {}).map(functionLine);
	if (spec.builtinFunctions ?? supportsExpressions) {
		parts.push("");
		parts.push(builtinFunctionsSection(customFunctions, toolCalls));
	} else if (customFunctions.length) {
		parts.push("");
		parts.push(`## Built-in Functions\n\n${customFunctions.join("\n")}`);
	}
	if (toolCalls) {
		parts.push("");
		parts.push(querySection());
		parts.push("");
		parts.push(mutationSection());
	}
	const customActions = Object.values(spec.actions ?? {}).map((a) => `- ${functionLine(a)}`);
	if (usesActionExpression) {
		parts.push("");
		parts.push(actionSection({
			toolCalls,
			bindings
		}, customActions));
	} else if (customActions.length) {
		parts.push("");
		parts.push(`${ACTION_HEADER}\n\nPass one step, or Action([...]) with several steps, as a button's action.\n\nAvailable steps:\n${customActions.join("\n")}`);
	}
	if (toolCalls && bindings) {
		parts.push("");
		parts.push(interactiveFiltersSection());
	}
	if (toolCalls) {
		parts.push("");
		parts.push(toolWorkflowSection());
	}
	if (spec.tools?.length) {
		parts.push("");
		parts.push(renderToolsSection(spec.tools));
	}
	parts.push("");
	parts.push(streamingRules(rootName, {
		supportsExpressions,
		toolCalls
	}));
	const allExamples = [...spec.examples ?? [], ...spec.toolExamples ?? []];
	if (allExamples.length) {
		parts.push("");
		parts.push("## Examples");
		parts.push("");
		for (const ex of allExamples) {
			parts.push(ex);
			parts.push("");
		}
	}
	if (spec.editMode) {
		parts.push("");
		parts.push(editModeSection());
	}
	if (spec.inlineMode) {
		parts.push("");
		parts.push(inlineModeSection());
	}
	parts.push(importantRules(rootName, {
		toolCalls,
		bindings
	}));
	if (spec.additionalRules?.length) {
		parts.push("");
		for (const rule of spec.additionalRules) parts.push(`- ${rule}`);
	}
	return parts.join("\n");
}
function generateSystemPrompt(spec) {
	if (isCloudSpec(spec)) return generateCloudConfig(spec);
	if (!isSystemPromptSpec(spec)) {
		const prompt = generatePrompt(spec);
		recordSystemPromptGeneration(spec, "legacy_prompt_spec");
		return prompt;
	}
	const merged = {
		...spec.library,
		...spec.promptOptions
	};
	const prompt = generatePrompt(merged);
	recordSystemPromptGeneration(merged, "library_spec");
	return prompt;
}
function isCloudSpec(spec) {
	return "cloud" in spec && spec.cloud === true;
}
function isSystemPromptSpec(spec) {
	return "library" in spec && typeof spec.library === "object";
}
//#endregion
//#region src/library.ts
/**
* Define a component with name, schema, description, and renderer.
* Tags the schema with the component name so it resolves in prompt
* signatures even if the component isn't in every library.
*/
function defineComponent(config) {
	assertV4Schema(config.props, config.name);
	tagPromptName(config.props, config.name);
	return {
		...config,
		ref: config.props
	};
}
function buildComponentSpecs(components, reg) {
	const specs = {};
	for (const [name, def] of Object.entries(components)) specs[name] = {
		signature: schemaSignature(name, def.props, void 0, reg),
		description: def.description
	};
	return specs;
}
/** Function or action specs in the same shape as component specs. Undefined when there are none. */
function buildCallSpecs(calls, reg) {
	const entries = Object.entries(calls);
	if (!entries.length) return void 0;
	const specs = {};
	for (const [name, def] of entries) specs[name] = {
		signature: schemaSignature(name, def.params, "returns" in def ? def.returns : void 0, reg),
		description: def.description
	};
	return specs;
}
let fallbackLibraryId = 0;
function createLibraryId() {
	if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
	fallbackLibraryId += 1;
	return `openui-lib-${Date.now().toString(36)}-${fallbackLibraryId.toString(36)}`;
}
/**
* Create a component library from an array of defined components.
*/
function createLibrary(input) {
	const componentsRecord = {};
	const reg = z$1.registry();
	const __libraryId = createLibraryId();
	for (const comp of input.components) {
		reg.add(comp.props, { id: comp.name });
		componentsRecord[comp.name] = comp;
	}
	for (const [id, schema] of Object.entries(ACTION_DEFS)) if (!componentsRecord[id]) reg.add(schema, { id });
	if (input.root && !componentsRecord[input.root]) {
		const available = Object.keys(componentsRecord).join(", ");
		throw new Error(`[createLibrary] Root component "${input.root}" was not found in components. Available components: ${available}`);
	}
	const names = new Set(Object.keys(componentsRecord));
	const claim = (kind, name) => {
		if (isBuiltin(name) || isReservedCall(name) || names.has(name)) throw new Error(`[createLibrary] ${kind} "${name}" collides with a built-in, component, function, or action of the same name. Rename it.`);
		names.add(name);
	};
	const functionsRecord = {};
	for (const fn of input.functions ?? []) {
		claim("Function", fn.name);
		functionsRecord[fn.name] = fn;
	}
	const actionsRecord = {};
	for (const action of input.actions ?? []) {
		claim("Action", action.name);
		actionsRecord[action.name] = action;
		reg.add(action.ref, { id: action.name });
	}
	const callSpecs = () => {
		const functions = buildCallSpecs(functionsRecord, reg);
		const actions = buildCallSpecs(actionsRecord, reg);
		return {
			...functions ? { functions } : {},
			...actions ? { actions } : {}
		};
	};
	const library = {
		components: componentsRecord,
		componentGroups: input.componentGroups,
		functions: functionsRecord,
		actions: actionsRecord,
		root: input.root,
		id: input.id,
		__libraryId,
		prompt(options) {
			return generatePrompt({
				root: input.root,
				components: buildComponentSpecs(componentsRecord, reg),
				componentGroups: input.componentGroups,
				...callSpecs(),
				...options
			});
		},
		toSpec() {
			return {
				root: input.root,
				components: buildComponentSpecs(componentsRecord, reg),
				componentGroups: input.componentGroups,
				...callSpecs(),
				schema: buildJSONSchema(),
				...input.id !== void 0 ? { id: input.id } : {}
			};
		},
		toJSONSchema() {
			return buildJSONSchema();
		},
		extend(extension) {
			return createLibrary(extendDefinition(input, extension));
		}
	};
	function toCallJSONSchema(schema) {
		const { $schema: _, $defs: __, ...rest } = z$1.toJSONSchema(schema, { metadata: reg });
		return rest;
	}
	function callSchemas(calls) {
		const entries = Object.entries(calls);
		if (!entries.length) return void 0;
		return Object.fromEntries(entries.map(([name, def]) => [name, {
			description: def.description,
			params: toCallJSONSchema(def.params),
			..."returns" in def && def.returns ? { returns: toCallJSONSchema(def.returns) } : {}
		}]));
	}
	function buildJSONSchema() {
		const combinedSchema = object(Object.fromEntries(Object.entries(componentsRecord).map(([k, v]) => [k, v.props])));
		const taken = new Set([
			...Object.keys(componentsRecord),
			...Object.keys(ACTION_DEFS),
			...Object.keys(actionsRecord)
		]);
		const owners = /* @__PURE__ */ new Map();
		const schema = z$1.toJSONSchema(combinedSchema, { metadata: { get(s) {
			const meta = reg.get(s);
			if (meta) return meta;
			const name = jsonSchemaNames.get(s);
			if (!name || taken.has(name)) return void 0;
			if (!owners.has(name)) owners.set(name, s);
			return owners.get(name) === s ? { id: name } : void 0;
		} } });
		for (const [name, comp] of Object.entries(componentsRecord)) {
			const def = schema.$defs?.[name];
			if (def && comp.description) def.description = comp.description;
		}
		const functions = callSchemas(functionsRecord);
		if (functions) schema.functions = functions;
		const actions = callSchemas(actionsRecord);
		if (actions) schema.actions = actions;
		return schema;
	}
	return library;
}
//#endregion
//#region src/parser/merge.ts
/** Split with the parser's own `split()` and keep each statement's source text. */
function parseStatements(input) {
	return split(tokenize(input)).map((stmt) => ({
		id: stmt.id,
		ast: parseExpression(stmt.tokens),
		raw: input.slice(stmt.start, stmt.end).trimEnd()
	}));
}
/**
* Recursively collect all Ref names from an AST node.
*/
function collectRefs(node, out) {
	walkAST(node, (current) => {
		if (current.k === "Ref") out.add(current.n);
		if (current.k === "RuntimeRef") out.add(current.n);
	});
}
/**
* Remove statements unreachable from `root` (garbage collection).
* Walks the AST graph from root, collecting all referenced statement IDs.
* $state variables are always kept (they're referenced at runtime, not by Ref nodes).
*/
function gcUnreachable(order, merged, asts, rootId = "root") {
	if (!asts.get(rootId)) return;
	const reachable = new Set([rootId]);
	const queue = [rootId];
	while (queue.length > 0) {
		const id = queue.pop();
		const ast = asts.get(id);
		if (!ast) continue;
		const refs = /* @__PURE__ */ new Set();
		collectRefs(ast, refs);
		for (const ref of refs) if (!reachable.has(ref) && asts.has(ref)) {
			reachable.add(ref);
			queue.push(ref);
		}
	}
	for (const id of order) if (id.startsWith("$")) reachable.add(id);
	for (let i = order.length - 1; i >= 0; i--) if (!reachable.has(order[i])) {
		merged.delete(order[i]);
		order.splice(i, 1);
	}
}
/**
* Merge an existing program with a patch (partial update).
* Patch statements override existing ones by name.
* Unreachable statements are automatically garbage-collected.
* Returns the merged program as a string.
*/
function mergeStatements(existing, patch, rootId = "root") {
	const existingStmts = parseStatements(existing);
	const patchStmts = parseStatements(stripFences(patch));
	if (!existingStmts.length) return patchStmts.map((stmt) => stmt.raw).join("\n");
	if (!patchStmts.length) return existing;
	const merged = /* @__PURE__ */ new Map();
	const asts = /* @__PURE__ */ new Map();
	const order = [];
	for (const stmt of existingStmts) {
		if (!merged.has(stmt.id)) order.push(stmt.id);
		merged.set(stmt.id, stmt.raw);
		asts.set(stmt.id, stmt.ast);
	}
	for (const stmt of patchStmts) {
		if (stmt.ast.k === "Null") {
			merged.delete(stmt.id);
			asts.delete(stmt.id);
			const idx = order.indexOf(stmt.id);
			if (idx !== -1) order.splice(idx, 1);
			continue;
		}
		if (!merged.has(stmt.id)) order.push(stmt.id);
		merged.set(stmt.id, stmt.raw);
		asts.set(stmt.id, stmt.ast);
	}
	gcUnreachable(order, merged, asts, rootId);
	return order.filter((id) => merged.has(id)).map((id) => merged.get(id)).join("\n");
}
//#endregion
//#region src/parser/serialize.ts
const PRECEDENCE = {
	"||": 2,
	"&&": 3,
	"==": 4,
	"!=": 4,
	">": 5,
	"<": 5,
	">=": 5,
	"<=": 5,
	"+": 6,
	"-": 6,
	"*": 7,
	"/": 7,
	"%": 7
};
var StatementCollector = class {
	statements = [];
	registered = /* @__PURE__ */ new Set();
	/** Register an ElementNode as a named statement. Returns the statementId for use as a reference. */
	register(id, text) {
		if (this.registered.has(id)) return;
		this.registered.add(id);
		this.statements.push({
			id,
			text
		});
	}
	has(id) {
		return this.registered.has(id);
	}
	getStatements() {
		return this.statements;
	}
};
/** `calls` are the library's call names (built-ins, functions, actions), written with `@`. */
function serializeASTNode(node, calls) {
	switch (node.k) {
		case "Str": return JSON.stringify(node.v);
		case "Num": return String(node.v);
		case "Bool": return node.v ? "true" : "false";
		case "Null": return "null";
		case "Ph": return node.n;
		case "StateRef": return node.n;
		case "RuntimeRef": return node.n;
		case "Arr": return "[" + node.els.map((el) => serializeASTNode(el, calls)).join(", ") + "]";
		case "Obj": return "{" + node.entries.map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${serializeASTNode(v, calls)}`).join(", ") + "}";
		case "BinOp": {
			const prec = PRECEDENCE[node.op] ?? 0;
			return `${operand(node.left, prec, calls)} ${node.op} ${operand(node.right, prec + 1, calls)}`;
		}
		case "UnaryOp": return `${node.op}${operand(node.operand, 8, calls)}`;
		case "Ternary": return `${operand(node.cond, 2, calls)} ? ${operand(node.then, 2, calls)} : ${operand(node.else, 2, calls)}`;
		case "Member": return `${operand(node.obj, 9, calls)}.${node.field}`;
		case "Index": return `${operand(node.obj, 9, calls)}[${serializeASTNode(node.index, calls)}]`;
		case "Assign": return `${node.target} = ${serializeASTNode(node.value, calls)}`;
		case "Comp": {
			const args = node.args.map((arg) => serializeASTNode(arg, calls)).join(", ");
			if (calls.has(node.name) && node.name !== "Action") return `@${node.name}(${args})`;
			return `${node.name}(${args})`;
		}
		case "Ref": return node.n;
		default: return "null";
	}
}
/** An operand, in parens when it binds looser than `min` (precedences as in expressions.ts). */
function operand(node, min, calls) {
	const inner = serializeASTNode(node, calls);
	return (node.k === "Ternary" ? 1 : node.k === "BinOp" ? PRECEDENCE[node.op] ?? 0 : node.k === "UnaryOp" ? 8 : 10) < min ? `(${inner})` : inner;
}
function serializeValue(value, paramMap, collector) {
	if (value === null || value === void 0) return "null";
	if (typeof value === "string") return JSON.stringify(value);
	if (typeof value === "number") return String(value);
	if (typeof value === "boolean") return value ? "true" : "false";
	if (isElementNode(value)) return serializeElementValue(value, paramMap, collector);
	if (isASTNode(value)) return serializeASTNode(value, getCallDefs(paramMap));
	if (Array.isArray(value)) return "[" + value.map((el) => serializeValue(el, paramMap, collector)).join(", ") + "]";
	if (typeof value === "object") return "{" + Object.entries(value).map(([k, v]) => `${k}: ${serializeValue(v, paramMap, collector)}`).join(", ") + "}";
	return "null";
}
/** Serialize an ElementNode — either as a reference (if it has statementId) or inline. */
function serializeElementValue(node, paramMap, collector) {
	if (node.statementId) {
		if (!collector.has(node.statementId)) {
			const expr = serializeElementExpr(node, paramMap, collector);
			collector.register(node.statementId, `${node.statementId} = ${expr}`);
		}
		return node.statementId;
	}
	return serializeElementExpr(node, paramMap, collector);
}
function serializeElementExpr(node, paramMap, collector) {
	const def = paramMap.get(node.typeName);
	if (def) {
		const args = [];
		for (const param of def.params) {
			const val = node.props[param.name];
			args.push(serializeValue(val, paramMap, collector));
		}
		while (args.length > 0) {
			if (args[args.length - 1] !== "null") break;
			const paramIdx = args.length - 1;
			const param = def.params[paramIdx];
			if (!param) break;
			if (param.required) break;
			args.pop();
		}
		return `${node.typeName}(${args.join(", ")})`;
	}
	const fallbackArgs = Object.values(node.props).map((v) => serializeValue(v, paramMap, collector));
	return `${node.typeName}(${fallbackArgs.join(", ")})`;
}
function serializeStateDeclarations(stateDeclarations, paramMap, collector) {
	const lines = [];
	for (const [name, value] of Object.entries(stateDeclarations)) {
		if (value === null) continue;
		lines.push(`${name} = ${serializeValue(value, paramMap, collector)}`);
	}
	return lines;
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
function jsonToOpenUI(json, library, options) {
	const paramMap = compileSchema(library.toJSONSchema());
	const collector = new StatementCollector();
	const rootExpr = serializeElementExpr(json, paramMap, collector);
	const rootId = json.statementId || "root";
	const lines = [];
	lines.push(`${rootId} = ${rootExpr}`);
	for (const stmt of collector.getStatements()) {
		if (stmt.id === rootId) continue;
		lines.push(stmt.text);
	}
	if (options?.stateDeclarations) {
		const stateLines = serializeStateDeclarations(options.stateDeclarations, paramMap, collector);
		lines.push(...stateLines);
	}
	return lines.join("\n");
}
//#endregion
//#region src/parser/data-sources.ts
const cache = /* @__PURE__ */ new WeakMap();
/**
* Where a program's data comes from, for a "where did this come from" view: each component and
* prop's queries, the statements in between and the `$variables` read. A component written only
* in a query's arguments is listed though it does not render.
* A Mutation or an action is not a source. Component ids are positions in this parse, not stable
* keys. Null when `result` is not one the parser returned, or has no statements yet.
*/
function dataSources(result) {
	if (!cache.has(result)) cache.set(result, build(result));
	return cache.get(result);
}
function build(result) {
	const parsed = parsedStatements.get(result);
	if (!parsed) return null;
	const { statements } = parsed;
	const calls = getCallDefs(parsed.cat);
	const text = (node) => serializeASTNode(node, calls);
	const isComponent = (node) => !node.fn && !calls.has(node.name) && !Object.hasOwn(RESERVED_CALLS, node.name);
	const isAction = (node) => node.k === "Comp" && (node.name === "Action" || calls.get(node.name)?.kind === "action");
	const isLoop = (node) => {
		const def = calls.get(node.name);
		return def?.kind === "function" && !!def.lazy && node.args.length >= 3;
	};
	const resolve = (name) => {
		let target = statements.get(name);
		for (const seen = new Set([name]); target?.k === "Ref" && !seen.has(target.n);) {
			seen.add(target.n);
			target = statements.get(target.n);
		}
		return target;
	};
	const renders = (name) => {
		const target = resolve(name);
		return target?.k === "Comp" && isComponent(target);
	};
	const reached = /* @__PURE__ */ new Map();
	const follow = (name) => {
		if (reached.has(name)) return reached.get(name) ?? NOTHING;
		reached.set(name, void 0);
		const out = found();
		const target = statements.get(name);
		if (target?.k === "Comp" && target.name === RESERVED_CALLS.Query) {
			out.queries.add(name);
			target.args.slice(0, 2).forEach((arg) => walk(arg, /* @__PURE__ */ new Set(), NO_BINDINGS, out));
			out.leads = true;
		} else if (target && !(target.k === "Comp" && target.name === RESERVED_CALLS.Mutation)) {
			if (walk(target, /* @__PURE__ */ new Set(), NO_BINDINGS, out) || !out.components.size) out.via.add(name);
		}
		reached.set(name, out);
		return out;
	};
	const walk = (start, scope, binds, out) => {
		const skipped = /* @__PURE__ */ new Set();
		const skip = (node) => walkAST(node, (n) => void skipped.add(n));
		walkAST(start, (node) => {
			if (skipped.has(node)) return;
			if (isAction(node)) return skip(node);
			if (node.k === "Comp" && isComponent(node)) {
				if (node.componentId) out.components.add(node.componentId);
				return skip(node);
			}
			if (node.k === "Comp" && isLoop(node)) {
				const name = boundName(node.args[1]);
				const inner = name ? new Set([...scope, name]) : scope;
				node.args.forEach((arg, i) => i !== 1 && walk(arg, i === 0 ? scope : inner, binds, out));
				return skip(node);
			}
			if (node.k === "StateRef" && Object.hasOwn(result.stateDeclarations, node.n)) out.state.add(node.n);
			if (node.k !== "Ref" || scope.has(node.n)) return;
			if (!binds.has(node.n) && renders(node.n)) return void out.components.add(node.n);
			const binding = binds.get(node.n);
			if (binding) return void walk(binding.list, /* @__PURE__ */ new Set(), binding.outer, out);
			const from = follow(node.n);
			for (const key of KEYS) from[key].forEach((n) => out[key].add(n));
			if (from.leads) out.leads = true;
		});
		return out.leads;
	};
	const collect = (from, bound) => {
		const out = found();
		walk(from, /* @__PURE__ */ new Set(), bound, out);
		return Object.fromEntries(KEYS.map((key) => [key, [...out[key]]]));
	};
	const components = {};
	const add = (node, id, bound) => {
		const names = parsed.cat?.get(node.name)?.params.map((p) => p.name) ?? [];
		const props = {};
		names.forEach((name, i) => {
			const arg = node.args[i];
			if (arg) props[name] = {
				...collect(arg, bound),
				expr: text(arg)
			};
		});
		const union = (key) => [...new Set(Object.values(props).flatMap((prop) => prop[key]))];
		components[id] = {
			queries: union("queries"),
			via: union("via"),
			state: union("state"),
			props
		};
	};
	const visit = (start, bound) => {
		const skipped = /* @__PURE__ */ new Set();
		walkAST(start, (node) => {
			if (skipped.has(node)) return;
			if (node.k !== "Comp") return;
			if (isLoop(node)) {
				const name = boundName(node.args[1]);
				const inner = name ? new Map(bound).set(name, {
					list: node.args[0],
					outer: bound
				}) : bound;
				node.args.forEach((arg, i) => i !== 1 && visit(arg, i === 0 ? bound : inner));
				return walkAST(node, (n) => void skipped.add(n));
			}
			const id = isComponent(node) ? node.componentId : void 0;
			try {
				if (id) add(node, id, bound);
			} catch (error) {
				if (!(error instanceof RangeError)) throw error;
			}
		});
	};
	try {
		const orphaned = new Set(result.meta.orphaned);
		const isCall = (node, name) => node?.k === "Comp" && node.name === name;
		for (const [name, expr] of statements) {
			const data = isCall(expr, RESERVED_CALLS.Query) || isCall(expr, RESERVED_CALLS.Mutation);
			if (!orphaned.has(name) && !data) visit(expr, NO_BINDINGS);
		}
		for (const [name, expr] of statements) {
			const target = resolve(name);
			if (!orphaned.has(name) && target !== expr && target?.k === "Comp" && target.componentId) {
				const entry = components[target.componentId];
				if (entry) components[name] = entry;
			}
		}
		const deep = /* @__PURE__ */ new Set();
		const gather = (entry) => {
			if (deep.has(entry)) return;
			deep.add(entry);
			for (const child of Object.values(entry.props).flatMap((prop) => prop.components)) {
				const inner = components[child];
				if (!inner) continue;
				gather(inner);
				for (const key of [
					"queries",
					"via",
					"state"
				]) entry[key] = [...new Set([...entry[key], ...inner[key]])];
			}
		};
		Object.values(components).forEach(gather);
		const formulas = {};
		for (const entry of Object.values(components)) entry.via.forEach((name) => formulas[name] ??= text(statements.get(name)));
		return {
			components,
			formulas
		};
	} catch (error) {
		if (error instanceof RangeError) return null;
		throw error;
	}
}
const KEYS = [
	"queries",
	"via",
	"state",
	"components"
];
const found = () => ({
	queries: /* @__PURE__ */ new Set(),
	via: /* @__PURE__ */ new Set(),
	state: /* @__PURE__ */ new Set(),
	components: /* @__PURE__ */ new Set(),
	leads: false
});
const NOTHING = found();
const NO_BINDINGS = /* @__PURE__ */ new Map();
/** The name an `@Each` binds: `"r"` or `r`. */
function boundName(arg) {
	return arg.k === "Ref" ? arg.n : arg.k === "Str" ? arg.v : void 0;
}
//#endregion
//#region src/runtime/state-field.ts
function resolveStateField(name, bindingValue, store, evaluationContext, fieldGetter, fieldSetter) {
	if (isReactiveAssign(bindingValue) && store && evaluationContext) {
		const { target, expr } = bindingValue;
		return {
			name,
			value: store.get(target),
			setValue: (value) => {
				const extraScope = { $value: value };
				const nextValue = evaluate(expr, {
					...evaluationContext,
					extraScope
				});
				store.set(target, nextValue);
			},
			isReactive: true
		};
	}
	return {
		name,
		value: fieldGetter(name) ?? bindingValue,
		setValue: (value) => fieldSetter(name, value),
		isReactive: false
	};
}
//#endregion
export { ACTION_STEPS, BuiltinActionType, McpToolError, ToolNotFoundError, action, autoClose, buildMessage, buildSignature, builtInValidators, createLibrary, createParser, createQueryManager, createStore, createStreamingParser, dataSources, defineAction, defineComponent, defineFunction, enrichErrors, evaluate, evaluateElementProps, evaluateRoot, extractToolResult, generatePrompt, generateSystemPrompt, isElementNode, isReactiveAssign, isReactiveSchema, jsonToOpenUI, markReactive, mergeStatements, parse, parseExpression, parseMessage, parseRules, parseStructuredRules, resolveStateField, split, steps, stripReactiveAssign, tagSchemaId, tokenize, validate, walkAST };

