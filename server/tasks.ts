import { randomUUID } from "node:crypto";
import {
  TaskCommentSchema,
  TaskSchema,
  type Task,
  type TaskComment,
  type TaskStatus,
} from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase, type SQLInputValue } from "./db.ts";

const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In Progress",
  done: "Done",
  closed: "Closed",
};

export class TaskStore {
  private readonly db: PluginDatabase;

  constructor(dataDir: string, db?: PluginDatabase) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  private hydrateTasks(rows: Record<string, unknown>[]): Task[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const placeholders = ids.map(() => "?").join(",");
    const commentRows = this.db
      .prepare(
        `SELECT * FROM task_comments WHERE task_id IN (${placeholders}) ORDER BY created_at ASC`,
      )
      .all(...ids);

    const commentsByTask = new Map<string, TaskComment[]>();
    for (const cr of commentRows) {
      const taskId = String(cr.task_id);
      const list = commentsByTask.get(taskId) ?? [];
      list.push(
        TaskCommentSchema.parse({
          id: String(cr.id),
          kind: String(cr.kind ?? "comment"),
          authorId: String(cr.author_id),
          authorName: String(cr.author_name),
          authorHandle: (cr.author_handle as string | null) ?? undefined,
          text: String(cr.text),
          createdAt: String(cr.created_at),
        }),
      );
      commentsByTask.set(taskId, list);
    }

    return rows.map((r) =>
      TaskSchema.parse({
        id: String(r.id),
        number: Number(r.number),
        title: String(r.title),
        description: String(r.description ?? ""),
        status: String(r.status),
        assigneeId: (r.assignee_id as string | null) ?? null,
        channelId: (r.channel_id as string | null) ?? null,
        sourceChannelId: (r.source_channel_id as string | null) ?? null,
        sourceMessageId: (r.source_message_id as string | null) ?? null,
        sourcePreview: (r.source_preview as string | null) ?? null,
        createdBy: String(r.created_by ?? "You"),
        revision: Number(r.revision ?? 1),
        comments: commentsByTask.get(String(r.id)) ?? [],
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }),
    );
  }

  private resolveTaskRow(taskIdOrNum: string): Record<string, unknown> | undefined {
    const cleaned = taskIdOrNum.trim().replace(/^#/, "");
    if (/^\d+$/.test(cleaned)) {
      const byNum = this.db
        .prepare("SELECT * FROM tasks WHERE number = ?")
        .get(Number.parseInt(cleaned, 10));
      if (byNum) return byNum;
    }
    return this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskIdOrNum);
  }

