import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  applyAutocompleteSelection,
  detectAutocompleteTrigger,
  extractWillWakeBots,
  rankChannelCandidates,
  rankMentionCandidates,
} from "../shared/composer.ts";
import { extractMentionHandles, resolveMentionedBotIds } from "../shared/mentions.ts";
import { actionToMessage, isAllowedExternalUrl } from "../shared/openui/action-message.ts";
import { buildOpenUiInstructions, OPENUI_MARKER } from "../shared/openui/prompt.ts";
import { hasOpenUiFence, splitOpenUi } from "../shared/openui/segment.ts";
import {
  decideReminderDue,
  nextFireDate,
  parseDurationMs,
  parseRepeatRule,
  REMINDER_CATCH_UP_MS,
} from "../shared/schedule.ts";
import { applySummaryFrame, initialSyncState } from "../shared/sync.ts";
import { BotStore } from "../server/bot-store.ts";
import { ChannelRouter, formatHeldDraftResponse } from "../server/channel-router.ts";
import { ChannelStore } from "../server/channels.ts";
import {
  ActionLogStore,
  buildConstructedInitialContext,
  extractContextTokens,
  isBotSessionIdle,
  isSensitivePath,
  shouldRotateSession,
} from "../server/constructed-init.ts";
import { closePluginDatabase, getPluginDatabase } from "../server/db.ts";
import { ProcJobManager, restartBackoffMs } from "../server/proc-jobs.ts";
import { botWorkspaceDir } from "../server/storage.ts";
import { TaskStore } from "../server/tasks.ts";

test("extractMentionHandles skips code blocks, inline code, quotes, and broadcast tokens", () => {
  const text = [
    "Hey @ops and @dev帮我看一下日志",
    "Ignore `@ghost` and email foo@bar.com and @all / @here",
    "> @quoted should not wake",
    "```ts",
    "// @inside_fence should not wake",
    "```",
    "Also ping @review-bot!",
  ].join("\n");

  const handles = extractMentionHandles(text).sort();
  assert.deepEqual(handles, ["dev", "ops", "review-bot"]);

  const resolved = resolveMentionedBotIds(text, [
    { id: "b1", handle: "ops" },
    { id: "b2", handle: "dev" },
    { id: "b3", handle: "other" },
  ]).sort();
  assert.deepEqual(resolved, ["b1", "b2"]);
});

test("schedule rules parse durations, repeat rules, and enforce 12h catch-up window", () => {
  assert.equal(parseDurationMs("15m"), 15 * 60_000);
  assert.equal(parseDurationMs("2h"), 2 * 3_600_000);
  assert.equal(parseDurationMs("1d"), 86_400_000);

  const every = parseRepeatRule("every:30m");
  assert.deepEqual(every, { kind: "interval", minutes: 30 });

  const daily = parseRepeatRule("weekly:mon,fri@09:30", "Asia/Shanghai");
  assert.deepEqual(daily, {
    kind: "daily",
    time: "09:30",
    weekdays: [1, 5],
    timeZone: "Asia/Shanghai",
  });

  const now = new Date("2026-12-16T12:00:00Z");
  const next = nextFireDate(every, now, now);
  assert.equal(next?.toISOString(), "2026-12-16T12:30:00.000Z");

  const recentPast = new Date(now.getTime() - 10 * 60_000).toISOString();
  assert.equal(decideReminderDue(recentPast, now).action, "fire");

  const stalePast = new Date(now.getTime() - REMINDER_CATCH_UP_MS - 60_000).toISOString();
  assert.equal(decideReminderDue(stalePast, now).action, "missed");
});

test("serverSeq sync adjudicator rejects out-of-order frames", () => {
  let state = initialSyncState();
  state = applySummaryFrame(state, { serverSeq: 5, bots: [], channels: [], diagnostics: [], tasks: [] });
  assert.equal(state.summarySeq, 5);

  const stale = applySummaryFrame(state, { serverSeq: 3, bots: [], channels: [], diagnostics: [], tasks: [] });
  assert.equal(stale.summarySeq, 5);

  const newer = applySummaryFrame(state, { serverSeq: 6, bots: [], channels: [], diagnostics: [], tasks: [] });
  assert.equal(newer.summarySeq, 6);
});

