// Component contracts for the OpenUI Lang library, shared by the daemon (prompt
// generation) and the app (rendering). Names and argument order follow OpenUI's
// chat library conventions so models that know OpenUI Lang write valid programs.
//
// `component` is null here; client/library.tsx attaches the React Native renderers.
import { action, defineComponent, markReactive, tagSchemaId } from "./vendor/lang-core/index.mjs";
import type { ComponentGroup } from "./vendor/lang-core/index.mjs";
import { z } from "zod";

/** Marks a prop as able to bind a `$variable`. */
function bindable<T extends object>(schema: T): T {
  markReactive(schema);
  return schema;
}

function spec<T extends z.ZodObject>(name: string, description: string, props: T) {
  return defineComponent({ name, description, props, component: null });
}

const validationRules = z.object({
  required: z.boolean().optional(),
  email: z.boolean().optional(),
  url: z.boolean().optional(),
  numeric: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
  pattern: z.string().optional(),
});
// Printed once as a named type instead of in every field signature.
tagSchemaId(validationRules, "ValidationRules");
const rules = validationRules.optional();

const tone = z.enum(["neutral", "info", "success", "warning", "danger"]);

const entityRow = z.object({
  left: z.string(),
  right: z.string(),
  rightVariant: z.enum(["text", "number"]).optional(),
});

const sourceItem = z.object({
  title: z.string(),
  sourceName: z.string().optional(),
  url: z.string().optional(),
});

// ── Content ──────────────────────────────────────────────────────────────

export const CardHeader = spec(
  "CardHeader",
  "Title and optional subtitle at the top of a card",
  z.object({ title: z.string().optional(), subtitle: z.string().optional() }),
);

export const InlineHeader = spec(
  "InlineHeader",
  "Compact subsection heading with an optional one-line description inside a card",
  z.object({ heading: z.string(), description: z.string().optional() }),
);

export const TextContent = spec(
  "TextContent",
  "Plain text paragraph",
  z.object({
    text: z.string(),
    size: z.enum(["small", "default", "large", "small-heavy", "large-heavy"]).optional(),
  }),
);

export const MarkDownRenderer = spec(
  "MarkDownRenderer",
  "Markdown text (lists, links, inline code, emphasis)",
  z.object({
    textMarkdown: z.string(),
    variant: z.enum(["clear", "card", "sunk"]).optional(),
  }),
);

export const Callout = spec(
  "Callout",
  "Highlighted notice box",
  z.object({
    variant: z.enum(["info", "warning", "error", "success", "neutral"]),
    title: z.string(),
    description: z.string(),
    visible: bindable(z.boolean().optional()),
  }),
);

export const CodeBlock = spec(
  "CodeBlock",
  "Monospaced code with a copy button",
  z.object({ language: z.string(), codeString: z.string() }),
);

export const Image = spec(
  "Image",
  "Image from an https URL",
  z.object({ alt: z.string(), src: z.string().optional() }),
);

export const Separator = spec("Separator", "Horizontal divider", z.object({}));

export const Tag = spec(
  "Tag",
  "Small colored label",
  z.object({ text: z.string(), variant: tone.optional() }),
);

export const TagBlock = spec(
  "TagBlock",
  "Row of neutral tags",
  z.object({ tags: z.array(z.string()) }),
);

export const ContextCardItem = spec(
  "ContextCardItem",
  "One summary card inside ContextCardBlock; icon is a Lucide icon name (e.g. 'shield-check')",
  z.object({
    id: z.string(),
    title: z.string(),
    body: z.string().optional(),
    tone: tone.optional(),
    icon: z.string().optional(),
  }),
);

export const ContextCardBlock = spec(
  "ContextCardBlock",
  "Responsive grid of summary cards; optional action makes every card clickable with its title attached",
  z.object({
    items: z.array(ContextCardItem.ref),
    action: action().optional(),
  }),
);

export const Metric = spec(
  "Metric",
  "KPI tile: label, big value, optional change text; tone colors the change (success = good news)",
  z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    change: z.string().optional(),
    tone: tone.optional(),
  }),
);

export const Progress = spec(
  "Progress",
  "Labelled progress bar; value out of max (default 100)",
  z.object({
    label: z.string(),
    value: z.number(),
    max: z.number().optional(),
    variant: tone.optional(),
  }),
);

export const StepsItem = spec(
  "StepsItem",
  "One step: title and details",
  z.object({
    title: z.string(),
    details: z.string(),
    status: z.enum(["done", "current", "todo", "failed"]).optional(),
  }),
);

export const Steps = spec(
  "Steps",
  "Numbered step-by-step sequence",
  z.object({ items: z.array(StepsItem.ref) }),
);

