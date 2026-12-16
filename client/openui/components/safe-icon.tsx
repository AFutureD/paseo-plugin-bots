// Safely maps model-supplied Lucide icon names (kebab-case or PascalCase) to
// Paseo's Icon component, with alias normalization and an error boundary fallback
// so an unknown icon name can never crash a rendered card.
import { Icon } from "@getpaseo/plugin/client/ui";
import { Component, type ReactNode } from "react";

const ICON_ALIASES: Record<string, string> = {
  home: "House",
  "check-circle": "CircleCheck",
  "check-circle-2": "CircleCheck",
  "x-circle": "CircleX",
  "alert-triangle": "TriangleAlert",
  "alert-circle": "CircleAlert",
  "bar-chart": "ChartBar",
  "bar-chart-2": "ChartBar",
  "bar-chart-3": "ChartBar",
  "pie-chart": "ChartPie",
  "line-chart": "ChartLine",
  "trash-2": "Trash2",
  "edit-2": "Pencil",
  "edit-3": "Pencil",
  edit: "Pencil",
  "help-circle": "CircleHelp",
  "plus-circle": "CirclePlus",
  "minus-circle": "CircleMinus",
};

const KNOWN_ICONS = new Set([
  "Activity",
  "Archive",
  "ArrowDown",
  "ArrowDownRight",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowUpRight",
  "Award",
  "Bell",
  "Book",
  "BookOpen",
  "Bookmark",
  "Box",
  "Briefcase",
  "Bug",
  "Building",
  "Building2",
  "Calendar",
  "ChartBar",
  "ChartLine",
  "ChartPie",
  "Check",
  "ChevronDown",
  "ChevronLeft",
  "ChevronRight",
  "ChevronUp",
  "Circle",
  "CircleAlert",
  "CircleCheck",
  "CircleDollarSign",
  "CircleDot",
  "CircleHelp",
  "CircleMinus",
  "CirclePlus",
  "CircleX",
  "Clipboard",
  "Clock",
  "Cloud",
  "Code",
  "Code2",
  "Compass",
  "Copy",
  "Cpu",
  "CreditCard",
  "Database",
  "Download",
  "ExternalLink",
  "Eye",
  "File",
  "FileCode",
  "FileText",
  "Filter",
  "Flag",
  "Flame",
  "Folder",
  "Gauge",
  "GitBranch",
  "GitCommit",
  "GitMerge",
  "GitPullRequest",
  "Globe",
  "Hammer",
  "HardDrive",
  "Hash",
  "Heart",
  "House",
  "Image",
  "Inbox",
  "Info",
  "Key",
  "Landmark",
  "Layers",
  "LayoutGrid",
  "LayoutTemplate",
  "Lightbulb",
  "Link",
  "List",
  "ListChecks",
  "Lock",
  "Mail",
  "Map",
  "MapPin",
  "Megaphone",
  "MessageSquare",
  "Minus",
  "Monitor",
  "Moon",
  "Mountain",
  "Music",
  "Package",
  "Palette",
  "Pencil",
  "Play",
  "Plus",
  "RefreshCw",
  "Rocket",
  "Save",
  "Search",
  "Send",
  "Server",
  "Settings",
  "Share2",
  "Shield",
  "ShieldAlert",
  "ShieldCheck",
  "Sliders",
  "Smartphone",
  "Sparkles",
  "Star",
  "Sun",
  "Table",
  "Tag",
  "Target",
  "Terminal",
  "TestTube",
  "ThumbsDown",
  "ThumbsUp",
  "Trash",
  "Trash2",
  "TrendingDown",
  "TrendingUp",
  "TriangleAlert",
  "Unlock",
  "Upload",
  "User",
  "Users",
  "Wrench",
  "X",
  "Zap",
]);

function toPascalCase(raw: string): string {
  return raw
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

export function resolveIconName(raw: string | undefined, fallback = "CircleDot"): string {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  const alias = ICON_ALIASES[trimmed.toLowerCase()];
  if (alias && KNOWN_ICONS.has(alias)) return alias;
  if (KNOWN_ICONS.has(trimmed)) return trimmed;
  const pascal = toPascalCase(trimmed);
  if (KNOWN_ICONS.has(pascal)) return pascal;
  return fallback;
}

class IconBoundary extends Component<{ size: number; color: string; fallback: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <Icon name={this.props.fallback} size={this.props.size} color={this.props.color} />;
    return this.props.children;
  }
}

export function SafeIcon({
  name,
  size = 16,
  color,
  fallback = "CircleDot",
}: {
  name?: string;
  size?: number;
  color: string;
  fallback?: string;
}) {
  const resolved = resolveIconName(name, fallback);
  return (
    <IconBoundary size={size} color={color} fallback={fallback}>
      <Icon name={resolved} size={size} color={color} />
    </IconBoundary>
  );
}