  async list(filter?: {
    status?: TaskStatus;
    assigneeId?: string;
    channelId?: string;
  }): Promise<Task[]> {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.assigneeId !== undefined) {
      clauses.push("assignee_id = ?");
      params.push(filter.assigneeId);
    }
    if (filter?.channelId) {
      clauses.push("channel_id = ?");
      params.push(filter.channelId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM tasks ${where} ORDER BY updated_at DESC`)
      .all(...params);
    return this.hydrateTasks(rows);
  }

  async get(taskIdOrNum: string): Promise<Task | null> {
    const row = this.resolveTaskRow(taskIdOrNum);
    return row ? (this.hydrateTasks([row])[0] ?? null) : null;
  }

  async create(input: {
    title: string;
    description?: string;
    status?: TaskStatus;
    assigneeId?: string | null;
    channelId?: string | null;
    sourceChannelId?: string | null;
    sourceMessageId?: string | null;
    sourcePreview?: string | null;
    createdBy?: string;
    actorId?: string;
    actorHandle?: string;
  }): Promise<Task> {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const maxRow = this.db.prepare("SELECT COALESCE(MAX(number), 0) AS m FROM tasks").get() as { m: number };
      const metaNext = Number.parseInt(this.db.getMeta("task_next_number") ?? "1", 10) || 1;
      const nextNum = Math.max(metaNext, Number(maxRow.m) + 1);
      this.db.setMeta("task_next_number", String(nextNum + 1));

      const taskId = `tsk-${randomUUID().slice(0, 8)}`;
      const actorName = input.createdBy ?? "You";
      const channelId = input.channelId ?? input.sourceChannelId ?? null;

      this.db
        .prepare(`
          INSERT INTO tasks (
            id, number, title, description, status, assignee_id, channel_id,
            source_channel_id, source_message_id, source_preview, created_by, revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `)
        .run(
          taskId,
          nextNum,
          input.title.trim(),
          input.description?.trim() ?? "",
          input.status ?? "todo",
          input.assigneeId ?? null,
          channelId,
          input.sourceChannelId ?? null,
          input.sourceMessageId ?? null,
          input.sourcePreview?.slice(0, 240) ?? null,
          actorName,
          now,
          now,
        );

      this.db
        .prepare(`
          INSERT INTO task_comments (id, task_id, kind, author_id, author_name, author_handle, text, created_at)
          VALUES (?, ?, 'event', ?, ?, ?, ?, ?)
        `)
        .run(
          `tc-${randomUUID().slice(0, 8)}`,
          taskId,
          input.actorId ?? "human",
          actorName,
          input.actorHandle ?? null,
          input.sourceMessageId
            ? `${actorName} 从消息创建了任务 #${nextNum}`
            : `${actorName} 创建了任务 #${nextNum}`,
          now,
        );

      return this.hydrateTasks([this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId)!])[0]!;
    });
  }

  async update(
    taskIdOrNum: string,
    patch: {
      title?: string;
      description?: string;
      status?: TaskStatus;
      assigneeId?: string | null;
      channelId?: string | null;
      reason?: string;
      actorId?: string;
      actorName?: string;
      actorHandle?: string;
      assigneeLabel?: string;
    },
  ): Promise<{ task: Task; previousAssigneeId: string | null; assigneeChanged: boolean }> {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const row = this.resolveTaskRow(taskIdOrNum);
      if (!row) throw new Error(`Task not found: ${taskIdOrNum}`);
      const task = this.hydrateTasks([row])[0]!;

      const actorId = patch.actorId ?? "human";
      const actorName = patch.actorName ?? "You";
      const previousAssigneeId = task.assigneeId;
      let assigneeChanged = false;
      let nextTitle = task.title;
      let nextDesc = task.description;
      let nextStatus = task.status;
      let nextAssignee = task.assigneeId;
      let nextChannel = task.channelId;
      let nextRevision = task.revision;

      const commentStmt = this.db.prepare(`
        INSERT INTO task_comments (id, task_id, kind, author_id, author_name, author_handle, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      if (patch.title !== undefined && patch.title.trim() !== nextTitle) {
        nextTitle = patch.title.trim();
        nextRevision += 1;
        commentStmt.run(
          `tc-${randomUUID().slice(0, 8)}`,
          task.id,
          "event",
          actorId,
          actorName,
          patch.actorHandle ?? null,
          `${actorName} 修改了标题（rev ${nextRevision}）`,
          now,
        );
      }

      if (patch.description !== undefined && patch.description.trim() !== nextDesc) {
        nextDesc = patch.description.trim();
        nextRevision += 1;
        commentStmt.run(
          `tc-${randomUUID().slice(0, 8)}`,
          task.id,
          "event",
          actorId,
          actorName,
          patch.actorHandle ?? null,
          `${actorName} 更新了任务说明（rev ${nextRevision}）`,
          now,
        );
      }

      if (patch.status !== undefined && patch.status !== nextStatus) {
        const prevLabel = STATUS_LABELS[nextStatus];
        const nextLabel = STATUS_LABELS[patch.status];
        nextStatus = patch.status;
        if (patch.status === "in_progress" && nextAssignee === null && patch.assigneeId === undefined) {
          nextAssignee = actorId;
          assigneeChanged = nextAssignee !== previousAssigneeId;
        }
        const reasonSuffix = patch.reason?.trim() ? `：${patch.reason.trim()}` : "";
        commentStmt.run(
          `tc-${randomUUID().slice(0, 8)}`,
          task.id,
          "event",
          actorId,
          actorName,
          patch.actorHandle ?? null,
          `${actorName} 将状态从 ${prevLabel} 改为 ${nextLabel}${reasonSuffix}`,
          now,
        );
      }

      if (patch.assigneeId !== undefined && patch.assigneeId !== nextAssignee) {
        if (nextStatus === "done" && patch.status !== "todo" && patch.status !== "in_progress") {
          throw new Error("Done task cannot change assignee until reopened.");
        }
        nextAssignee = patch.assigneeId;
        assigneeChanged = true;
        const targetLabel =
          patch.assigneeLabel ??
          (patch.assigneeId === null ? "未指派" : patch.assigneeId === "human" ? "You" : patch.assigneeId);
        const reasonText = patch.reason?.trim() ? `：${patch.reason.trim()}` : "";
        commentStmt.run(
          `tc-${randomUUID().slice(0, 8)}`,
          task.id,
          patch.assigneeId ? "handoff" : "event",
          actorId,
          actorName,
          patch.actorHandle ?? null,
          patch.assigneeId
            ? `${actorName} 交接给 ${targetLabel}${reasonText}`
            : `${actorName} 取消了指派`,
          now,
        );
      }

      if (patch.channelId !== undefined) nextChannel = patch.channelId;

      this.db
        .prepare(`
          UPDATE tasks SET
            title = ?, description = ?, status = ?, assignee_id = ?, channel_id = ?, revision = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(nextTitle, nextDesc, nextStatus, nextAssignee, nextChannel, nextRevision, now, task.id);

      const updated = this.hydrateTasks([this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(task.id)!])[0]!;
      return { task: updated, previousAssigneeId, assigneeChanged };
    });
  }

  async addComment(
    taskIdOrNum: string,
    input: {
      authorId: string;
      authorName: string;
      authorHandle?: string;
      text: string;
    },
  ): Promise<{ task: Task; comment: TaskComment }> {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const row = this.resolveTaskRow(taskIdOrNum);
      if (!row) throw new Error(`Task not found: ${taskIdOrNum}`);
      const taskId = String(row.id);
      const comment = TaskCommentSchema.parse({
        id: `tc-${randomUUID().slice(0, 8)}`,
        kind: "comment",
        authorId: input.authorId,
        authorName: input.authorName,
        authorHandle: input.authorHandle,
        text: input.text.trim(),
        createdAt: now,
      });
      this.db
        .prepare(`
          INSERT INTO task_comments (id, task_id, kind, author_id, author_name, author_handle, text, created_at)
          VALUES (?, ?, 'comment', ?, ?, ?, ?, ?)
        `)
        .run(
          comment.id,
          taskId,
          comment.authorId,
          comment.authorName,
          comment.authorHandle ?? null,
          comment.text,
          comment.createdAt,
        );
      this.db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now, taskId);
      const updated = this.hydrateTasks([this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId)!])[0]!;
      return { task: updated, comment };
    });
  }

  async delete(taskId: string): Promise<boolean> {
    const res = this.db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
    return Number(res.changes) > 0;
  }
}