export const ListItem = spec(
  "ListItem",
  "Item in a ListBlock; clickable only when action is given",
  z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    actionLabel: z.string().optional(),
    action: action().optional(),
  }),
);

export const ListBlock = spec(
  "ListBlock",
  "Numbered list of ListItem",
  z.object({ items: z.array(ListItem.ref) }),
);

export const EntityList = spec(
  "EntityList",
  "Compact two-column key/value rows with optional header and footer",
  z.object({
    rows: z.array(entityRow),
    header: entityRow.optional(),
    footer: entityRow.optional(),
  }),
);

// ── Tables & charts ──────────────────────────────────────────────────────

export const Col = spec(
  "Col",
  "Table column: header label and one value per row",
  z.object({
    label: z.string(),
    data: z.any(),
    type: z.enum(["string", "number", "action"]).optional(),
  }),
);

export const Table = spec(
  "Table",
  "Column-oriented data table; pass sortable=true to allow tapping headers to sort",
  z.object({
    columns: z.array(Col.ref),
    sortable: z.boolean().optional(),
  }),
);

export const Series = spec(
  "Series",
  "One named data series; use null for a missing value",
  z.object({ category: z.string(), values: z.array(z.number().nullable()) }),
);

const chart2D = {
  labels: z.array(z.string()),
  series: z.array(Series.ref),
};

export const BarChart = spec(
  "BarChart",
  "Vertical bars; supports positive and negative values across categories",
  z.object({
    ...chart2D,
    variant: z.enum(["grouped", "stacked"]).optional(),
    xLabel: z.string().optional(),
    yLabel: z.string().optional(),
  }),
);

export const HorizontalBarChart = spec(
  "HorizontalBarChart",
  "Horizontal bars; prefer for long labels, ranked lists, or +/- deltas",
  z.object({
    ...chart2D,
    variant: z.enum(["grouped", "stacked"]).optional(),
  }),
);

export const LineChart = spec(
  "LineChart",
  "Lines over ordered categories; trends over time",
  z.object({ ...chart2D, xLabel: z.string().optional(), yLabel: z.string().optional() }),
);

export const AreaChart = spec(
  "AreaChart",
  "Filled lines; volume or cumulative trends over time",
  z.object({ ...chart2D, xLabel: z.string().optional(), yLabel: z.string().optional() }),
);

export const PieChart = spec(
  "PieChart",
  "Parts of a whole: PieChart(labels, values, variant?)",
  z.object({
    labels: z.array(z.string()),
    values: z.array(z.number()),
    variant: z.enum(["pie", "donut"]).optional(),
  }),
);

export const SingleStackedBarChart = spec(
  "SingleStackedBarChart",
  "Compact single horizontal stacked bar showing proportional shares with legend",
  z.object({
    labels: z.array(z.string()),
    values: z.array(z.number()),
  }),
);

export const Point = spec(
  "Point",
  "One X/Y coordinate point with optional bubble size z and label",
  z.object({
    x: z.number(),
    y: z.number(),
    z: z.number().optional(),
    label: z.string().optional(),
  }),
);

export const ScatterSeries = spec(
  "ScatterSeries",
  "Named dataset of Point items for ScatterChart",
  z.object({
    name: z.string(),
    points: z.array(Point.ref),
  }),
);

export const ScatterChart = spec(
  "ScatterChart",
  "X/Y scatter or bubble plot for correlations, latency distributions, and clusters",
  z.object({
    datasets: z.array(ScatterSeries.ref),
    xLabel: z.string().optional(),
    yLabel: z.string().optional(),
  }),
);

// ── Forms ────────────────────────────────────────────────────────────────

export const Input = spec(
  "Input",
  "Single-line text field",
  z.object({
    name: z.string(),
    placeholder: z.string().optional(),
    type: z.enum(["text", "email", "password", "number", "url"]).optional(),
    rules,
    value: bindable(z.string().optional()),
  }),
);

export const TextArea = spec(
  "TextArea",
  "Multi-line text field",
  z.object({
    name: z.string(),
    placeholder: z.string().optional(),
    rows: z.number().optional(),
    rules,
    value: bindable(z.string().optional()),
  }),
);

export const SelectItem = spec(
  "SelectItem",
  "Option in a Select",
  z.object({ value: z.string(), label: z.string() }),
);

export const Select = spec(
  "Select",
  "Dropdown choosing one SelectItem",
  z.object({
    name: z.string(),
    items: z.array(SelectItem.ref),
    placeholder: z.string().optional(),
    rules,
    value: bindable(z.string().optional()),
  }),
);

