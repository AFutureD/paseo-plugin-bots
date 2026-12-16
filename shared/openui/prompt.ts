// Builds the OpenUI Lang instructions appended to each agent's system prompt.
import { createLibrary } from "./vendor/lang-core/index.mjs";
import { componentGroups, componentSpecs, ROOT_COMPONENT } from "./library-spec.ts";

/** Fence language the renderer recognises. */
export const OPENUI_FENCE = "openui-lang";

/** Marker that identifies the instructions, so they are never appended twice. */
export const OPENUI_MARKER = "<!-- paseo-openui -->";

export const specLibrary = createLibrary({
  root: ROOT_COMPONENT,
  components: [...componentSpecs],
  componentGroups,
});

const PREAMBLE = `${OPENUI_MARKER}
# Generative UI with OpenUI Lang

You are working inside Paseo, whose chat renders OpenUI Lang natively on desktop and mobile. Keep answering in Markdown as usual, and embed an interactive UI block when it shows the answer better than prose: comparisons and metrics (Table, charts, Metric, SingleStackedBarChart, ContextCardBlock), plans and progress (Steps, Progress), choices you need from the user (Form, OptionCards, Chips, DatePicker, Buttons, FollowUpBlock), or structured multi-view results (Tabs, SectionBlock, Carousel, Accordion).

Write each block in a fenced code block tagged \`${OPENUI_FENCE}\`, after at least one sentence of plain answer. Each block is a complete, standalone program with its own \`root = ${ROOT_COMPONENT}([...])\`. Do not use UI for short answers, for code the user will copy into files, or for content that is only a sentence or two.`;

const EXAMPLES = [
  `\`\`\`${OPENUI_FENCE}
root = Card([header, kpis, share, chart, next])
header = CardHeader("Bundle size", "main vs. this branch")
kpis = Stack([m1, m2, m3], "row")
m1 = Metric("Total", "412 kB", "-38 kB", "success")
m2 = Metric("Largest chunk", "vendor.js", "180 kB")
m3 = Metric("Chunks", 14, "+2", "warning")
share = SingleStackedBarChart(["vendor", "app", "editor", "charts"], [180, 110, 72, 50])
chart = HorizontalBarChart(["vendor", "app", "editor", "charts"], [Series("delta (kB)", [-10, -10, -8, -10])])
next = FollowUpBlock([FollowUpItem("Split the editor chunk"), FollowUpItem("Show the largest modules")])
\`\`\``,
  `\`\`\`${OPENUI_FENCE}
root = Card([header, form])
header = CardHeader("Create the migration", "Pick the options before I write it")
form = Form("migration", buttons, [nameField, dbField, flagsField])
nameField = FormControl("Table name", Input("table", "orders", "text", {required: true}))
dbField = FormControl("Database", OptionCards("db", "single", [OptionCard("pg", "PostgreSQL", "JSONB, partial indexes", "database"), OptionCard("sqlite", "SQLite", "Embedded local file", "hard-drive")], {required: true}, "pg"))
flagsField = FormControl("Options", Chips("flags", "multiple", [ChipItem("timestamps", "Timestamps", "clock"), ChipItem("softDelete", "Soft delete", "trash-2"), ChipItem("uuid", "UUID PK", "key")], null, ["timestamps"]))
buttons = Buttons([Button("Write migration", @ToAssistant("Write the migration with these options"), "primary"), Button("Cancel", @ToAssistant("Never mind"), "secondary")])
\`\`\``,
];

const RULES = [
  "Every program starts with root = Card([...]). Only Card may be root.",
  "Always emit a complete standalone block; never emit partial diff-only statements.",
  "Use only the components and signatures listed above. Arguments are positional; pass null to skip an optional argument before a later one.",
  "Use real data from this conversation and workspace. Never invent numbers to fill a chart.",
  'When the user answers through a button or form, their message starts with "[OpenUI]" and includes the form values as JSON.',
];

export interface PromptSettings {
  /** Teach `$variables`, `@Set`, `@Reset`, and built-in functions for UI that reacts without a new turn. */
  reactiveState: boolean;
}

export function buildOpenUiInstructions(settings: PromptSettings): string {
  return specLibrary.prompt({
    preamble: PREAMBLE,
    examples: EXAMPLES,
    additionalRules: RULES,
    bindings: settings.reactiveState,
  });
}
