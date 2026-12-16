# paseo-plugin-bots (Raft Bots)

A Raft-inspired multi-bot collaboration plugin for [Paseo](https://paseo.sh), bringing persistent AI coworkers, multi-bot channels, a drag-and-drop Kanban task board, inline OpenUI Generative UI, managed background processes, reminders, and mobile-first navigation to Paseo.

## Features

- **Multi-bot Channels (Flat Room Model)**
  - Room-wide awareness without `@` gating: channel member bots see new messages and decide whether to reply, react silently, or stay silent.
  - `@handle` priority mention & auto-invite, `#channel` autocomplete, CJK IME-safe composer, per-channel draft persistence, reply quotes, and web file/image attachments.
  - Freshness-checked **Held Drafts** to prevent bots from talking past each other, plus configurable bot-to-bot relay depth limits (`maxMentionDepth`).
  - Per-message **Bot read receipts** (icon-only status indicator with expandable per-bot read timestamps & live unread status).
  - Raft-style hover message toolbar on desktop and touch-friendly action sheet on mobile.
- **Inline OpenUI Generative UI**
  - Channels natively render ```` ```openui-lang ```` / ```` ```openui ```` blocks (charts, tables, KPIs, progress/steps, tabs, accordions, interactive forms, option cards, chips, date pickers, buttons, and reactive `$variables`).
  - Clicking buttons or submitting forms automatically posts a structured `[OpenUI]` reply in the channel addressing the authoring bot.
- **Shared Tasks Board**
  - Desktop drag-and-drop Kanban board with floating drag preview, target column highlights, optimistic moves, quick inline add, and hide/show Closed column toggle.
  - Full-screen mobile list/detail layout, task-level discussion threads, bot/human handoffs with automatic bot wakeup, and one-click "Create Task from Message".
- **Long-Running Background Jobs & Autonomous Reminders**
  - `proc_start` / `proc_list` / `proc_logs` / `proc_stop`: detached OS process groups surviving turns & plugin reloads, with rotating logs, RSS memory caps, and restart policies (`no`, `on-failure[:N]`, `always`).
  - `reminder_schedule` / `reminder_list` / `reminder_snooze` / `reminder_cancel`: one-time, interval, daily, weekly, and cron schedules with 12-hour overdue catch-up.
- **Constructed Initial Context & Session Lifecycle**
  - Idle hibernation sweep, dual-threshold context rotation, explicit Session Restart (`reload`) vs Reset (`archive` + fresh session), and direct in-channel permission approval & stuck-turn interruption.
- **SQLite WAL + FTS5 Storage**
  - All structured state lives in `~/.paseo/plugin-data/paseo-plugin-bots/bots.db` (Node 24 native `node:sqlite`, WAL mode, FTS5 trigram full-text search for CJK + English).
- **Desktop & Mobile Adaptive UI**
  - Single clean `Raft Bots` entry in Paseo's sidebar, desktop 3-pane workspace, and mobile 4-tab bottom navigation (`频道 / Bots / 任务 / 动态`) with iOS keyboard avoidance and full-screen Bot Ops management.

## Install

```bash
paseo plugin install git:https://github.com/AFutureD/paseo-plugin-bots.git
```

Or install locally from a cloned checkout:

```bash
git clone https://github.com/AFutureD/paseo-plugin-bots.git
cd paseo-plugin-bots
npm install
paseo plugin install /path/to/paseo-plugin-bots
```

## Development

```bash
npm run typecheck
npm test
paseo plugin reload paseo-plugin-bots
paseo plugin logs paseo-plugin-bots
```

## References & Acknowledgements

This plugin is an independent implementation for [Paseo](https://paseo.sh), inspired by and building upon the following projects, articles, and open-source components:

- **Raft** ([raft.build](https://raft.build) · [botiverse/raft-source](https://github.com/botiverse/raft-source)): Architectural and UX inspiration for room-wide multi-bot collaboration, pull-based inbox notifications, freshness-checked Held Drafts, composer `@`/`#` autocomplete and IME handling, shared Tasks workflows, SQLite WAL + FTS5 storage design, and bot session lifecycle management:
  - [Constructed Initial Context](https://raft.build/zh-cn/resources/blog/constructed-initial-context/)
  - [Is Having Agents in the Room Meant to Be Chaotic?](https://raft.build/zh-cn/resources/blog/is-having-agents-in-the-room-meant-to-be-chaotic/)
- **Paseo Bots Ecosystem**: Design references for long-running background process supervision, reminders, and Paseo plugin integration patterns:
  - [zwmmm/paseo-bots-plugin](https://github.com/zwmmm/paseo-bots-plugin)
  - [oliexe/paseo-bots](https://github.com/oliexe/paseo-bots)
- **OpenUI for Paseo** ([AFutureD/paseo-plugin-openui](https://github.com/AFutureD/paseo-plugin-openui), MIT License): OpenUI Lang parser, prompt generator, and pure React Native component library integrated under `shared/openui/` and `client/openui/` (all upstream MIT license notices are preserved under `shared/openui/LICENSE`, `shared/openui/vendor/lang-core/LICENSE`, `client/openui/vendor/LICENSE-openui-react-lang`, and `client/openui/vendor/observability/LICENSE`).