export const DatePicker = spec(
  "DatePicker",
  "Calendar date picker; mode 'single' stores YYYY-MM-DD, 'range' stores {start, end}",
  z.object({
    name: z.string(),
    mode: z.enum(["single", "range"]).optional(),
    rules,
    value: bindable(z.any().optional()),
  }),
);

export const Slider = spec(
  "Slider",
  "Numeric slider; value is a one-element array",
  z.object({
    name: z.string(),
    variant: z.enum(["continuous", "discrete"]),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    defaultValue: z.array(z.number()).optional(),
    label: z.string().optional(),
    rules,
    value: bindable(z.array(z.number()).optional()),
  }),
);

export const CheckBoxItem = spec(
  "CheckBoxItem",
  "Checkbox in a CheckBoxGroup",
  z.object({
    label: z.string(),
    description: z.string(),
    name: z.string(),
    defaultChecked: z.boolean().optional(),
  }),
);

export const CheckBoxGroup = spec(
  "CheckBoxGroup",
  "Several independent checkboxes",
  z.object({
    name: z.string(),
    items: z.array(CheckBoxItem.ref),
    rules,
    value: bindable(z.record(z.string(), z.boolean()).optional()),
  }),
);

export const RadioItem = spec(
  "RadioItem",
  "Option in a RadioGroup",
  z.object({ label: z.string(), description: z.string(), value: z.string() }),
);

export const RadioGroup = spec(
  "RadioGroup",
  "Pick exactly one RadioItem",
  z.object({
    name: z.string(),
    items: z.array(RadioItem.ref),
    defaultValue: z.string().optional(),
    rules,
    value: bindable(z.string().optional()),
  }),
);

export const SwitchItem = spec(
  "SwitchItem",
  "On/off switch in a SwitchGroup",
  z.object({
    label: z.string().optional(),
    description: z.string().optional(),
    name: z.string(),
    defaultChecked: z.boolean().optional(),
  }),
);

export const SwitchGroup = spec(
  "SwitchGroup",
  "Group of on/off switches",
  z.object({
    name: z.string(),
    items: z.array(SwitchItem.ref),
    value: bindable(z.record(z.string(), z.boolean()).optional()),
  }),
);

export const ChipItem = spec(
  "ChipItem",
  "Selectable pill inside Chips; optional icon is a Lucide icon name",
  z.object({
    value: z.string(),
    label: z.string(),
    icon: z.string().optional(),
    disabled: z.boolean().optional(),
  }),
);

export const Chips = spec(
  "Chips",
  "Compact selectable pills for single or multiple short choices",
  z.object({
    name: z.string(),
    type: z.enum(["single", "multiple"]).optional(),
    items: z.array(ChipItem.ref),
    rules,
    defaultValue: z.union([z.string(), z.array(z.string())]).optional(),
    value: bindable(z.union([z.string(), z.array(z.string())]).optional()),
  }),
);

export const OptionCard = spec(
  "OptionCard",
  "Selectable card inside OptionCards with title, subtitle, and optional Lucide icon name",
  z.object({
    value: z.string(),
    title: z.string(),
    subtitle: z.string().optional(),
    icon: z.string().optional(),
    disabled: z.boolean().optional(),
  }),
);

export const OptionCards = spec(
  "OptionCards",
  "Responsive grid of rich selectable cards for choosing one or many options",
  z.object({
    name: z.string(),
    type: z.enum(["single", "multiple"]).optional(),
    items: z.array(OptionCard.ref),
    rules,
    defaultValue: z.union([z.string(), z.array(z.string())]).optional(),
    value: bindable(z.union([z.string(), z.array(z.string())]).optional()),
  }),
);

export const FormControl = spec(
  "FormControl",
  "Labelled form field",
  z.object({
    label: z.string(),
    input: z.union([
      Input.ref,
      TextArea.ref,
      Select.ref,
      DatePicker.ref,
      Slider.ref,
      CheckBoxGroup.ref,
      RadioGroup.ref,
      SwitchGroup.ref,
      Chips.ref,
      OptionCards.ref,
    ]),
    hint: z.string().optional(),
  }),
);

// ── Buttons & follow-ups ─────────────────────────────────────────────────

export const Button = spec(
  "Button",
  "Clickable button",
  z.object({
    label: z.string(),
    action: action().optional(),
    variant: z.enum(["primary", "secondary", "tertiary"]).optional(),
    type: z.enum(["normal", "destructive"]).optional(),
  }),
);