test("ChannelStore persists #all, custom channels, messages, and mention resolution", async () => {
  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-ch-"));
  try {
    const bots = new BotStore(dir, true);
    await bots.init();
    const ops = await bots.create({ handle: "ops", name: "Ops" });
    const allBots = await bots.list();

    const channels = new ChannelStore(dir);
    await channels.init(allBots.map((b) => b.id));
    const launch = await channels.create({
      name: "launch",
      description: "Launch prep",
      memberBotIds: allBots.map((b) => b.id),
    });

    const { mentionedBotIds } = await channels.appendMessage({
      channelId: launch.id,
      text: "Hey @ops please check the server",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
      memberBots: allBots,
    });
    assert.deepEqual(mentionedBotIds, [ops.id]);

    await channels.appendMessage({
      channelId: launch.id,
      text: "Checking now!",
      authorKind: "bot",
      authorId: ops.id,
      authorName: ops.name,
      authorHandle: ops.handle,
      memberBots: allBots,
    });

    const messages = await channels.listMessages(launch.id);
    assert.equal(messages.length, 2);
  } finally {
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("ProcJobManager spawns detached job, captures logs, and stops cleanly without restarting", async () => {
  assert.equal(restartBackoffMs(1), 1_000);
  assert.equal(restartBackoffMs(2), 2_000);
  assert.equal(restartBackoffMs(3), 4_000);
  assert.equal(restartBackoffMs(10), 60_000);

  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-proc-"));
  const manager = new ProcJobManager(dir, {
    getMemoryMaxBytes: () => 512 * 1024 * 1024,
  });
  try {
    const job = await manager.start({
      botId: "bot-test",
      name: "sleeper",
      command: process.execPath,
      args: ["-e", 'console.log("BOOT_OK"); setInterval(() => {}, 1000);'],
      restart: { kind: "always" },
    });
    assert.equal(job.state, "running");
    assert.ok(job.pid && job.pid > 1);

    // Wait briefly for stdout flush
    await new Promise((r) => setTimeout(r, 250));
    const logs = await manager.readLogs("bot-test", "sleeper", 20);
    assert.match(logs.lines, /BOOT_OK/);

    const stopped = await manager.stop("bot-test", "sleeper", "user_stop", true);
    assert.equal(stopped.state, "exited");
    assert.equal(stopped.exitReason, "user_stop");
  } finally {
    await manager.stopMonitor();
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("ChannelRouter uses pull-based inbox notices and holds stale bot drafts with 4 AX choices", async () => {
  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-ax-"));
  try {
    const bots = new BotStore(dir, true);
    await bots.init();
    const ops = await bots.create({ handle: "ops", name: "Ops" });
    const ally = (await bots.getByHandle("ally"))!;
    const allBots = await bots.list();

    const channels = new ChannelStore(dir);
    await channels.init(allBots.map((b) => b.id));
    const ch = (await channels.getByName("all"))!;

    const inboxEvents: Array<{ botId: string; kind: string; wake?: boolean; wakePrompt: string }> = [];
    const router = new ChannelRouter(
      bots,
      channels,
      {
        async enqueueAndWake(input) {
          inboxEvents.push({
            botId: input.botId,
            kind: input.kind,
            wake: input.wake,
            wakePrompt: input.wakePrompt,
          });
        },
      },
      { async emitChannelChange() {} },
      () => 4,
      () => true,
    );

    // Human posts WITHOUT @mention: ALL channel member bots automatically wake and decide whether to reply or stay silent
    const plainRes = await router.postMessage({
      channelId: ch.id,
      text: "Anyone see what happened to the deploy?",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
    });
    assert.deepEqual(plainRes.wokenBotIds.sort(), [ally.id, ops.id].sort());
    assert.equal(
      inboxEvents.filter((e) => e.kind === "channel_activity" && e.wake === true).length,
      2,
    );

    // Human explicitly mentions @ops: @ops gets a direct mention wake, and @ally still gets room notice (no @-gating)
    inboxEvents.length = 0;
    await router.postMessage({
      channelId: ch.id,
      text: "Hey @ops can you check deploy status?",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
    });

    const opsWake = inboxEvents.find((e) => e.botId === ops.id && e.kind === "mention");
    const allyRoomWake = inboxEvents.find((e) => e.botId === ally.id && e.kind === "channel_activity");
    assert.ok(opsWake && opsWake.wake === true);
    assert.match(opsWake.wakePrompt, /channel_read/);
    assert.ok(allyRoomWake && allyRoomWake.wake === true);
    assert.match(allyRoomWake.wakePrompt, /stay silent/i);

    // @ops reads the channel -> cursor advances to v2
    await channels.markSeen(ch.id, ops.id);

    // While @ops is drafting, @ally already answers in the room (v3)
    await router.postMessage({
      channelId: ch.id,
      text: "Deploy already finished green!",
      authorKind: "bot",
      authorId: ally.id,
      authorName: ally.name,
      authorHandle: ally.handle,
    });

    // @ops tries to post -> held because room moved from v2 to v3!
    const held = await router.postBotMessageWithFreshness({
      channelId: ch.id,
      bot: ops,
      text: "Checking deploy now...",
    });
    assert.equal(held.status, "held");
    assert.equal(held.newMessages.length, 1);
    assert.match(held.newMessages[0]!.text, /Deploy already finished/);
    const axText = formatHeldDraftResponse(held);
    assert.match(axText, /channel_draft_send/);
    assert.match(axText, /channel_draft_discard/);

    // Staying silent (discarding held draft) works cleanly
    const discard = await router.discardHeldDraft({ bot: ops, draftId: held.draft.id });
    assert.equal(discard.discarded, true);

    // Now cursor is up to date (v3), so a revised post commits immediately (v4)
    const sent = await router.postBotMessageWithFreshness({
      channelId: ch.id,
      bot: ops,
      text: "Confirmed green on metrics too.",
    });
    assert.equal(sent.status, "sent");
    assert.equal(sent.channelVersion, 4);
  } finally {
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("Constructed Initial Context enforces rotation rules, 2h file cutoff, secret filter, and no reset phrasing", async () => {
  // Pure rotation decision checks
  assert.equal(
    extractContextTokens({ contextWindowUsedTokens: 72_500, inputTokens: 1000 }),
    72_500,
  );
  assert.equal(
    extractContextTokens({ inputTokens: 20_000, cachedInputTokens: 50_000 }),
    70_000,
  );
  assert.equal(
    isBotSessionIdle({ isWorking: false, backgroundWorkCount: 0, queuedInputsCount: 0, hasPendingDelivery: false }),
    true,
  );
  assert.equal(
    isBotSessionIdle({ isWorking: false, backgroundWorkCount: 1, queuedInputsCount: 0, hasPendingDelivery: false }),
    false,
  );
  assert.equal(
    isBotSessionIdle({ isWorking: false, backgroundWorkCount: 0, queuedInputsCount: 1, hasPendingDelivery: false }),
    false,
  );
  // Dual threshold: large context tokens triggers rotation even with fewer turns
  assert.equal(
    shouldRotateSession({
      hasExistingSession: true,
      isWorking: false,
      idleMs: 65 * 60_000,
      sessionTurns: 4,
      contextTokens: 70_000,
      idleThresholdMs: 60 * 60_000,
      minTurns: 12,
      minTokens: 64_000,
    }),
    true,
  );
  // Dormant bot waking up always uses Constructed Initial Context
  assert.equal(
    shouldRotateSession({
      hasExistingSession: false,
      isDormant: true,
      isWorking: false,
      idleMs: 0,
      sessionTurns: 0,
      idleThresholdMs: 60 * 60_000,
      minTurns: 12,
    }),
    true,
  );
  assert.equal(
    shouldRotateSession({
      hasExistingSession: true,
      isWorking: false,
      idleMs: 65 * 60_000,
      sessionTurns: 15,
      idleThresholdMs: 60 * 60_000,
      minTurns: 12,
    }),
    true,
  );
  // Active turn or provider background work blocks rotation/hibernation
  assert.equal(
    shouldRotateSession({
      hasExistingSession: true,
      isWorking: true,
      idleMs: 90 * 60_000,
      sessionTurns: 20,
      idleThresholdMs: 60 * 60_000,
      minTurns: 12,
    }),
    false,
  );
  assert.equal(
    shouldRotateSession({
      hasExistingSession: true,
      isWorking: false,
      backgroundWorkCount: 1,
      idleMs: 90 * 60_000,
      sessionTurns: 20,
      idleThresholdMs: 60 * 60_000,
      minTurns: 12,
    }),
    false,
  );
  // Sensitive paths must be filtered out
  assert.equal(isSensitivePath(".env"), true);
  assert.equal(isSensitivePath("config/api_key.json"), true);
  assert.equal(isSensitivePath("certs/server.pem"), true);
  assert.equal(isSensitivePath("notes/roadmap.md"), false);

  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-cic-"));
  try {
    const bots = new BotStore(dir, true);
    await bots.init();
    const ally = (await bots.getByHandle("ally"))!;
    await bots.writeMemory(ally.id, "# Notes\n- Keep deployments boring.");

    const ws = botWorkspaceDir(dir, ally.id);
    const freshFile = join(ws, "status.md");
    const oldFile = join(ws, "archive.md");
    const secretFile = join(ws, ".env");

    await writeFile(freshFile, "FRESH_SNIPPET_MARKER: deploy v42 green", "utf8");
    await writeFile(oldFile, "OLD_BODY_SHOULD_NOT_INLINE", "utf8");
    await writeFile(secretFile, "SUPER_SECRET_TOKEN=12345", "utf8");

    const nowMs = Date.now();
    const oldDate = new Date(nowMs - 5 * 60 * 60_000); // 5h ago (> 2h cutoff)
    await utimes(oldFile, oldDate, oldDate);

    const actionLogs = new ActionLogStore(dir);
    await actionLogs.record(ally.id, { summary: "channel_post #all (msg-1)", mutating: true, failed: false });
    await actionLogs.record(ally.id, { summary: "Turn failed: timeout", mutating: false, failed: true });

    const channels = new ChannelStore(dir);
    await channels.init([ally.id]);
    const ch = (await channels.getByName("all"))!;
    await channels.appendMessage({
      channelId: ch.id,
      text: "Hello @ally",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
      memberBots: [ally],
    });

    const prompt = await buildConstructedInitialContext({
      dataDir: dir,
      bot: ally,
      recentMessages: await channels.listRecentMessagesForBot(ally.id, 25),
      recentActions: await actionLogs.list(ally.id),
      wakeMessage: "[Inbox · Mention in #all]\nPlease check metrics.",
      nowMs,
    });

    // Contains all 4 structured blocks + untouched wake message
    assert.match(prompt, /<memory-index /);
    assert.match(prompt, /Keep deployments boring/);
    assert.match(prompt, /<recent-messages /);
    assert.match(prompt, /<objects-in-play /);
    assert.match(prompt, /FRESH_SNIPPET_MARKER/);
    assert.match(prompt, /archive\.md/);
    assert.doesNotMatch(prompt, /OLD_BODY_SHOULD_NOT_INLINE/);
    assert.doesNotMatch(prompt, /SUPER_SECRET_TOKEN/);
    assert.match(prompt, /<recent-actions /);
    assert.match(prompt, /\[\*\] channel_post #all/);
    assert.match(prompt, /\[!\] Turn failed: timeout/);
    assert.match(prompt, /Please check metrics\.$/);

    // BotStore dormancy + token tracking round-trip
    await bots.bindAgent(ally.id, "agent-old", "wks-1");
    await bots.recordTurnCompleted(ally.id, { contextTokens: 68_400 });
    let storedAlly = (await bots.get(ally.id))!;
    assert.equal(storedAlly.sessionTurns, 1);
    assert.equal(storedAlly.lastContextTokens, 68_400);
    await bots.markDormant(ally.id);
    storedAlly = (await bots.get(ally.id))!;
    assert.equal(storedAlly.mainAgentId, null);
    assert.ok(storedAlly.dormantAt);
    await bots.bindAgent(ally.id, "agent-fresh", "wks-1", {
      resetSessionStats: true,
      incrementConstructedResets: true,
      clearDormant: true,
    });
    storedAlly = (await bots.get(ally.id))!;
    assert.equal(storedAlly.mainAgentId, "agent-fresh");
    assert.equal(storedAlly.dormantAt, null);
    assert.equal(storedAlly.sessionTurns, 0);
    assert.equal(storedAlly.lastContextTokens, 0);
    assert.equal(storedAlly.constructedResets, 1);

    // Raft Rule 1 & 2: never announce a session reset or hoist an unresolved failures header
    assert.doesNotMatch(prompt, /session (was )?reset/i);
    assert.doesNotMatch(prompt, /unresolved failures/i);
  } finally {
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("Composer autocomplete detects @/# triggers, groups channel members first, and previews woken bots", () => {
  const now = new Date().toISOString();
  const botAlly = {
    id: "b1",
    handle: "ally",
    name: "Ally",
    role: "",
    color: "#6366F1",
    mainAgentId: null,
    workspaceId: null,
    customCwd: null,
    sessionTurns: 0,
    lastContextTokens: 0,
    lastTurnEndedAt: null,
    dormantAt: null,
    constructedResets: 0,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  const botOps = { ...botAlly, id: "b2", handle: "ops", name: "Ops" };
  const botAlpha = { ...botAlly, id: "b3", handle: "alpha", name: "Alpha" };

  const chAll = {
    id: "ch-all",
    name: "all",
    description: "Main",
    projectPath: null,
    memberBotIds: ["b1", "b2"],
    version: 0,
    humanLastReadVersion: 0,
    botSeenVersions: {},
    isDefault: true,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  const chLaunch = { ...chAll, id: "ch-launch", name: "launch", isDefault: false, memberBotIds: ["b1"] };

  // Detect @ trigger at end and mid-text, skip email addresses
  const t1 = detectAutocompleteTrigger("Hey @al", 7);
  assert.deepEqual(t1, { kind: "mention", query: "al", start: 4, end: 7 });
  assert.equal(detectAutocompleteTrigger("mail@al", 7), null);

  // Ranking splits inChannel vs notInChannel
  const ranked = rankMentionCandidates([botAlpha, botOps, botAlly], ["b1", "b2"], "al");
  assert.deepEqual(
    ranked.inChannel.map((x) => x.bot.handle),
    ["ally"],
  );
  assert.deepEqual(
    ranked.notInChannel.map((x) => x.bot.handle),
    ["alpha"],
  );

  // Applying replacement appends a trailing space and returns updated cursor
  const applied = applyAutocompleteSelection("Hey @al", t1!, "@ally");
  assert.equal(applied.nextText, "Hey @ally ");
  assert.equal(applied.nextCursor, 10);

  // Detect # trigger and rank channels
  const t2 = detectAutocompleteTrigger("Check #la", 9);
  assert.deepEqual(t2, { kind: "channel", query: "la", start: 6, end: 9 });
  const chRanked = rankChannelCandidates([chAll, chLaunch], "ch-all", "la");
  assert.deepEqual(
    chRanked.map((c) => c.channel.name),
    ["launch"],
  );

  // Will-wake preview resolves only member bots mentioned in text
  const woken = extractWillWakeBots("Ping @ally and @alpha please", [botAlly, botOps]);
  assert.deepEqual(
    woken.map((b) => b.handle),
    ["ally"],
  );
});

test("ChannelStore supports reactions, edit/delete, attachments, unread cursors, AX search, and TaskStore CRUD", async () => {
  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-full-"));
  try {
    const bots = new BotStore(dir, true);
    await bots.init();
    const ally = (await bots.getByHandle("ally"))!;
    const dev = await bots.create({ handle: "dev", name: "Dev", customCwd: "~/Developer/demo" });
    assert.equal(dev.customCwd, "~/Developer/demo");

    const channels = new ChannelStore(dir);
    await channels.init([ally.id]);
    const ch = await channels.create({
      name: "backend",
      description: "API work",
      projectPath: "~/Developer/api",
      memberBotIds: [ally.id],
    });
    assert.equal(ch.projectPath, "~/Developer/api");

    // Bot self-joins channel
    const joined = await channels.addMember(ch.id, dev.id);
    assert.ok(joined.memberBotIds.includes(dev.id));

    // Attachment saved to disk
    const att = await channels.saveAttachment(ch.id, {
      name: "trace.txt",
      mimeType: "text/plain",
      base64: Buffer.from("ERROR_CODE_42").toString("base64"),
    });
    assert.equal(att.sizeBytes, 13);

    const m1 = await channels.appendMessage({
      channelId: ch.id,
      text: "Starting DB migration check",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
      memberBots: [ally, dev],
      attachments: [att],
    });
    const m2 = await channels.appendMessage({
      channelId: ch.id,
      text: "Found root cause: connection pool timeout on replica 2",
      authorKind: "bot",
      authorId: dev.id,
      authorName: dev.name,
      authorHandle: dev.handle,
      memberBots: [ally, dev],
      replyToId: m1.message.id,
    });
    const m3 = await channels.appendMessage({
      channelId: ch.id,
      text: "Applying pool size fix now",
      authorKind: "bot",
      authorId: dev.id,
      authorName: dev.name,
      authorHandle: dev.handle,
      memberBots: [ally, dev],
    });

    // Unread count reflects bot messages posted after human's last read
    let latestCh = (await channels.get(ch.id))!;
    assert.equal(latestCh.version - latestCh.humanLastReadVersion, 2);
    await channels.markHumanRead(ch.id);
    latestCh = (await channels.get(ch.id))!;
    assert.equal(latestCh.version - latestCh.humanLastReadVersion, 0);

    // Manual mark-unread + Per-message Bot read receipts (exact message tracking!)
    await channels.markHumanUnread(ch.id, 2);
    await channels.markSeen(ch.id, ally.id);
    const marked = await channels.markMessagesRead(ch.id, ally.id, [m1.message.id]);
    assert.equal(marked, 1);
    const msgsWithReads = await channels.listMessages(ch.id);
    const firstMsg = msgsWithReads.find((m) => m.id === m1.message.id)!;
    const thirdMsg = msgsWithReads.find((m) => m.id === m3.message.id)!;
    assert.deepEqual(
      firstMsg.readBy.map((r) => r.botId),
      [ally.id],
    );
    assert.deepEqual(thirdMsg.readBy, []);
    latestCh = (await channels.get(ch.id))!;
    assert.equal(latestCh.version - latestCh.humanLastReadVersion, 2);
    assert.equal(latestCh.botSeenVersions[ally.id], latestCh.version);

    // Edit & reactions
    const edited = await channels.editMessage(ch.id, m3.message.id, dev.id, "Pool size fix deployed!");
    assert.equal(edited.text, "Pool size fix deployed!");
    assert.ok(edited.editedAt);

    const reacted = await channels.toggleReaction(ch.id, m2.message.id, "👀", ally.id);
    assert.equal(reacted.reactions.length, 1);
    assert.deepEqual(reacted.reactions[0]!.actorIds, [ally.id]);
    const unReacted = await channels.toggleReaction(ch.id, m2.message.id, "👀", ally.id);
    assert.equal(unReacted.reactions.length, 0);

    // AX search returns match-local before + after neighbors
    const hits = await channels.searchMessages({ query: "connection pool" });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.message.id, m2.message.id);
    assert.equal(hits[0]!.before.length, 1);
    assert.equal(hits[0]!.after.length, 1);

    // Soft delete hides message from search
    await channels.deleteMessage(ch.id, m2.message.id, "human");
    const afterDeleteHits = await channels.searchMessages({ query: "connection pool" });
    assert.equal(afterDeleteHits.length, 0);

    // Pagination returns older slice cleanly
    const page = await channels.listMessagesPage(ch.id, { limit: 1, beforeVersion: 3 });
    assert.equal(page.messages.length, 1);
    assert.equal(page.messages[0]!.version, 2);
    assert.equal(page.hasMore, true);

    // TaskStore Raft-style CRUD: numbering, source message, hand-off, amend revision, comments
    const tasks = new TaskStore(dir);
    const t = await tasks.create({
      title: "Fix replica pool timeout",
      assigneeId: dev.id,
      channelId: ch.id,
      sourceChannelId: ch.id,
      sourceMessageId: m1.message.id,
      sourcePreview: m1.message.text,
    });
    assert.equal(t.number, 1);
    assert.equal(t.status, "todo");
    assert.equal(t.comments.length, 1);

    const { task: handedOff, assigneeChanged } = await tasks.update("#1", {
      status: "in_progress",
      assigneeId: "human",
      assigneeLabel: "You",
      reason: "Ready for deploy approval",
      title: "Fix replica pool timeout (v2)",
    });
    assert.equal(assigneeChanged, true);
    assert.equal(handedOff.status, "in_progress");
    assert.equal(handedOff.assigneeId, "human");
    assert.equal(handedOff.revision, 2);
    assert.ok(handedOff.comments.some((c) => c.kind === "handoff"));

    const { task: commented } = await tasks.addComment("#1", {
      authorId: "human",
      authorName: "You",
      text: "Looks good, please deploy.",
    });
    assert.ok(commented.comments.some((c) => c.kind === "comment" && c.text.includes("Looks good")));
    assert.equal((await tasks.list({ assigneeId: "human" })).length, 1);
    assert.equal(await tasks.delete(t.id), true);
  } finally {
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("SQLite WAL database auto-migrates legacy JSON files and supports CJK + English FTS5 search", async () => {
  const dir = await mkdtemp(join(tmpdir(), "paseo-bots-sqlite-mig-"));
  try {
    const now = new Date().toISOString();
    await mkdir(join(dir, "channels"), { recursive: true });
    await writeFile(
      join(dir, "bots.json"),
      JSON.stringify({
        bots: [
          {
            id: "bot-ally",
            handle: "ally",
            name: "Ally",
            role: "Helper",
            color: "#6366F1",
            archived: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );
    await writeFile(
      join(dir, "channels.json"),
      JSON.stringify({
        channels: [
          {
            id: "ch-all",
            name: "all",
            description: "Default",
            memberBotIds: ["bot-ally"],
            version: 1,
            humanLastReadVersion: 1,
            isDefault: true,
            archived: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );
    await writeFile(
      join(dir, "channels", "ch-all.json"),
      JSON.stringify([
        {
          id: "msg-legacy-1",
          channelId: "ch-all",
          version: 1,
          authorKind: "human",
          authorId: "human",
          authorName: "You",
          text: "排查线上登录超时问题 database pool timeout",
          mentions: [],
          sourceKind: "chat",
          createdAt: now,
        },
      ]),
    );
    await writeFile(
      join(dir, "tasks.json"),
      JSON.stringify({
        tasks: [
          {
            id: "tsk-legacy-1",
            title: "旧任务迁移测试",
            status: "needs_human",
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );

    const db = getPluginDatabase(dir);
    const bots = new BotStore(dir, false, db);
    const channels = new ChannelStore(dir, db);
    const tasks = new TaskStore(dir, db);

    // Migrated rows exist in SQLite
    assert.equal((await bots.list()).length, 1);
    const msgs = await channels.listMessages("ch-all");
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0]!.id, "msg-legacy-1");

    // Legacy "needs_human" normalized to in_progress assigned to human
    const allTasks = await tasks.list();
    assert.equal(allTasks.length, 1);
    assert.equal(allTasks[0]!.status, "in_progress");
    assert.equal(allTasks[0]!.assigneeId, "human");

    // FTS5 trigram search works for BOTH Chinese and English queries
    const cjkHits = await channels.searchMessages({ query: "登录超时" });
    assert.equal(cjkHits.length, 1);
    assert.equal(cjkHits[0]!.message.id, "msg-legacy-1");

    const enHits = await channels.searchMessages({ query: "timeout" });
    assert.equal(enHits.length, 1);

    // Short 2-char Chinese query falls back cleanly
    const shortHits = await channels.searchMessages({ query: "排查" });
    assert.equal(shortHits.length, 1);

    // Legacy JSON files were safely backed up instead of left active
    assert.equal(existsSync(join(dir, "bots.json")), false);
    assert.equal(existsSync(join(dir, "legacy-json-backup", "bots.json")), true);
    assert.equal(existsSync(join(dir, "bots.db")), true);
  } finally {
    closePluginDatabase(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("OpenUI channel integration splits openui-lang fences, serializes form actions, and builds prompt", () => {
  const sample = [
    "这里是本周指标汇总：",
    "```openui-lang",
    'root = Card([header])',
    'header = CardHeader("Weekly KPI", "All green")',
    "```",
    "如需细看请点按钮。",
  ].join("\n");

  assert.equal(hasOpenUiFence(sample), true);
  const segs = splitOpenUi(sample, false);
  assert.equal(segs.length, 3);
  assert.equal(segs[0]?.kind, "text");
  assert.equal(segs[1]?.kind, "block");
  assert.equal(segs[2]?.kind, "text");
  if (segs[1]?.kind === "block") {
    assert.equal(segs[1].complete, true);
    assert.match(segs[1].code, /CardHeader\("Weekly KPI"/);
  }

  const reply = actionToMessage({
    type: "continue_conversation",
    humanFriendlyMessage: "Deploy to prod",
    formName: "deploy",
    formState: {
      deploy: { region: { value: "us-east-1", componentType: "Select" } },
    },
  });
  assert.match(reply, /^\[OpenUI\] Deploy to prod/);
  assert.match(reply, /"region":"us-east-1"/);
  assert.equal(isAllowedExternalUrl("https://example.com"), true);
  assert.equal(isAllowedExternalUrl("javascript:alert(1)"), false);

  const prompt = buildOpenUiInstructions({ reactiveState: true });
  assert.ok(prompt.includes(OPENUI_MARKER));
  assert.match(prompt, /openui-lang/);
});
