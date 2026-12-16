// Vendored from @openuidev/react-lang@1.3.0 (dist/index.native.mjs), MIT License.
// See LICENSE-openui-react-lang. The npm package resolves its web build under
// Paseo's plugin compiler and pulls in DOM-only devtools, so the React Native
// build is kept here. Changes: the source map comment is removed, lang-core is
// imported from the vendored copy in shared/vendor/lang-core, and observability
// from the vendored copy in ./observability.
import { ACTION_STEPS, ACTION_STEPS as ACTION_STEPS$1, BuiltinActionType, BuiltinActionType as BuiltinActionType$1, ToolNotFoundError, ToolNotFoundError as ToolNotFoundError$1, action, buildMessage, builtInValidators, createLibrary as createLibrary$1, createParser, createQueryManager, createStore, createStreamingParser, createStreamingParser as createStreamingParser$1, dataSources, defineAction, defineComponent as defineComponent$1, defineFunction, enrichErrors, evaluate, evaluateRoot, extractToolResult, extractToolResult as extractToolResult$1, generatePrompt, generateSystemPrompt, isElementNode, isReactiveAssign, markReactive, mergeStatements, parseMessage, parseMessage as parseMessage$1, parseRules, parseStructuredRules, resolveStateField, steps, tagSchemaId, validate, validate as validate$1 } from "../../../shared/openui/vendor/lang-core/index.mjs";
import { observability } from "./observability/index.mjs";
import React, { Component, Fragment, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Fragment as Fragment$1, jsx, jsxs } from "react/jsx-runtime";
//#region src/publishLibrary.ts
/**
* Shared with `@openuidev/devtools` via `Symbol.for`. Not a public API —
* the live library object stays off the observability bus (serializable ping
* only). Keep the string in sync with `packages/devtools/src/libraryRegistry.ts`.
*/
const DEVTOOLS_LIBRARIES_KEY = Symbol.for("openui.devtools.libraries");
const LIBRARY_EVENT_KIND = "react-lang:library";
function libraryKey(library) {
	return library.id ?? library.root ?? Object.keys(library.components).sort().join(",");
}
function getRegistry() {
	const store = globalThis;
	return store[DEVTOOLS_LIBRARIES_KEY] ??= {};
}
/** Dev-only: stash the live library and emit a serializable registration ping. */
function publishLibrary(library, key = libraryKey(library)) {
	getRegistry()[key] = library;
	observability.info({
		kind: LIBRARY_EVENT_KIND,
		__libraryId: library.__libraryId,
		...library.id !== void 0 ? { id: library.id } : {},
		...library.root !== void 0 ? { root: library.root } : {},
		components: Object.keys(library.components),
		message: library.id ? `Library "${library.id}" registered` : `Library registered (root: ${library.root ?? "none"})`
	});
}
//#endregion
//#region src/library.ts
function defineComponent(config) {
	return defineComponent$1(config);
}
function createLibrary(input) {
	return published(createLibrary$1(input));
}
let extendCount = 0;
function published(library, key = libraryKey(library)) {
	if (process.env["NODE_ENV"] !== "production") publishLibrary(library, key);
	const extend = library.extend;
	return Object.assign(library, { extend: ((ext) => published(extend(ext), `${key}:extend-${++extendCount}`)) });
}
//#endregion
//#region src/provenance.ts
const SOURCE = "data-openui-source";
const PROP = "data-openui-prop";
const NONE = Object.freeze({});
function createBindSource(id) {
	if (!id) return () => NONE;
	const root = Object.freeze({ [SOURCE]: id });
	return (prop) => prop === void 0 ? root : {
		[SOURCE]: id,
		[PROP]: prop
	};
}
/** Renderer's per-element mount component, so a fiber walk can recognize it. */
const renderNodeTypes = /* @__PURE__ */ new WeakSet();
/** An element, also from another frame (an iframe has its own `Element`). */
const isElement = (value) => value?.nodeType === 1;
/** The nearest element marked for `id`: its root (no prop) or any of its props. */
function closestBound(from, id, prop) {
	for (let el = from; el; el = el.parentElement) if (el.getAttribute(SOURCE) === id && el.hasAttribute(PROP) === prop) return el;
}
/**
* The component, and prop, under a clicked element, for an inspect mode. It walks React's tree up
* to the nearest component that has a statement, so a component without `bindSource()` is found
* too, as is content it renders into a portal. Without React's internals it reads the
* `bindSource` attributes only. Null when no component is found.
*
* `boundary` is the element of the UI that owns the inspect mode: a component above it, such as
* one that renders that UI inside another `Renderer`, is not returned.
*/
function readSourceTarget(target, boundary) {
	const start = isElement(target) ? target : target?.parentElement ?? null;
	if (!start) return null;
	const node = nearestRenderedComponent(start, boundary);
	if (node === "boundary") return null;
	if (!node) return readFromAttributes(start, boundary);
	const propElement = closestBound(start, node.id, true);
	const element = closestBound(start, node.id, false) ?? node.firstElement ?? propElement;
	if (!element) return null;
	return {
		id: node.id,
		prop: propElement?.getAttribute(PROP) ?? void 0,
		element,
		propElement
	};
}
function readFromAttributes(start, boundary) {
	const bound = start.closest(`[${SOURCE}]`);
	const id = bound?.getAttribute(SOURCE);
	if (!bound || !id || boundary && bound.contains(boundary)) return null;
	const isProp = bound.hasAttribute(PROP);
	return {
		id,
		prop: isProp ? bound.getAttribute(PROP) ?? void 0 : void 0,
		element: isProp && closestBound(bound, id, false) || bound,
		propElement: isProp ? bound : void 0
	};
}
/** The fiber of the nearest element React created. A chart library's own SVG has none. */
function fiberOf(start) {
	for (let el = start; el; el = el.parentElement) {
		const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
		const fiber = key ? el[key] : void 0;
		if (fiber) return currentOf(fiber);
	}
	return null;
}
/**
* A DOM node keeps the fiber it was created with, which after an update can be the previous
* render's copy. Its tree leads to the root that is not current; then the other copy is current.
*/
function currentOf(fiber) {
	let top = fiber;
	while (top.return) top = top.return;
	const root = top.stateNode;
	return root && root.current !== top && fiber.alternate ? fiber.alternate : fiber;
}
function nearestRenderedComponent(start, boundary) {
	for (let fiber = fiberOf(start); fiber; fiber = fiber.return) {
		if (boundary && fiber.stateNode === boundary) return "boundary";
		if (!renderNodeTypes.has(fiber.type)) continue;
		const el = fiber.memoizedProps?.el;
		const id = el?.statementId ?? el?.componentId;
		if (id) return {
			id,
			firstElement: firstElement(fiber)
		};
	}
	return null;
}
/** The first DOM element a component renders. */
function firstElement(fiber) {
	for (let child = fiber.child; child; child = child.sibling) {
		if (isElement(child.stateNode)) return child.stateNode;
		const found = firstElement(child);
		if (found) return found;
	}
}
//#endregion
//#region src/components/index.native.tsx
/** Default query loader: a small spinner pinned to the top-right corner. */
function Spinner() {
	return /* @__PURE__ */ jsx(ActivityIndicator, {
		size: "small",
		color: "#3b82f6",
		"aria-label": "Loading data",
		style: {
			position: "absolute",
			top: 8,
			right: 8,
			zIndex: 10
		}
	});
}
function View$1({ dimmed, hidden, style, ...props }) {
	return /* @__PURE__ */ jsx(View, {
		...props,
		style: [
			dimmed !== void 0 && { opacity: dimmed ? .7 : 1 },
			hidden && { display: "none" },
			style
		]
	});
}
/** A button that runs `onActivate` unless disabled or the press handler calls preventDefault(). */
function Button({ onActivate, controls: _controls, onPress, disabled, children, ...props }) {
	return /* @__PURE__ */ jsx(Pressable, {
		role: "button",
		...props,
		disabled,
		onPress: (event) => {
			if (disabled || event.isDefaultPrevented()) return;
			onPress?.(event);
			if (!event.isDefaultPrevented()) onActivate();
		},
		children: typeof children === "string" || typeof children === "number" ? /* @__PURE__ */ jsx(Text, { children }) : children
	});
}
function Section({ style, ...props }) {
	return /* @__PURE__ */ jsx(View, {
		...props,
		style: [{ position: "relative" }, style]
	});
}
//#endregion
//#region src/context.ts
const OpenUIContext = createContext(null);
/**
* Access the full OpenUI context. Throws if used outside a <Renderer />.
*/
function useOpenUI() {
	const ctx = useContext(OpenUIContext);
	if (!ctx) throw new Error("useOpenUI must be used within a <Renderer /> component.");
	return ctx;
}
/**
* Get the renderNode function for rendering nested component values.
*/
function useRenderNode() {
	return useOpenUI().renderNode;
}
/**
* Get the triggerAction function for firing structured action events.
*
* @example
* ```tsx
* const triggerAction = useTriggerAction();
* <button onClick={() => triggerAction("Submit", "myForm")}>
* ```
*/
function useTriggerAction() {
	return useOpenUI().triggerAction;
}
/**
* Whether the LLM is currently streaming content.
*/
function useIsStreaming() {
	return useOpenUI().isStreaming;
}
/**
* Whether any Query is currently fetching data.
* Useful for showing skeleton/loading states in data-driven components.
*/
function useIsQueryLoading() {
	return useOpenUI().isQueryLoading;
}
/**
* Get a form field value from the form state context.
*
* @example
* ```tsx
* const getFieldValue = useGetFieldValue();
* const name = getFieldValue("contactForm", "name");
* ```
*/
function useGetFieldValue() {
	return useOpenUI().getFieldValue;
}
/**
* Get the setFieldValue function for updating form field values.
*
* @example
* ```tsx
* const setFieldValue = useSetFieldValue();
* <input onChange={(e) => setFieldValue("contactForm", "Input", "name", e.target.value, false)} />
* ```
*/
function useSetFieldValue() {
	return useOpenUI().setFieldValue;
}
const FormNameContext = createContext(void 0);
/**
* Get the current form name (set by the nearest parent Form component).
* Returns undefined if not inside a Form.
*/
function useFormName() {
	return useContext(FormNameContext);
}
/**
* Persists a component's default/initial value into form state once streaming
* finishes — but only if the user hasn't already set a value.
*
* Call this inside any form component that has a `defaultValue` or
* `defaultChecked` prop. It is a no-op during streaming so that LLM
* prop changes don't fight with partial state.
*
* @param shouldTriggerSaveCallback — defaults to `false` (only local state, no message persistence)
*/
function useSetDefaultValue({ formName, componentType, name, existingValue, defaultValue, shouldTriggerSaveCallback = false }) {
	const setFieldValue = useSetFieldValue();
	const isStreaming = useIsStreaming();
	useEffect(() => {
		if (!isStreaming && existingValue === void 0 && defaultValue !== void 0) setFieldValue(formName, componentType, name, defaultValue, shouldTriggerSaveCallback);
	}, [
		defaultValue,
		existingValue,
		formName,
		componentType,
		name,
		isStreaming,
		setFieldValue,
		shouldTriggerSaveCallback
	]);
}
//#endregion
//#region src/responseBundle.ts
const SCRIPTS = "]]>openui:scripts";
const CONTENT_LINE = /^\]\]>openui:content(?:\?.*)?\r?$(\n?)/m;
const BARE_SCRIPTS = /^\]\]>openui:scripts(?=\?|\r?$)/gm;
function markerIndex(text) {
	if (!text.includes("]]>")) return -1;
	let quote = "";
	let escaped = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quote) {
			if (escaped) escaped = false;
			else if (c === "\\") escaped = true;
			else if (c === quote) quote = "";
		} else if (c === "#" || c === "/" && text[i + 1] === "/") {
			const newline = text.indexOf("\n", i);
			if (newline < 0) return -1;
			i = newline;
		} else if (c === "\"" || c === "'") quote = c;
		else if (text.startsWith("]]>", i)) return i;
	}
	return -1;
}
function readScripts(header, payload) {
	try {
		const { count } = JSON.parse(header);
		const values = JSON.parse(payload);
		if (!Array.isArray(values) || !Number.isSafeInteger(count) || count !== values.length) return null;
		const names = /* @__PURE__ */ new Set();
		for (const script of values) {
			if (!script || typeof script.name !== "string" || !script.name || typeof script.code !== "string" || names.has(script.name)) return null;
			names.add(script.name);
		}
		return {
			names,
			revision: JSON.stringify(values.map((script) => ({
				name: script.name,
				code: script.code
			})).sort((a, b) => a.name.localeCompare(b.name)))
		};
	} catch {
		return null;
	}
}
/** Reads an OpenUI Cloud response: a stored message (see parseMessage) plus its scripts section. */
function parseResponseBundle(response, streaming) {
	const text = response ?? "";
	const line = CONTENT_LINE.exec(text);
	const framed = !!line && (!streaming || line[1] === "\n");
	const { content, attributes, end } = parseMessage$1(text.replace(BARE_SCRIPTS, "$& "), { streaming });
	let program = content;
	let section = false;
	let scripts = null;
	const at = markerIndex(program);
	if (at >= 0 && program.startsWith(SCRIPTS, at)) {
		section = true;
		const newline = program.indexOf("\n", at);
		let to = program.length;
		if (newline >= 0) {
			const next = markerIndex(program.slice(newline + 1));
			if (next >= 0) to = newline + 1 + next;
			scripts = readScripts(program.slice(at + 17, newline), program.slice(newline + 1, to));
		}
		const before = at > 0 ? program.slice(0, at).replace(/\r?\n$/, "") : "";
		const after = program.slice(to);
		program = after ? `${before}\n${after}` : before;
	}
	const metadata = {};
	if (!framed && !section && !end) return {
		program,
		metadata,
		scripts: /* @__PURE__ */ new Set(),
		complete: true,
		isBundle: false,
		error: void 0
	};
	if (framed && attributes.name !== void 0) metadata.name = attributes.name;
	const error = section && !scripts ? "Invalid scripts bundle" : void 0;
	return {
		program,
		metadata,
		scripts: scripts?.names ?? /* @__PURE__ */ new Set(),
		complete: !error && (end || !streaming || !framed),
		isBundle: true,
		error: streaming ? void 0 : error,
		...scripts?.names.size ? { scriptRevision: scripts.revision } : {}
	};
}
//#endregion
//#region src/hooks/useOpenUIErrors.ts
const RELIABILITY_DOCS_URL = "https://www.openui.com/docs/openui-lang/reliability";
function formatErrorsMessage(errors) {
	const lines = errors.map((error) => `  - ${error.source}/${error.code}: ${error.message}`);
	return [
		`[openui] Rendered with ${errors.length} error${errors.length === 1 ? "" : "s"}:`,
		...lines,
		`See ${RELIABILITY_DOCS_URL} for how to fix and prevent these errors.`
	].join("\n");
}
/** Aggregates Renderer errors and owns the public onError callback behavior. */
function useOpenUIErrors({ response, isStreaming, result, evaluatedResult, library, querySnapshot, parseExceptionRef, runtimeErrorsRef, renderErrorsRef, onError }) {
	const errorsRef = useRef([]);
	const [errorRevision, setErrorRevision] = useState(0);
	const lastErrorKeyRef = useRef("");
	const onErrorRef = useRef(onError);
	onErrorRef.current = onError;
	useEffect(() => {
		if (isStreaming) {
			errorsRef.current = [];
			if (lastErrorKeyRef.current !== "") {
				lastErrorKeyRef.current = "";
				onErrorRef.current?.([]);
			}
			return;
		}
		const errors = [];
		if (parseExceptionRef.current) errors.push(parseExceptionRef.current);
		if (response && !result?.meta.statementCount && !parseExceptionRef.current) errors.push({
			source: "parser",
			code: "parse-failed",
			message: "Response could not be parsed as valid openui-lang",
			hint: `The entire response must be valid openui-lang code starting with root = ${library.root ?? "Root"}(...)`
		});
		if (result?.meta.errors.length) errors.push(...enrichErrors(result.meta.errors, library.toJSONSchema(), Object.keys(library.components)));
		errors.push(...runtimeErrorsRef.current);
		errors.push(...renderErrorsRef.current);
		renderErrorsRef.current = [];
		errors.push(...querySnapshot.__openui_errors ?? []);
		errorsRef.current = errors;
		const errorKey = JSON.stringify(errors);
		if (errorKey === lastErrorKeyRef.current) return;
		lastErrorKeyRef.current = errorKey;
		setErrorRevision((revision) => revision + 1);
		if (onErrorRef.current) onErrorRef.current(errors);
		else if (errors.length > 0) console.error(formatErrorsMessage(errors));
	}, [
		isStreaming,
		response,
		result,
		evaluatedResult,
		querySnapshot,
		library,
		parseExceptionRef,
		runtimeErrorsRef,
		renderErrorsRef
	]);
	return {
		errorsRef,
		errorRevision
	};
}
//#endregion
//#region src/hooks/streamEvent.ts
/**
* Producer-side contract for the stream lifecycle events this package emits on
* `@openuidev/observability`. Intentionally duplicated (not imported) in
* `@openuidev/observability-cloud` (src/events/stream.ts), which consumes these
* events; the two packages have no dependency on each other. Keep the string
* constants and the settled detail shape in sync when changing either side.
*/
const STREAM_EVENT_KIND = "react-lang:stream";
const STREAM_PHASE_STREAMING = "streaming";
const STREAM_PHASE_SETTLED = "settled";
/** The Renderer unmounted while streaming, so the stream will never settle. */
const STREAM_PHASE_UNMOUNTED = "unmounted";
//#endregion
//#region src/hooks/useStreamingObservability.ts
let fallbackId = 0;
function createStreamId() {
	if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
	fallbackId += 1;
	return `openui-lang-${Date.now().toString(36)}-${fallbackId.toString(36)}`;
}
function createStreamingObservabilityState() {
	return {
		id: null,
		updateIndex: 0,
		lastResponse: null,
		hasPublishedStreamingSnapshot: false,
		settled: false,
		lastSettledErrorKey: null,
		startedAt: null,
		durationMs: null
	};
}
function captureStreamTiming(state, now = Date.now()) {
	state.startedAt ??= now;
	if (state.settled) state.durationMs ??= Math.max(0, now - state.startedAt);
	const elapsedMs = state.durationMs ?? Math.max(0, now - state.startedAt);
	return {
		startedAt: state.startedAt,
		elapsedMs,
		...state.durationMs != null ? { durationMs: state.durationMs } : {}
	};
}
/** Advances a Renderer through successive stream lifecycles. */
function advanceStreamingObservability(state, isStreaming, response, settledErrorKey = null, idFactory = createStreamId) {
	if (isStreaming) {
		if (state.settled) Object.assign(state, createStreamingObservabilityState());
		state.id ??= idFactory();
		if (state.hasPublishedStreamingSnapshot && state.lastResponse === response) return null;
		state.hasPublishedStreamingSnapshot = true;
		state.lastResponse = response;
		state.updateIndex += 1;
		return {
			id: state.id,
			phase: STREAM_PHASE_STREAMING,
			updateIndex: state.updateIndex
		};
	}
	if (!state.id) return null;
	if (state.settled && (settledErrorKey === null || state.lastSettledErrorKey === settledErrorKey)) return null;
	state.updateIndex += 1;
	state.settled = true;
	state.lastSettledErrorKey = settledErrorKey;
	return {
		id: state.id,
		phase: STREAM_PHASE_SETTLED,
		updateIndex: state.updateIndex
	};
}
/** Ends a stream whose Renderer unmounted before it settled. */
function unmountStreamingObservability(state) {
	if (!state.id || state.settled) return null;
	state.updateIndex += 1;
	state.hasPublishedStreamingSnapshot = false;
	return {
		id: state.id,
		phase: STREAM_PHASE_UNMOUNTED,
		updateIndex: state.updateIndex
	};
}
function parserMetadata(result) {
	if (!result) return void 0;
	return {
		incomplete: result.meta.incomplete,
		unresolved: result.meta.unresolved,
		orphaned: result.meta.orphaned,
		statementCount: result.meta.statementCount
	};
}
/**
* Publishes the incremental OpenUI Lang stream lifecycle. The stable id is
* created only after this Renderer instance has actually entered streaming.
*/
function useStreamingObservability({ response, isStreaming, result, errorsRef, errorRevision, publish = true, __libraryId }) {
	const streamRef = useRef(createStreamingObservabilityState());
	const lastStreamingRef = useRef({ result: null });
	useEffect(() => {
		const stream = streamRef.current;
		return () => {
			const update = unmountStreamingObservability(stream);
			if (!update) return;
			const { result: lastResult, __libraryId: lastLibraryId } = lastStreamingRef.current;
			const startedAt = stream.startedAt ?? Date.now();
			const durationMs = Math.max(0, Date.now() - startedAt);
			observability.warn({
				id: update.id,
				kind: STREAM_EVENT_KIND,
				phase: update.phase,
				updateIndex: update.updateIndex,
				response: stream.lastResponse,
				responseLength: stream.lastResponse?.length ?? 0,
				parser: parserMetadata(lastResult),
				startedAt,
				elapsedMs: durationMs,
				durationMs,
				...lastLibraryId !== void 0 ? { __libraryId: lastLibraryId } : {},
				message: "Stream interrupted"
			});
		};
	}, []);
	useEffect(() => {
		if (!publish) return;
		const errors = errorsRef.current;
		const settledErrorKey = isStreaming ? null : JSON.stringify(errors);
		const update = advanceStreamingObservability(streamRef.current, isStreaming, response, settledErrorKey);
		const libraryIdFields = __libraryId !== void 0 ? { __libraryId } : {};
		if (isStreaming) {
			if (update) {
				lastStreamingRef.current = {
					result,
					__libraryId
				};
				observability.info({
					id: update.id,
					kind: STREAM_EVENT_KIND,
					phase: update.phase,
					updateIndex: update.updateIndex,
					response,
					responseLength: response?.length ?? 0,
					parser: parserMetadata(result),
					...captureStreamTiming(streamRef.current),
					...libraryIdFields,
					message: "OpenUI Lang is streaming"
				});
			}
			return;
		}
		if (update?.phase === "settled") observability(errors.length > 0 ? "error" : "info", {
			id: update.id,
			kind: STREAM_EVENT_KIND,
			phase: STREAM_PHASE_SETTLED,
			updateIndex: update.updateIndex,
			response,
			responseLength: response?.length ?? 0,
			parser: parserMetadata(result),
			errors,
			errorCount: errors.length,
			...captureStreamTiming(streamRef.current),
			...libraryIdFields,
			message: errors.length > 0 ? `OpenUI Lang settled with ${errors.length} error${errors.length === 1 ? "" : "s"}` : "OpenUI Lang settled"
		});
	}, [
		publish,
		isStreaming,
		response,
		result,
		errorsRef,
		errorRevision,
		__libraryId
	]);
}
//#endregion
//#region src/hooks/useOpenUIState.ts
/** Unwrap { value, componentType } wrapper from form field entries. Returns raw value. */
function unwrapFieldValue(v) {
	if (v && typeof v === "object" && !Array.isArray(v) && "value" in v) return v.value;
	return v;
}
/**
* Core state hook — extracts all form state, action handling, parser
* management, and context assembly out of the Renderer component.
*
* Store holds everything: $bindings as top-level keys, form fields nested
* under formName as plain values.
*/
function useOpenUIState({ response: raw, library, isStreaming, onAction, onStateUpdate, initialState, toolProvider, onError, publishObservability }, renderDeep) {
	const bundle = useMemo(() => parseResponseBundle(raw, isStreaming), [raw, isStreaming]);
	const blocked = isStreaming || !bundle.complete || !!bundle.error;
	const bundleBlocked = bundle.isBundle && blocked;
	const settledScripts = useRef({
		revision: null,
		names: /* @__PURE__ */ new Set()
	});
	if (!blocked) settledScripts.current = {
		revision: "scriptRevision" in bundle ? bundle.scriptRevision ?? null : null,
		names: bundle.scripts
	};
	const scriptRevision = settledScripts.current.revision;
	const scriptNames = settledScripts.current.names;
	const schema = useMemo(() => library.toJSONSchema(), [library]);
	const sp = useMemo(() => createStreamingParser$1(schema, library.root), [schema, library.root]);
	const functions = useMemo(() => Object.fromEntries(Object.entries(schema.functions ?? {}).flatMap(([name, s]) => {
		const fn = library.functions?.[name]?.fn;
		return fn ? [[name, {
			...s,
			fn
		}]] : [];
	})), [schema, library.functions]);
	const parseExceptionRef = useRef(null);
	const result = useMemo(() => {
		parseExceptionRef.current = bundle.error ? {
			source: "parser",
			code: "parse-failed",
			message: bundle.error
		} : null;
		if (!bundle.program) return null;
		try {
			return sp.set(bundle.program, !isStreaming);
		} catch (e) {
			parseExceptionRef.current = {
				source: "parser",
				code: "parse-exception",
				message: `Parser crashed: ${e instanceof Error ? e.message : String(e)}`,
				hint: "The response may contain syntax the parser cannot handle"
			};
			return null;
		}
	}, [
		sp,
		bundle.program,
		bundle.error,
		isStreaming
	]);
	const store = useMemo(() => createStore(), []);
	const queryManager = useMemo(() => createQueryManager(toolProvider ?? null), [toolProvider]);
	useEffect(() => {
		queryManager.activate();
		return () => queryManager.dispose();
	}, [queryManager]);
	const initializingRef = useRef(false);
	const storeInitKeyRef = useRef(Symbol());
	useEffect(() => {
		if (!result?.stateDeclarations && !initialState) return;
		const key = `${JSON.stringify(result?.stateDeclarations)}::${JSON.stringify(initialState)}`;
		if (storeInitKeyRef.current === key) return;
		storeInitKeyRef.current = key;
		const bindingDefaults = {};
		if (initialState) for (const [key, value] of Object.entries(initialState)) if (key.startsWith("$")) bindingDefaults[key] = value;
		else store.set(key, value);
		initializingRef.current = true;
		store.initialize(result?.stateDeclarations ?? {}, bindingDefaults);
		initializingRef.current = false;
	}, [
		result?.stateDeclarations,
		store,
		initialState
	]);
	const storeSnapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
	const querySnapshot = useSyncExternalStore(queryManager.subscribe, queryManager.getSnapshot, queryManager.getSnapshot);
	const evaluationContext = useMemo(() => ({
		getState: (name) => unwrapFieldValue(store.get(name)),
		resolveRef: (name) => {
			const mutResult = queryManager.getMutationResult(name);
			if (mutResult) return mutResult;
			return queryManager.getResult(name);
		},
		functions,
		actions: schema.actions
	}), [
		store,
		queryManager,
		functions,
		schema.actions
	]);
	const scriptDeps = useCallback((toolName) => scriptNames.has(toolName) ? { __openuiScriptRevision: scriptRevision } : void 0, [scriptRevision, scriptNames]);
	useEffect(() => {
		if (blocked) return;
		queryManager.evaluateStatements(result?.queryStatements ?? [], evaluationContext, { extraDeps: scriptDeps });
	}, [
		blocked,
		result?.queryStatements,
		queryManager,
		evaluationContext,
		scriptDeps,
		storeSnapshot
	]);
	useEffect(() => {
		if (blocked) return;
		const nodes = (result?.mutationStatements ?? []).map((mn) => ({
			statementId: mn.statementId,
			toolName: mn.toolAST ? evaluate(mn.toolAST, evaluationContext) : ""
		}));
		queryManager.registerMutations(nodes);
	}, [
		blocked,
		result?.mutationStatements,
		evaluationContext,
		queryManager
	]);
	const propsRef = useRef({
		onAction,
		onStateUpdate
	});
	propsRef.current = {
		onAction,
		onStateUpdate
	};
	const resultRef = useRef(result);
	resultRef.current = result;
	const getParseResult = useCallback(() => resultRef.current, []);
	const lastInitSnapshotRef = useRef(null);
	useEffect(() => {
		lastInitSnapshotRef.current = store.getSnapshot();
		return store.subscribe(() => {
			const currentSnapshot = store.getSnapshot();
			if (initializingRef.current || currentSnapshot === lastInitSnapshotRef.current) return;
			lastInitSnapshotRef.current = null;
			propsRef.current.onStateUpdate?.(currentSnapshot);
		});
	}, [store]);
	const getFieldValue = useCallback((formName, name) => {
		if (!formName) return unwrapFieldValue(store.get(name));
		const formData = store.get(formName);
		if (!formData || typeof formData !== "object" || Array.isArray(formData)) return void 0;
		return unwrapFieldValue(formData[name]);
	}, [store]);
	const setFieldValue = useCallback((formName, componentType, name, value, shouldTriggerSaveCallback = true) => {
		const wrapped = {
			value,
			componentType
		};
		if (!formName) store.set(name, wrapped);
		else {
			const raw = store.get(formName);
			const formData = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
			store.set(formName, {
				...formData,
				[name]: wrapped
			});
		}
		if (shouldTriggerSaveCallback) propsRef.current.onStateUpdate?.(store.getSnapshot());
	}, [store]);
	const getFormPayload = useCallback((formName) => {
		if (formName) {
			const raw = store.get(formName);
			if (raw && typeof raw === "object" && !Array.isArray(raw)) return { [formName]: raw };
		}
		return store.getSnapshot();
	}, [store]);
	const triggerAction = useCallback(async (userMessage, formName, action) => {
		if (bundleBlocked) return;
		const { onAction: handler } = propsRef.current;
		if (action && !("steps" in action)) {
			const formPayload = getFormPayload(formName);
			const actionType = action.type || BuiltinActionType$1.ContinueConversation;
			if (schema.actions && Object.prototype.hasOwnProperty.call(schema.actions, actionType)) return;
			const params = { ...action.params || {} };
			if (action.url) params.url = action.url;
			if (action.context) params.context = action.context;
			handler?.({
				type: actionType,
				params,
				humanFriendlyMessage: userMessage,
				formState: formPayload,
				formName
			});
			return;
		}
		const actionPlan = action;
		if (actionPlan?.steps) {
			for (const step of actionPlan.steps) switch (step.type) {
				case ACTION_STEPS$1.Run:
					if (step.refType === "mutation") {
						const mn = resultRef.current?.mutationStatements?.find((m) => m.statementId === step.statementId);
						const evaluatedArgs = mn?.argsAST ? evaluate(mn.argsAST, evaluationContext) : {};
						if (!await queryManager.fireMutation(step.statementId, evaluatedArgs)) return;
					} else queryManager.invalidate([step.statementId]);
					break;
				case ACTION_STEPS$1.ToAssistant:
					handler?.({
						type: BuiltinActionType$1.ContinueConversation,
						params: step.context !== void 0 ? { context: step.context } : {},
						humanFriendlyMessage: step.message,
						formState: getFormPayload(formName),
						formName
					});
					break;
				case ACTION_STEPS$1.OpenUrl:
					handler?.({
						type: BuiltinActionType$1.OpenUrl,
						params: { url: step.url },
						humanFriendlyMessage: "",
						formState: getFormPayload(formName),
						formName
					});
					break;
				case "custom_action":
					handler?.({
						type: step.name,
						params: step.params,
						humanFriendlyMessage: "",
						formState: getFormPayload(formName),
						formName
					});
					break;
				case ACTION_STEPS$1.Set: {
					if (!step.valueAST) {
						console.warn(`[openui] Set action for ${step.target} has no valueAST — skipping`);
						break;
					}
					const value = evaluate(step.valueAST, evaluationContext);
					store.set(step.target, value);
					break;
				}
				case ACTION_STEPS$1.Reset: {
					const decls = resultRef.current?.stateDeclarations ?? {};
					for (const target of step.targets) store.set(target, decls[target] ?? null, { pristine: true });
					break;
				}
			}
			return;
		}
		handler?.({
			type: BuiltinActionType$1.ContinueConversation,
			params: {},
			humanFriendlyMessage: userMessage,
			formState: getFormPayload(formName),
			formName
		});
	}, [
		bundleBlocked,
		queryManager,
		evaluationContext,
		getFormPayload,
		store,
		schema.actions
	]);
	const renderErrorsRef = useRef([]);
	const isStreamingRef = useRef(isStreaming);
	isStreamingRef.current = isStreaming;
	const reportError = useCallback((error) => {
		if (isStreamingRef.current) return;
		renderErrorsRef.current.push(error);
	}, []);
	const isQueryLoading = querySnapshot.__openui_loading.length > 0 || isStreaming && bundleBlocked && (result?.queryStatements.length ?? 0) > 0;
	const queryErrors = useMemo(() => querySnapshot.__openui_errors.filter((error) => error.source === "query"), [querySnapshot]);
	const retryQueries = useCallback(() => {
		if (bundleBlocked) return;
		queryManager.invalidate(queryErrors.map((error) => error.statementId));
	}, [
		bundleBlocked,
		queryManager,
		queryErrors
	]);
	const runtimeErrorsRef = useRef([]);
	const evaluatedResult = useMemo(() => {
		if (!result?.root && !result?.rootExpression) return result;
		const errors = [];
		const evalCtx = {
			ctx: evaluationContext,
			library,
			store,
			errors
		};
		try {
			const evaluatedRoot = evaluateRoot(result, evalCtx);
			runtimeErrorsRef.current = errors;
			return {
				...result,
				root: evaluatedRoot
			};
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			errors.push({
				source: "runtime",
				code: "runtime-error",
				message: `Prop evaluation failed: ${msg}`
			});
			runtimeErrorsRef.current = errors;
			return result;
		}
	}, [
		result,
		evaluationContext,
		library,
		store,
		storeSnapshot,
		querySnapshot
	]);
	const contextValue = useMemo(() => ({
		library,
		renderNode: renderDeep,
		triggerAction,
		isStreaming: blocked,
		getFieldValue,
		setFieldValue,
		store,
		evaluationContext,
		reportError,
		isQueryLoading,
		getParseResult,
		queryManager
	}), [
		library,
		renderDeep,
		blocked,
		isQueryLoading,
		triggerAction,
		getFieldValue,
		setFieldValue,
		store,
		evaluationContext,
		reportError,
		getParseResult,
		queryManager,
		storeSnapshot,
		querySnapshot
	]);
	const { errorsRef, errorRevision } = useOpenUIErrors({
		response: bundle.program,
		isStreaming,
		result,
		evaluatedResult,
		library,
		querySnapshot,
		parseExceptionRef,
		runtimeErrorsRef,
		renderErrorsRef,
		onError
	});
	useStreamingObservability({
		response: bundle.program,
		isStreaming,
		result,
		errorsRef,
		errorRevision,
		publish: publishObservability,
		__libraryId: library.__libraryId
	});
	return {
		result: evaluatedResult,
		parseResult: result,
		contextValue,
		isQueryLoading,
		queryErrors,
		retryQueries
	};
}
//#endregion
//#region src/Renderer.tsx
/**
* Error boundary that intentionally shows the last successfully rendered
* children when a render error occurs. This "show last good state" behavior
* prevents the UI from going blank during streaming or transient evaluation
* errors, and auto-recovers when new valid children arrive.
*/
var ElementErrorBoundary = class extends Component {
	lastValidChildren = null;
	constructor(props) {
		super(props);
		this.state = { hasError: false };
	}
	static getDerivedStateFromError() {
		return { hasError: true };
	}
	componentDidMount() {
		if (!this.state.hasError) this.lastValidChildren = this.props.children;
	}
	componentDidUpdate(prevProps) {
		if (!this.state.hasError) this.lastValidChildren = this.props.children;
		if (this.state.hasError && prevProps.children !== this.props.children) this.setState({ hasError: false });
	}
	componentDidCatch(error) {
		const name = this.props.componentName ?? "Unknown";
		this.props.onError?.({
			source: "runtime",
			code: "render-error",
			component: name,
			message: `Component ${name} render failed: ${error.message}`
		});
	}
	render() {
		if (this.state.hasError) return this.lastValidChildren;
		return this.props.children;
	}
};
/**
* Recursively renders a parsed value (element, array, primitive)
* into React nodes.
*/
function renderDeep(value) {
	if (value == null) return null;
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);
	if (typeof value === "boolean") return String(value);
	if (Array.isArray(value)) return value.map((v, i) => /* @__PURE__ */ jsx(Fragment, { children: renderDeep(v) }, i));
	if (typeof value === "object" && value !== null) {
		const obj = value;
		if (obj.type === "element") return /* @__PURE__ */ jsx(RenderNode, { node: obj });
	}
	return null;
}
/**
* True when two values render the same: equal plain data, with elements compared on what
* RenderNodeInner reads (typeName, statementId, props). `partial` is skipped: the parser sets
* it on every element of a pass, so it flips for finished elements while later ones stream.
*/
function rendersSame(a, b, depth = 0) {
	if (Object.is(a, b)) return true;
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	if (depth > 64) return false;
	if (Array.isArray(a)) {
		if (!Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!rendersSame(a[i], b[i], depth + 1)) return false;
		return true;
	}
	if (Array.isArray(b)) return false;
	if (isElementNode(a) || isElementNode(b)) return isElementNode(a) && isElementNode(b) && a.typeName === b.typeName && a.statementId === b.statementId && a.componentId === b.componentId && rendersSame(a.props, b.props, depth + 1);
	const proto = Object.getPrototypeOf(a);
	if (proto !== Object.getPrototypeOf(b) || proto !== Object.prototype && proto !== null) return false;
	const keys = Object.keys(a);
	const keysB = Object.keys(b);
	if (keys.length !== keysB.length) return false;
	for (let i = 0; i < keys.length; i++) {
		const k = keys[i];
		if (k !== keysB[i]) return false;
		if (!rendersSame(a[k], b[k], depth + 1)) return false;
	}
	return true;
}
/**
* Renders a single ElementNode. Memoized: an element a chunk leaves unchanged renders the
* same (rendersSame), so it skips rendering; a store, query or context change re-renders
* every node.
*/
const RenderNode = React.memo(function RenderNode({ node }) {
	const { library, reportError } = useOpenUI();
	const Comp = library.components[node.typeName]?.component;
	if (!Comp) return null;
	return /* @__PURE__ */ jsx(ElementErrorBoundary, {
		componentName: node.typeName,
		onError: reportError,
		children: /* @__PURE__ */ jsx(RenderNodeInner, {
			el: node,
			Comp
		})
	});
}, (prev, next) => rendersSame(prev.node, next.node));
/**
* Renders a resolved element using its renderer.
* Props are already evaluated by evaluate-tree — no AST awareness needed.
*/
function RenderNodeInner({ el, Comp }) {
	const renderNode = useRenderNode();
	const id = el.statementId ?? el.componentId;
	const bindSource = useMemo(() => createBindSource(id), [id]);
	return /* @__PURE__ */ jsx(Comp, {
		props: el.props,
		renderNode,
		statementId: el.statementId,
		bindSource
	});
}
renderNodeTypes.add(RenderNodeInner);
function RendererRoot({ response, library, isStreaming = false, onAction, onStateUpdate, initialState, onParseResult, toolProvider, queryLoader, children, onError, publishObservability }) {
	const onParseResultRef = useRef(onParseResult);
	onParseResultRef.current = onParseResult;
	const toolProviderInputRef = useRef(toolProvider);
	toolProviderInputRef.current = toolProvider;
	const stableToolProvider = useRef({ async callTool(toolName, args) {
		const current = toolProviderInputRef.current ?? null;
		if (current == null) throw new Error("[openui] toolProvider is null");
		if (typeof current.callTool === "function") return extractToolResult$1(await current.callTool({
			name: toolName,
			arguments: args
		}));
		const map = current;
		const fn = map[toolName];
		if (!fn) throw new ToolNotFoundError$1(toolName, Object.keys(map));
		return fn(args);
	} });
	const resolvedToolProvider = toolProvider != null ? stableToolProvider.current : null;
	const renderNode = useCallback(renderDeep, []);
	const { result, parseResult, contextValue, isQueryLoading, queryErrors, retryQueries } = useOpenUIState({
		response,
		library,
		isStreaming,
		onAction,
		onStateUpdate,
		initialState,
		toolProvider: resolvedToolProvider,
		onError,
		publishObservability
	}, renderNode);
	useEffect(() => {
		onParseResultRef.current?.(parseResult);
	}, [parseResult]);
	const query = useMemo(() => ({
		isLoading: isQueryLoading,
		errors: queryErrors,
		retry: retryQueries,
		isRetrying: queryErrors.length > 0 && isQueryLoading
	}), [
		isQueryLoading,
		queryErrors,
		retryQueries
	]);
	const value = {
		root: result?.root ?? null,
		query,
		queryLoader
	};
	return /* @__PURE__ */ jsx(OpenUIContext.Provider, {
		value: contextValue,
		children: /* @__PURE__ */ jsx(RendererContext.Provider, {
			value,
			children
		})
	});
}
const RendererContext = createContext(null);
function useRendererContext() {
	const context = useContext(RendererContext);
	if (!context) throw new Error("Renderer slots must be used within Renderer.Root or Renderer.");
	return context;
}
/** Access query loading, failures, and retry within the nearest Renderer root. */
function useRendererQuery() {
	return useRendererContext().query;
}
/** Displays generated content, preserving mounted components while queries load or fail. */
function RendererContent({ hidden, ...props }) {
	const { root, query } = useRendererContext();
	if (!root) return null;
	return /* @__PURE__ */ jsx(View$1, {
		...props,
		"aria-busy": query.isLoading,
		hidden: hidden || query.errors.length > 0,
		dimmed: query.isLoading,
		children: /* @__PURE__ */ jsx(RenderNode, { node: root })
	});
}
/** Shows query loading feedback, except while a query failure is being displayed. */
function RendererQueryLoading({ children }) {
	const { query: { isLoading, errors }, queryLoader } = useRendererContext();
	if (!isLoading || errors.length > 0) return null;
	return /* @__PURE__ */ jsx(Fragment$1, { children: children === void 0 ? queryLoader ?? /* @__PURE__ */ jsx(Spinner, {}) : children });
}
/** Shows the supplied content when queries fail; renders nothing without children. */
function RendererQueryError({ children }) {
	const { errors } = useRendererQuery();
	if (errors.length === 0) return null;
	return /* @__PURE__ */ jsx(Fragment$1, { children });
}
function RendererRetry({ disabled, ...props }) {
	const { retry, isLoading, errors } = useRendererQuery();
	return /* @__PURE__ */ jsx(Button, {
		...props,
		disabled: disabled || isLoading || errors.length === 0,
		onActivate: retry
	});
}
function DefaultRendererContent() {
	const { root, query, queryLoader } = useRendererContext();
	if (!root) return null;
	return /* @__PURE__ */ jsxs(View$1, {
		"aria-busy": query.isLoading,
		style: { position: "relative" },
		children: [query.isLoading && (queryLoader ?? /* @__PURE__ */ jsx(Spinner, {})), /* @__PURE__ */ jsx(View$1, {
			dimmed: query.isLoading,
			children: /* @__PURE__ */ jsx(RenderNode, { node: root })
		})]
	});
}
function DefaultRenderer({ children, ...props }) {
	return /* @__PURE__ */ jsx(RendererRoot, {
		...props,
		children: children === void 0 ? /* @__PURE__ */ jsx(DefaultRendererContent, {}) : children
	});
}
/** Render with the default presentation, or compose slots around one shared runtime. */
const Renderer = Object.assign(DefaultRenderer, {
	Root: RendererRoot,
	Content: RendererContent,
	/** What `Renderer` shows without children, to compose with your own. */
	DefaultContent: DefaultRendererContent,
	QueryLoading: RendererQueryLoading,
	QueryError: RendererQueryError,
	Retry: RendererRetry
});
//#endregion
//#region src/runtime/reactive.ts
/**
* Mark a schema prop as reactive so runtime evaluation can preserve $bindings.
*
* The widened return type carries the eventual value shape into helpers like
* `useStateField()`. The actual bound value is still resolved at render time.
*/
function reactive(schema) {
	markReactive(schema);
	return schema;
}
//#endregion
//#region src/hooks/useStateField.ts
function useStateField(name, value) {
	const ctx = useOpenUI();
	const formName = useFormName();
	return resolveStateField(name, value, ctx.store ?? null, ctx.evaluationContext ?? null, (fieldName) => ctx.getFieldValue(formName, fieldName), (fieldName, nextValue) => ctx.setFieldValue(formName, void 0, fieldName, nextValue));
}
//#endregion
//#region src/hooks/useDataSources.ts
/**
* Where the program's data comes from, for a "where did this come from" view: each component's
* and prop's queries, formula and `$variables` (lang-core's `dataSources`), with each query's
* call, loading flag and result, and each `$variable`'s value. Call it inside `Renderer`.
* It reads the values whenever the Renderer updates, and keeps its identity until the program, a
* store value or a query result changes, so it can be passed to effects.
*/
function useDataSources() {
	const context = useOpenUI();
	useRendererQuery();
	const result = context.getParseResult();
	const found = result ? dataSources(result) : null;
	return useMemo(() => {
		if (!found || !result) return null;
		const { queryManager, evaluationContext } = context;
		return {
			...found,
			queries: Object.fromEntries(result.queryStatements.map(({ statementId: name }) => {
				const call = queryManager.getCall?.(name) ?? null;
				return [name, {
					toolName: call?.toolName,
					args: call?.args,
					loading: queryManager.isLoading(name),
					data: queryManager.getResult(name)
				}];
			})),
			state: Object.fromEntries(Object.keys(result.stateDeclarations).map((name) => [name, evaluationContext.getState(name)]))
		};
	}, [
		found,
		result,
		context
	]);
}
//#endregion
//#region src/hooks/useFormValidation.ts
const FormValidationContext = createContext(null);
function useFormValidation() {
	return useContext(FormValidationContext);
}
function useCreateFormValidation() {
	const [errors, setErrors] = useState({});
	const errorsRef = useRef(errors);
	errorsRef.current = errors;
	const fieldsRef = useRef({});
	const getFieldError = useCallback((name) => errorsRef.current[name], []);
	const validateField = useCallback((name, value, rules) => {
		const error = validate$1(value, rules);
		setErrors((prev) => {
			if (prev[name] === error) return prev;
			return {
				...prev,
				[name]: error
			};
		});
		return !error;
	}, []);
	const registerField = useCallback((name, rules, getValue) => {
		fieldsRef.current[name] = {
			rules,
			getValue
		};
	}, []);
	const unregisterField = useCallback((name) => {
		delete fieldsRef.current[name];
	}, []);
	const validateForm = useCallback(() => {
		let allValid = true;
		const newErrors = {};
		for (const [name, reg] of Object.entries(fieldsRef.current)) {
			let value = reg.getValue();
			if (value != null && typeof value === "object" && "value" in value && "componentType" in value) value = value.value;
			const error = validate$1(value, reg.rules);
			newErrors[name] = error;
			if (error) allValid = false;
		}
		setErrors(newErrors);
		return allValid;
	}, []);
	const clearFieldError = useCallback((name) => {
		setErrors((prev) => {
			if (prev[name] === void 0) return prev;
			return {
				...prev,
				[name]: void 0
			};
		});
	}, []);
	return useMemo(() => ({
		errors,
		getFieldError,
		validateField,
		registerField,
		unregisterField,
		validateForm,
		clearFieldError
	}), [
		errors,
		getFieldError,
		validateField,
		registerField,
		unregisterField,
		validateForm,
		clearFieldError
	]);
}
//#endregion
//#region src/WithPreviewRenderer.tsx
const PreviewContext = createContext(null);
function usePreviewContext() {
	const context = useContext(PreviewContext);
	if (!context) throw new Error("Preview slots must be used within WithPreviewRenderer.Root or WithPreviewRenderer.");
	return context;
}
/** Read metadata and control the nearest preview. Available even while its content is closed. */
function useRendererPreview() {
	return usePreviewContext().state;
}
function PreviewRoot({ open: controlledOpen, defaultOpen = false, onOpenChange, onMetadata, children, ...rendererProps }) {
	const [internalOpen, setInternalOpen] = useState(defaultOpen);
	const isOpen = controlledOpen ?? internalOpen;
	const isStreaming = rendererProps.isStreaming === true;
	const contentId = useId();
	const metadataName = useMemo(() => parseResponseBundle(rendererProps.response, isStreaming), [rendererProps.response, isStreaming]).metadata.name;
	const metadata = useMemo(() => metadataName === void 0 ? {} : { name: metadataName }, [metadataName]);
	const metadataCallback = useRef(onMetadata);
	metadataCallback.current = onMetadata;
	useEffect(() => {
		metadataCallback.current?.(metadata);
	}, [metadata]);
	const setOpen = useCallback((next) => {
		if (next === isOpen) return;
		if (controlledOpen === void 0) setInternalOpen(next);
		onOpenChange?.(next);
	}, [
		controlledOpen,
		isOpen,
		onOpenChange
	]);
	const open = useCallback(() => setOpen(true), [setOpen]);
	const close = useCallback(() => setOpen(false), [setOpen]);
	const state = useMemo(() => ({
		metadata,
		isOpen,
		isStreaming,
		contentId,
		open,
		close
	}), [
		metadata,
		isOpen,
		isStreaming,
		contentId,
		open,
		close
	]);
	return /* @__PURE__ */ jsx(PreviewContext.Provider, {
		value: {
			state,
			rendererProps
		},
		children
	});
}
function PreviewTrigger({ children, ...props }) {
	const { metadata, isOpen, isStreaming, contentId, open, close } = useRendererPreview();
	return /* @__PURE__ */ jsx(Button, {
		...props,
		"aria-expanded": isOpen,
		controls: isOpen ? contentId : void 0,
		onActivate: isOpen ? close : open,
		children: children === void 0 ? `${metadata.name || "Untitled artifact"}${isStreaming ? " (generating…)" : ""}` : children
	});
}
function PreviewClose({ children, ...props }) {
	const { metadata, close } = useRendererPreview();
	return /* @__PURE__ */ jsx(Button, {
		...props,
		onActivate: close,
		children: children === void 0 ? `Close ${metadata.name || "Untitled artifact"}` : children
	});
}
/** Mount one content slot per preview. Query hooks and Renderer slots belong inside it. */
function PreviewContent({ children, ...props }) {
	const { state, rendererProps } = usePreviewContext();
	if (!state.isOpen) return null;
	return /* @__PURE__ */ jsx(Section, {
		"aria-label": state.metadata.name || "Untitled artifact",
		...props,
		id: state.contentId,
		children: children === void 0 ? /* @__PURE__ */ jsxs(Fragment$1, { children: [/* @__PURE__ */ jsx(PreviewClose, {}), /* @__PURE__ */ jsx(Renderer, { ...rendererProps })] }) : /* @__PURE__ */ jsx(Renderer, {
			...rendererProps,
			children
		})
	});
}
function DefaultWithPreviewRenderer({ children, ...props }) {
	return /* @__PURE__ */ jsx(PreviewRoot, {
		...props,
		children: children === void 0 ? /* @__PURE__ */ jsxs(Fragment$1, { children: [/* @__PURE__ */ jsx(PreviewTrigger, {}), /* @__PURE__ */ jsx(PreviewContent, {})] }) : children
	});
}
/** Adds a preview and expandable content. Use Renderer for a directly visible interface. */
const WithPreviewRenderer = Object.assign(DefaultWithPreviewRenderer, {
	Root: PreviewRoot,
	Trigger: PreviewTrigger,
	Content: PreviewContent,
	Close: PreviewClose
});
//#endregion
export { ACTION_STEPS, BuiltinActionType, FormNameContext, FormValidationContext, Renderer, ToolNotFoundError, WithPreviewRenderer, action, buildMessage, builtInValidators, createLibrary, createParser, createStreamingParser, defineAction, defineComponent, defineFunction, extractToolResult, generatePrompt, generateSystemPrompt, isReactiveAssign, mergeStatements, parseMessage, parseRules, parseStructuredRules, reactive, readSourceTarget, steps, tagSchemaId, useCreateFormValidation, useDataSources, useFormName, useFormValidation, useGetFieldValue, useIsQueryLoading, useIsStreaming, useRenderNode, useRendererPreview, useRendererQuery, useSetDefaultValue, useSetFieldValue, useStateField, useTriggerAction, validate };