export const IconButton = spec(
  "IconButton",
  "Compact icon-only button; name is the accessible label, icon is a Lucide icon name",
  z.object({
    name: z.string(),
    icon: z.string(),
    action: action().optional(),
    variant: z.enum(["primary", "secondary", "tertiary"]).optional(),
    shape: z.enum(["square", "circle"]).optional(),
  }),
);

export const Buttons = spec(
  "Buttons",
  "Group of buttons",
  z.object({
    buttons: z.array(z.union([Button.ref, IconButton.ref])),
    direction: z.enum(["row", "column"]).optional(),
  }),
);

export const Form = spec(
  "Form",
  "Form with fields and explicit buttons",
  z.object({
    name: z.string(),
    buttons: Buttons.ref,
    fields: z.array(FormControl.ref).default([]),
  }),
);

export const FollowUpItem = spec(
  "FollowUpItem",
  "Suggestion; clicking sends its text as the user's next message",
  z.object({ text: z.string() }),
);

export const FollowUpBlock = spec(
  "FollowUpBlock",
  "Clickable follow-up suggestions at the end of a response",
  z.object({ items: z.array(FollowUpItem.ref) }),
);

// ── Layout ───────────────────────────────────────────────────────────────

const leafContent = [
  CardHeader.ref,
  InlineHeader.ref,
  TextContent.ref,
  MarkDownRenderer.ref,
  Callout.ref,
  CodeBlock.ref,
  Image.ref,
  Separator.ref,
  Tag.ref,
  TagBlock.ref,
  ContextCardBlock.ref,
  Metric.ref,
  Progress.ref,
  Steps.ref,
  ListBlock.ref,
  EntityList.ref,
  Table.ref,
  BarChart.ref,
  HorizontalBarChart.ref,
  LineChart.ref,
  AreaChart.ref,
  PieChart.ref,
  SingleStackedBarChart.ref,
  ScatterChart.ref,
  Form.ref,
  Buttons.ref,
  Button.ref,
  IconButton.ref,
  FollowUpBlock.ref,
] as const;

export const Stack = spec(
  "Stack",
  "Lays children out in a row or column; rows wrap on narrow screens",
  z.object({
    children: z.array(z.union(leafContent)),
    direction: z.enum(["row", "column"]).optional(),
    gap: z.enum(["none", "small", "medium", "large"]).optional(),
  }),
);

const sectionContent = z.union([...leafContent, Stack.ref]);

export const TabItem = spec(
  "TabItem",
  "value is a unique id, trigger is the tab label",
  z.object({ value: z.string(), trigger: z.string(), content: z.array(sectionContent) }),
);

export const Tabs = spec(
  "Tabs",
  "Alternative views, one visible at a time",
  z.object({ items: z.array(TabItem.ref) }),
);

export const AccordionItem = spec(
  "AccordionItem",
  "value is a unique id, trigger is the section title",
  z.object({ value: z.string(), trigger: z.string(), content: z.array(sectionContent) }),
);

export const Accordion = spec(
  "Accordion",
  "Collapsible FAQ or supplementary sections",
  z.object({ items: z.array(AccordionItem.ref) }),
);

export const SectionItem = spec(
  "SectionItem",
  "One section inside SectionBlock with a unique value, trigger heading, and content array",
  z.object({ value: z.string(), trigger: z.string(), content: z.array(z.union([sectionContent, Tabs.ref, Accordion.ref])) }),
);

export const SectionBlock = spec(
  "SectionBlock",
  "Divides a longer response into structured sections; pass isFoldable=false for flat open headings",
  z.object({
    sections: z.array(SectionItem.ref),
    isFoldable: z.boolean().optional(),
  }),
);

export const Carousel = spec(
  "Carousel",
  "Horizontally scrollable cards; each slide is an array of components with the same structure",
  z.object({
    children: z.array(z.array(sectionContent)),
    variant: z.enum(["card", "sunk"]).optional(),
  }),
);

export const Card = spec(
  "Card",
  "Root container of every program; children stack top to bottom; optional sources renders a Sources strip",
  z.object({
    children: z.array(z.union([...leafContent, Stack.ref, Tabs.ref, Accordion.ref, SectionBlock.ref, Carousel.ref])),
    sources: z.array(sourceItem).optional(),
  }),
);

