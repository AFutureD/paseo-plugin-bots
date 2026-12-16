// Attaches React Native renderers to the shared component contracts.
// lang-core's createLibrary is used directly: react-lang's wrapper only adds
// devtools publishing, which reads `process.env` and is absent on Hermes.
import { createLibrary } from "../../shared/openui/vendor/lang-core/index.mjs";
import type { FunctionComponent } from "react";
import { componentGroups, componentSpecs, ROOT_COMPONENT, type ComponentName } from "../../shared/openui/library-spec";
import {
  CalloutView,
  CardHeaderView,
  CardView,
  CodeBlockView,
  ContextCardBlockView,
  EntityListView,
  ImageView,
  InlineHeaderView,
  ListBlockView,
  MarkdownView,
  MetricView,
  ProgressView,
  SeparatorView,
  StepsView,
  TagBlockView,
  TagView,
  TextContentView,
} from "./components/content";
import {
  AreaChartView,
  BarChartView,
  HorizontalBarChartView,
  LineChartView,
  PieChartView,
  ScatterChartView,
  SingleStackedBarChartView,
  TableView,
} from "./components/data";
import type { RenderProps } from "./components/helpers";
import {
  ButtonView,
  ButtonsView,
  CheckBoxGroupView,
  ChipsView,
  DatePickerView,
  FollowUpBlockView,
  FormControlView,
  FormView,
  IconButtonView,
  InputView,
  OptionCardsView,
  RadioGroupView,
  SelectView,
  SliderView,
  SwitchGroupView,
  TextAreaView,
} from "./components/inputs";
import { AccordionView, CarouselView, SectionBlockView, StackView, TabsView } from "./components/layout";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Renderer = FunctionComponent<RenderProps<any>>;

/** Data-only children (Series, Col, SelectItem, ...) are read by their parent. */
const DataOnly: Renderer = () => null;

const renderers: Record<ComponentName, Renderer> = {
  Card: CardView,
  CardHeader: CardHeaderView,
  InlineHeader: InlineHeaderView,
  TextContent: TextContentView,
  MarkDownRenderer: MarkdownView,
  Callout: CalloutView,
  CodeBlock: CodeBlockView,
  Image: ImageView,
  Separator: SeparatorView,
  Tag: TagView,
  TagBlock: TagBlockView,
  ContextCardBlock: ContextCardBlockView,
  ContextCardItem: DataOnly,
  Metric: MetricView,
  Progress: ProgressView,
  Steps: StepsView,
  StepsItem: DataOnly,
  ListBlock: ListBlockView,
  ListItem: DataOnly,
  EntityList: EntityListView,
  Table: TableView,
  Col: DataOnly,
  BarChart: BarChartView,
  HorizontalBarChart: HorizontalBarChartView,
  LineChart: LineChartView,
  AreaChart: AreaChartView,
  PieChart: PieChartView,
  SingleStackedBarChart: SingleStackedBarChartView,
  ScatterChart: ScatterChartView,
  ScatterSeries: DataOnly,
  Point: DataOnly,
  Series: DataOnly,
  Form: FormView,
  FormControl: FormControlView,
  Input: InputView,
  TextArea: TextAreaView,
  Select: SelectView,
  SelectItem: DataOnly,
  DatePicker: DatePickerView,
  Slider: SliderView,
  CheckBoxGroup: CheckBoxGroupView,
  CheckBoxItem: DataOnly,
  RadioGroup: RadioGroupView,
  RadioItem: DataOnly,
  SwitchGroup: SwitchGroupView,
  SwitchItem: DataOnly,
  Chips: ChipsView,
  ChipItem: DataOnly,
  OptionCards: OptionCardsView,
  OptionCard: DataOnly,
  Button: ButtonView,
  IconButton: IconButtonView,
  Buttons: ButtonsView,
  FollowUpBlock: FollowUpBlockView,
  FollowUpItem: DataOnly,
  Stack: StackView,
  Tabs: TabsView,
  TabItem: DataOnly,
  Accordion: AccordionView,
  AccordionItem: DataOnly,
  SectionBlock: SectionBlockView,
  SectionItem: DataOnly,
  Carousel: CarouselView,
};

export const library = createLibrary({
  root: ROOT_COMPONENT,
  componentGroups,
  components: componentSpecs.map((spec) => ({ ...spec, component: renderers[spec.name] })),
});