export const componentSpecs = [
  Card,
  CardHeader,
  InlineHeader,
  TextContent,
  MarkDownRenderer,
  Callout,
  CodeBlock,
  Image,
  Separator,
  Tag,
  TagBlock,
  ContextCardBlock,
  ContextCardItem,
  Metric,
  Progress,
  Steps,
  StepsItem,
  ListBlock,
  ListItem,
  EntityList,
  Table,
  Col,
  BarChart,
  HorizontalBarChart,
  LineChart,
  AreaChart,
  PieChart,
  SingleStackedBarChart,
  Series,
  ScatterChart,
  ScatterSeries,
  Point,
  Form,
  FormControl,
  Input,
  TextArea,
  Select,
  SelectItem,
  DatePicker,
  Slider,
  CheckBoxGroup,
  CheckBoxItem,
  RadioGroup,
  RadioItem,
  SwitchGroup,
  SwitchItem,
  Chips,
  ChipItem,
  OptionCards,
  OptionCard,
  Button,
  IconButton,
  Buttons,
  FollowUpBlock,
  FollowUpItem,
  Stack,
  Tabs,
  TabItem,
  Accordion,
  AccordionItem,
  SectionBlock,
  SectionItem,
  Carousel,
] as const;

export type ComponentName = (typeof componentSpecs)[number]["name"];

export const ROOT_COMPONENT = "Card";

export const componentGroups: ComponentGroup[] = [
  {
    name: "Content & cards",
    components: [
      "Card",
      "CardHeader",
      "InlineHeader",
      "TextContent",
      "MarkDownRenderer",
      "Callout",
      "CodeBlock",
      "Image",
      "Separator",
      "Tag",
      "TagBlock",
      "ContextCardBlock",
      "ContextCardItem",
      "EntityList",
    ],
    notes: [
      "- Use InlineHeader for subsection headings inside a Card; pass sources on Card([{title, sourceName, url}]) when citing real links.",
      "- ContextCardBlock lays out 2+ summary cards side by side; pass an optional @ToAssistant action to make cards clickable.",
    ],
  },
  {
    name: "Status",
    components: ["Metric", "Progress", "Steps", "StepsItem", "ListBlock", "ListItem"],
    notes: [
      '- Put several Metric tiles in Stack([...], "row") for a KPI strip.',
      "- StepsItem status marks done / current / todo / failed steps, e.g. a migration plan.",
    ],
  },
  {
    name: "Tables & charts",
    components: [
      "Table",
      "Col",
      "BarChart",
      "HorizontalBarChart",
      "LineChart",
      "AreaChart",
      "PieChart",
      "SingleStackedBarChart",
      "Series",
      "ScatterChart",
      "ScatterSeries",
      "Point",
    ],
    notes: [
      '- Table is column-oriented: Table([Col("Name", names), Col("Size", sizes, "number")], true) — pass true as 2nd arg for sortable headers.',
      '- BarChart and HorizontalBarChart support negative values around a 0 baseline; use SingleStackedBarChart(labels, values) for compact share bars.',
      '- ScatterChart([ScatterSeries("API", [Point(12, 95, 4, "v1")])], "Latency (ms)", "Throughput") for X/Y correlations.',
    ],
  },
  {
    name: "Forms",
    components: [
      "Form",
      "FormControl",
      "Input",
      "TextArea",
      "Select",
      "SelectItem",
      "DatePicker",
      "Slider",
      "CheckBoxGroup",
      "CheckBoxItem",
      "RadioGroup",
      "RadioItem",
      "SwitchGroup",
      "SwitchItem",
      "Chips",
      "ChipItem",
      "OptionCards",
      "OptionCard",
    ],
    notes: [
      "- Form(name, buttons, fields): buttons is a Buttons(...) reference; define EACH FormControl as its own statement.",
      "- Prefer Chips (compact tags) and OptionCards (rich cards with title/subtitle/icon) over plain checkboxes or radios when choosing options.",
      "- NEVER nest Form inside Form.",
      "- ValidationRules is an object with any of: required, email, url, numeric (booleans); min, max, minLength, maxLength (numbers); pattern (regex string).",
      "- A primary Button with @ToAssistant inside a Form validates the fields and sends their values to you.",
    ],
  },
  {
    name: "Buttons & follow-ups",
    components: ["Button", "IconButton", "Buttons", "FollowUpBlock", "FollowUpItem"],
    notes: [
      '- @ToAssistant("text") sends text to you as the user\'s next message; @OpenUrl(url) opens an https/http/mailto link.',
      "- End a response that offers next steps with a FollowUpBlock of 2-4 short FollowUpItem.",
    ],
  },
  {
    name: "Layout",
    components: ["Stack", "Tabs", "TabItem", "Accordion", "AccordionItem", "SectionBlock", "SectionItem", "Carousel"],
    notes: [
      "- Use SectionBlock to divide long reports into collapsible or flat (isFoldable=false) sections; use Tabs for alternative views of the same data.",
      "- Carousel takes an array of slides (each slide is an array of components with the same structure).",
    ],
  },
];
