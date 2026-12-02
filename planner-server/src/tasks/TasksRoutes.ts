import { FastifyInstance, RequestGenericInterface } from "fastify";
import { v4 as uuidv4 } from "uuid";
import { ChecklistItem, Task, TASK_TRANSPORT_FIELDS } from "../model/Task";
import { Project, ProjectPermission } from "../model/Project";
import { UserSession } from "../model/UserSession";
import {
  AuthGetUserSession,
  AuthMustBeAuthenticated,
  AuthRateLimitKey,
} from "../users/Auth";
import { UsersDataGet } from "../users/UsersData";
import {
  hasProjectPermission,
  isProjectItemVisible,
  isProjectVisible,
  permissionDeniedMessage,
  projectMutationError,
} from "../projects/ProjectVisibility";
import { ProjectsDataGet } from "../projects/ProjectsData";
import {
  TasksDataAdd,
  TasksDataDelete,
  TasksDataGet,
  TasksDataList,
  TasksDataTouch,
  TasksDataUpdate,
  TaskListFilters,
  addAssignee,
  removeAssignee,
  addComment,
  deleteComment,
  getComment,
  updateComment,
  replaceLabels,
  replaceDependencies,
  addTaskAttachment,
  deleteTaskAttachment,
  getTaskAttachment,
  MutateTaskLabels,
} from "./TasksData";
import * as fs from "fs-extra";
import * as path from "path";
import { buildContentDisposition } from "../utils/FileUtils";
import { buildAttachmentCopyPath, cloneTaskFrom } from "./TasksClone";
import { TaskImproveText } from "./TaskImprove";
import { recordTaskUpdate } from "./TaskUpdates";
import {
  TaskActivityDataList,
  TaskActivityListFilters,
} from "./TaskActivityData";

/**
 * Validates the optional doneSince query param (ISO 8601 timestamp).
 * Returns undefined when absent/empty, the normalized ISO string when
 * valid, and throws when the value cannot be parsed as a date. Pure so
 * it can be unit-tested without the route layer.
 */
export function parseDoneSince(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const date = new Date(value as string);
  if (isNaN(date.getTime())) {
    throw new Error("Invalid: doneSince (must be an ISO 8601 date)");
  }
  return date.toISOString();
}

/** Page size used when the caller does not send an explicit limit. */
export const TASKS_DEFAULT_LIMIT = 1000;

/** Hard cap on every list endpoint, so a client cannot request the whole table. */
export const MAX_LIST_LIMIT = 1000;

/**
 * Validates the optional limit query param. Returns the default page size
 * when absent and throws when the value is not an integer between 1 and
 * MAX_LIST_LIMIT. Pure so it can be unit-tested without the route layer.
 */
export function parseLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return TASKS_DEFAULT_LIMIT;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error("Invalid: limit (must be a positive integer)");
  }
  if (n > MAX_LIST_LIMIT) {
    throw new Error(
      `Invalid: limit (must be an integer between 1 and ${MAX_LIST_LIMIT})`,
    );
  }
  return n;
}

/**
 * Validates the optional offset query param. Returns 0 when absent and
 * throws when the value is not a non-negative integer.
 */
export function parseOffset(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    return 0;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error("Invalid: offset (must be a non-negative integer)");
  }
  return n;
}

/**
 * Validates the optional comma-separated projectIds query param (the
 * expanded subtree of a selected project). Returns undefined when
 * absent/empty and otherwise the trimmed, non-empty, de-duplicated id list.
 * Pure so it can be unit-tested without the route layer.
 */
export function parseProjectIds(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const ids: string[] = [];
  for (const part of value.split(",")) {
    const id = part.trim();
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids.length > 0 ? ids : undefined;
}

/**
 * Validates the optional comma-separated fields query param (sparse
 * fieldsets). Returns undefined (full shape) when absent/empty, "*",
 * non-string, or when no known field name remains — unknown names are
 * ignored silently. Pure so it can be unit-tested without the route layer.
 */
export function parseFields(value: unknown): Set<string> | undefined {
  if (typeof value !== "string" || value.trim() === "" || value.trim() === "*") {
    return undefined;
  }
  const requested = new Set<string>();
  for (const part of value.split(",")) {
    const field = part.trim();
    if ((TASK_TRANSPORT_FIELDS as readonly string[]).includes(field)) {
      requested.add(field);
    }
  }
  return requested.size > 0 ? requested : undefined;
}

/**
 * Validates the optional assigneeUserId query param. Returns undefined
 * when absent/empty and the trimmed id otherwise. Pure so it can be
 * unit-tested without the route layer.
 */
export function parseAssigneeUserId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  return value.trim();
}

/**
 * Validates the optional comma-separated labels query param. Returns
 * undefined when absent/empty and otherwise the trimmed, non-empty,
 * de-duplicated label names. Pure so it can be unit-tested without the
 * route layer.
 */
export function parseLabels(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const labels: string[] = [];
  for (const part of value.split(",")) {
    const label = part.trim();
    if (label && !labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels.length > 0 ? labels : undefined;
}

/** Longest accepted label name, after trimming. */
export const MAX_LABEL_LENGTH = 100;

/**
 * Validates and normalizes a label list payload: an array of strings, each
 * trimmed, non-empty and at most MAX_LABEL_LENGTH characters, de-duplicated
 * preserving the first occurrence. Label names are case-sensitive: the
 * stored case is preserved and "Agent:" differs from "agent:". Throws an
 * Error with the API's "Invalid: ..." message shape when the payload does
 * not satisfy the contract. Pure so it can be unit-tested.
 */
export function validateLabelList(value: unknown, field = "labels"): string[] {
  if (
    !Array.isArray(value) ||
    value.some((label) => typeof label !== "string")
  ) {
    throw new Error(`Invalid: ${field} (must be an array of strings)`);
  }
  const labels: string[] = [];
  for (const raw of value as string[]) {
    const label = raw.trim();
    if (!label) {
      throw new Error(`Invalid: ${field} (label names must be non-empty)`);
    }
    if (label.length > MAX_LABEL_LENGTH) {
      throw new Error(
        `Invalid: ${field} (label names must be at most ${MAX_LABEL_LENGTH} characters)`,
      );
    }
    if (!labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels;
}

/** Longest accepted task title. */
export const MAX_TASK_TITLE_LENGTH = 200;
/** Longest accepted task description (larger than the dictation action text
 * because dictation convert can store multi-page transcripts). */
export const MAX_TASK_DESCRIPTION_LENGTH = 50000;
/** Hard cap on the number of checklist items per task. */
export const MAX_TASK_CHECKLIST_ITEMS = 25;
/** Longest accepted checklist item text. */
export const MAX_TASK_CHECKLIST_ITEM_LENGTH = 200;
/** The priorities the web board, calendar and sorting know about. */
export const TASK_PRIORITIES = ["high", "medium", "low"] as const;

/**
 * Validates a task title: a non-empty string of at most
 * MAX_TASK_TITLE_LENGTH characters. Throws an Error with the API's
 * "Invalid: ..." message shape otherwise. Pure so it can be unit-tested.
 */
export function validateTaskTitle(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("Invalid: title (must be a non-empty string)");
  }
  if (value.length > MAX_TASK_TITLE_LENGTH) {
    throw new Error(
      `Invalid: title (must be at most ${MAX_TASK_TITLE_LENGTH} characters)`,
    );
  }
  return value;
}

/**
 * Validates a task description: null/undefined become "" (matching the
 * stored default), otherwise a string of at most MAX_TASK_DESCRIPTION_LENGTH
 * characters. Throws an Error with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskDescription(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new Error("Invalid: description (must be a string)");
  }
  if (value.length > MAX_TASK_DESCRIPTION_LENGTH) {
    throw new Error(
      `Invalid: description (must be at most ${MAX_TASK_DESCRIPTION_LENGTH} characters)`,
    );
  }
  return value;
}

/**
 * Validates a task priority: absent/empty leaves it unchanged (returns
 * undefined), otherwise it must be one of TASK_PRIORITIES. Throws an Error
 * with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskPriority(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!TASK_PRIORITIES.includes(value as (typeof TASK_PRIORITIES)[number])) {
    throw new Error(
      `Invalid: priority (must be one of: ${TASK_PRIORITIES.join(", ")})`,
    );
  }
  return value as string;
}

/**
 * Validates a task due date: absent/empty clears it (returns undefined),
 * otherwise it must be a strict calendar date YYYY-MM-DD (rejects overflow
 * such as 2026-02-31). Throws an Error with the API's "Invalid: ..." shape
 * otherwise, so a non-ISO date cannot pollute sort/filter semantics.
 */
export function validateTaskDueDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Invalid: dueDate (must be an ISO date, YYYY-MM-DD)");
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Invalid: dueDate (must be an ISO date, YYYY-MM-DD)");
  }
  return value;
}

/**
 * Validates and normalizes a task checklist payload: an array of at most
 * MAX_TASK_CHECKLIST_ITEMS items, each a {text, done} object whose text is a
 * non-empty string of at most MAX_TASK_CHECKLIST_ITEM_LENGTH characters (after
 * trimming) and whose done flag is a boolean. Extra keys are dropped. Throws
 * an Error with the API's "Invalid: ..." shape otherwise.
 */
export function validateTaskChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid: checklist (must be an array)");
  }
  if (value.length > MAX_TASK_CHECKLIST_ITEMS) {
    throw new Error(
      `Invalid: checklist (must have at most ${MAX_TASK_CHECKLIST_ITEMS} items)`,
    );
  }
  return value.map((raw) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error("Invalid: checklist (each item must be an object)");
    }
    const item = raw as { text?: unknown; done?: unknown };
    if (typeof item.text !== "string") {
      throw new Error("Invalid: checklist (item text must be a string)");
    }
    const text = item.text.trim();
    if (!text) {
      throw new Error("Invalid: checklist (item text must be non-empty)");
    }
    if (text.length > MAX_TASK_CHECKLIST_ITEM_LENGTH) {
      throw new Error(
        `Invalid: checklist (item text must be at most ${MAX_TASK_CHECKLIST_ITEM_LENGTH} characters)`,
      );
    }
    if (typeof item.done !== "boolean") {
      throw new Error("Invalid: checklist (item done must be a boolean)");
    }
    return { text, done: item.done };
  });
}

/**
 * Validates and normalizes an assignee id list payload: an array of
 * non-empty strings, each trimmed and de-duplicated preserving the first
 * occurrence; every id must reference an existing user. Throws an Error
 * with the API's "Invalid: ..." message shape otherwise, so an unknown user
 * answers 400 instead of a foreign key 500.
 */
export async function validateAssigneeList(
  value: unknown,
  field = "assignees",
): Promise<string[]> {
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) {
    throw new Error(`Invalid: ${field} (must be an array of user ids)`);
  }
  const ids: string[] = [];
  for (const raw of value as string[]) {
    const id = raw.trim();
    if (!id) {
      throw new Error(`Invalid: ${field} (user ids must be non-empty)`);
    }
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }
  for (const id of ids) {
    if (!(await UsersDataGet(id))) {
      throw new Error(`Invalid: ${field} (unknown user: ${id})`);
    }
  }
  return ids;
}

/**
 * Resolves the effective status for a task in a project: the requested
 * status when the project uses it, otherwise the project's first status —
 * used when no status is given (creation default) or when a moved task's
 * status is not available in the target project. Pure so it can be
 * unit-tested without the route layer.
 */
export function resolveTaskStatus(project: Project, requested?: string): string {
  if (requested && project.statuses.includes(requested)) {
    return requested;
  }
  // Projects validated through the API always have >= 2 statuses; the
  // fallbacks only cover rows written before that validation existed.
  return project.statuses[0] || requested || "To Do";
}

/**
 * Loads a task and returns null when it does not exist or sits in a project
 * the user cannot see (admins bypass). Both cases answer 404 so restricted
 * tasks are not distinguishable from missing ones.
 */
async function getVisibleTask(
  id: string,
  userSession: UserSession,
): Promise<Task> {
  const task = await TasksDataGet(id);
  if (!task) {
    return null;
  }
  if (!(await isProjectItemVisible(task, userSession))) {
    return null;
  }
  return task;
}

/**
 * Suffix the web app appends to a task title when cancelling it (the Cancel
 * flow moves the task to Done and renames it in one PUT).
 */
export const CANCEL_TASK_SUFFIX = " [cancelled]";

/**
 * Detects the Cancel flow signature on a PUT request: the status moves to
 * "Done" and the title newly ends with the cancelled suffix (the previous
 * title did not). Cancelling is a lifecycle action: it requires the "all"
 * permission, unlike a plain update. Pure so it can be unit-tested.
 */
export function isCancelTaskRequest(
  body: { status?: string; title?: string },
  previousTitle: string,
): boolean {
  if (!body || body.status !== "Done" || typeof body.title !== "string") {
    return false;
  }
  return (
    body.title.endsWith(CANCEL_TASK_SUFFIX) &&
    !previousTitle.endsWith(CANCEL_TASK_SUFFIX)
  );
}

export interface DependenciesValidation {
  /** The de-duplicated dependency task ids, when the payload is valid. */
  ids?: string[];
  errorStatus?: number;
  errorMessage?: string;
}

/**
 * Validates a dependencies payload (an array of task ids): the shape must be
 * an array of strings, every id must reference a task visible to the user
 * (404, like a missing task), a self-reference is rejected (400) and
 * duplicates are dropped. Dependencies may cross projects and target tasks
 * in any status, including Done or archived projects.
 */
export async function validateDependencies(
  task: Task | null,
  dependencies: unknown,
  userSession: UserSession,
): Promise<DependenciesValidation> {
  if (
    !Array.isArray(dependencies) ||
    dependencies.some((id) => typeof id !== "string")
  ) {
    return {
      errorStatus: 400,
      errorMessage: "Invalid: dependencies (must be an array of task ids)",
    };
  }
  const ids: string[] = [];
  for (const rawId of dependencies as string[]) {
    const id = rawId.trim();
    if (!id || ids.includes(id)) {
      continue;
    }
    if (task && id === task.id) {
      return {
        errorStatus: 400,
        errorMessage: "Invalid: dependencies (a task cannot depend on itself)",
      };
    }
    const dependency = await getVisibleTask(id, userSession);
    if (!dependency) {
      return { errorStatus: 404, errorMessage: "Task Not Found" };
    }
    ids.push(id);
  }
  return { ids };
}

export class TasksRoutes {
  constructor(
    private rateLimitImproveMax: number = 30,
    private dataDir: string = "/data",
  ) {}

  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== LIST ====================
    fastify.get<{
      Querystring: {
        projectId?: string;
        projectIds?: string;
        doneSince?: string;
        q?: string;
        fields?: string;
        assigneeUserId?: string;
        labels?: string;
        limit?: string;
        offset?: string;
      };
    }>("/", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      let doneSince: string | undefined;
      let limit: number;
      let offset: number;
      try {
        doneSince = parseDoneSince(req.query.doneSince);
        limit = parseLimit(req.query.limit);
        offset = parseOffset(req.query.offset);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      const filters: TaskListFilters = {
        projectId: req.query.projectId,
        projectIds: parseProjectIds(req.query.projectIds),
        doneSince,
        q: req.query.q?.trim() || undefined,
        assigneeUserId: parseAssigneeUserId(req.query.assigneeUserId),
        labels: parseLabels(req.query.labels),
        limit,
        offset,
      };
      if (userSession.role !== "admin") {
        filters.visibleTo = { userId: userSession.userId };
      }
      // Sparse fieldsets: the parsed set both trims the transport JSON and
      // skips the enrichment child queries for unrequested collections.
      const fields = parseFields(req.query.fields);
      const tasks = await TasksDataList(filters, fields);
      return res
        .status(200)
        .send(tasks.map((t) => t.toTransportJson(fields)));
    });

    // ==================== ACTIVITY (Update Feed) ====================
    fastify.get<{
      Querystring: { limit?: string; offset?: string };
    }>("/activity", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      let limit: number;
      let offset: number;
      try {
        limit = parseLimit(req.query.limit);
        offset = parseOffset(req.query.offset);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      // The feed is always scoped to the tasks the user is assigned to —
      // admins get the visibility bypass, not a scope bypass.
      const filters: TaskActivityListFilters = {
        assigneeUserId: userSession.userId,
        limit,
        offset,
      };
      if (userSession.role !== "admin") {
        filters.visibleTo = { userId: userSession.userId };
      }
      const entries = await TaskActivityDataList(filters);
      return res.status(200).send(entries);
    });

    // ==================== GET BY ID ====================
    fastify.get<{ Params: { id: string } }>("/:id", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) {
        return res.status(404).send({ error: "Task Not Found" });
      }
      return res.status(200).send(task.toTransportJson());
    });

    // ==================== CREATE ====================
    interface PostTask extends RequestGenericInterface {
      Body: {
        projectId: string;
        title: string;
        description?: string;
        status?: string;
        priority?: string;
        dueDate?: string;
        assignees?: string[];
        labels?: string[];
        dependencies?: string[];
        checklist?: { text: string; done: boolean }[];
      };
    }
    fastify.post<PostTask>("/", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      if (!req.body.projectId)
        return res.status(400).send({ error: "Missing: projectId" });
      if (!req.body.title)
        return res.status(400).send({ error: "Missing: title" });
      const project = await ProjectsDataGet(req.body.projectId);
      if (!project || !isProjectVisible(project, userSession)) {
        return res.status(404).send({ error: "Project Not Found" });
      }
      if (project.archived) {
        return res.status(400).send({ error: "Project is archived" });
      }
      if (!hasProjectPermission(project, userSession, "update")) {
        return res
          .status(403)
          .send({ error: permissionDeniedMessage("update") });
      }
      if (req.body.status && !project.statuses.includes(req.body.status)) {
        return res.status(400).send({
          error: "Invalid: status (must be one of the project's statuses)",
        });
      }
      let dependencyIds: string[] = [];
      if (req.body.dependencies !== undefined) {
        const validation = await validateDependencies(
          null,
          req.body.dependencies,
          userSession,
        );
        if (validation.errorStatus) {
          return res
            .status(validation.errorStatus)
            .send({ error: validation.errorMessage });
        }
        dependencyIds = validation.ids;
      }
      let labels: string[] | undefined;
      if (req.body.labels !== undefined) {
        try {
          labels = validateLabelList(req.body.labels);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      let assigneeIds: string[] | undefined;
      if (req.body.assignees !== undefined) {
        try {
          assigneeIds = await validateAssigneeList(req.body.assignees);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      let title: string;
      let description: string | undefined;
      let priority: string | undefined;
      let dueDate: string | undefined;
      let checklist: ChecklistItem[] | undefined;
      try {
        title = validateTaskTitle(req.body.title);
        if (req.body.description !== undefined) {
          description = validateTaskDescription(req.body.description);
        }
        if (req.body.priority !== undefined) {
          priority = validateTaskPriority(req.body.priority);
        }
        if (req.body.dueDate !== undefined) {
          dueDate = validateTaskDueDate(req.body.dueDate);
        }
        if (req.body.checklist !== undefined && req.body.checklist !== null) {
          checklist = validateTaskChecklist(req.body.checklist);
        }
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }

      const task = new Task();
      task.projectId = req.body.projectId;
      task.title = title;
      task.description = description ?? "";
      task.status = resolveTaskStatus(project, req.body.status);
      if (priority) task.priority = priority;
      if (dueDate) task.dueDate = dueDate;
      if (assigneeIds)
        task.assignees = assigneeIds.map((userId) => ({ userId }));
      else if (userSession.userId)
        task.assignees = [{ userId: userSession.userId }];
      if (labels) task.labels = labels;
      if (checklist) task.checklist = checklist;
      task.dependencies = dependencyIds.map((id) => ({ taskId: id }));
      await TasksDataAdd(task);
      return res.status(201).send(task.toTransportJson());
    });

    // ==================== CLONE ====================
    fastify.post<{ Params: { id: string } }>("/:id/clone", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      // A clone is fresh work: it starts in the first status of the project
      const project = await ProjectsDataGet(task.projectId);
      if (project?.archived) {
        return res.status(400).send({ error: "Project is archived" });
      }
      if (!hasProjectPermission(project, userSession, "all")) {
        return res.status(403).send({ error: permissionDeniedMessage("all") });
      }
      const clone = cloneTaskFrom(task, project?.statuses?.[0]);
      await TasksDataAdd(clone);

      // Copy the attachment files: the browser only knows ids, not contents
      const copiedAttachments = [];
      for (const attachment of task.attachments || []) {
        if (!(await fs.pathExists(attachment.filePath))) {
          continue;
        }
        const attachmentId = uuidv4();
        const copyPath = buildAttachmentCopyPath(
          attachment.filePath,
          attachmentId,
        );
        await fs.copy(attachment.filePath, copyPath);
        await addTaskAttachment(
          clone.id,
          attachment.fileName,
          copyPath,
          attachmentId,
        );
        copiedAttachments.push({
          id: attachmentId,
          fileName: attachment.fileName,
          filePath: copyPath,
          dateCreated: new Date().toISOString(),
        });
      }
      clone.attachments = copiedAttachments;

      return res.status(201).send(clone.toTransportJson());
    });

    // ==================== IMPROVE (LLM) ====================
    interface PostImprove extends RequestGenericInterface {
      Body: { title?: string; description?: string };
    }
    fastify.post<PostImprove>(
      "/improve",
      {
        config: {
          rateLimit: {
            max: this.rateLimitImproveMax,
            timeWindow: "1 hour",
            keyGenerator: (req) => AuthRateLimitKey(req),
          },
        },
      },
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const title = (req.body.title || "").trim();
        const description = (req.body.description || "").trim();
        if (!title && !description) {
          return res
            .status(400)
            .send({ error: "Missing: title or description" });
        }
        let improved;
        try {
          improved = await TaskImproveText(title, description);
        } catch {
          return res
            .status(502)
            .send({ error: "Improve failed: the LLM request did not succeed" });
        }
        if (!improved) {
          return res.status(502).send({
            error: "Improve failed: the LLM response could not be used",
          });
        }
        return res.status(200).send(improved);
      },
    );

    // ==================== UPDATE ====================
    interface PutTask extends RequestGenericInterface {
      Params: { id: string };
      Body: {
        title?: string;
        description?: string;
        status?: string;
        priority?: string;
        dueDate?: string;
        checklist?: { text: string; done: boolean }[];
        projectId?: string;
      };
    }
    fastify.put<PutTask>("/:id", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const sourceProject = await ProjectsDataGet(task.projectId);
      if (sourceProject?.archived) {
        return res.status(400).send({ error: "Project is archived" });
      }
      const before = {
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate || "",
        checklist: JSON.stringify(task.checklist),
        projectId: task.projectId,
      };
      // Cancelling (the web Cancel flow: status to Done + renamed title) is
      // a lifecycle action needing "all"; a plain edit needs "update"
      const required: ProjectPermission = isCancelTaskRequest(
        req.body,
        before.title,
      )
        ? "all"
        : "update";
      if (!hasProjectPermission(sourceProject, userSession, required)) {
        return res
          .status(403)
          .send({ error: permissionDeniedMessage(required) });
      }
      let title: string | undefined;
      let description: string | undefined;
      let priority: string | undefined;
      let dueDate: string | undefined;
      let checklist: ChecklistItem[] | undefined;
      try {
        if (req.body.title !== undefined) {
          title = validateTaskTitle(req.body.title);
        }
        if (req.body.description !== undefined) {
          description = validateTaskDescription(req.body.description);
        }
        if (req.body.priority !== undefined) {
          priority = validateTaskPriority(req.body.priority);
        }
        if (req.body.dueDate !== undefined) {
          dueDate = validateTaskDueDate(req.body.dueDate);
        }
        if (req.body.checklist !== undefined && req.body.checklist !== null) {
          checklist = validateTaskChecklist(req.body.checklist);
        }
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      if (title !== undefined) task.title = title;
      if (description !== undefined) task.description = description;
      if (priority !== undefined) task.priority = priority;
      if (req.body.dueDate !== undefined) task.dueDate = dueDate;
      if (req.body.checklist !== undefined && req.body.checklist !== null) {
        task.checklist = checklist;
      }
      let movedToProject: Project = null;
      if (req.body.projectId && req.body.projectId !== task.projectId) {
        const project = await ProjectsDataGet(req.body.projectId);
        if (!project || !isProjectVisible(project, userSession)) {
          return res.status(404).send({ error: "Project Not Found" });
        }
        if (project.archived) {
          return res.status(400).send({ error: "Project is archived" });
        }
        if (!hasProjectPermission(project, userSession, "update")) {
          return res.status(403).send({ error: permissionDeniedMessage("update") });
        }
        movedToProject = project;
      }
      if (req.body.status) {
        // The status must belong to the catalog of the project the task ends
        // up in (the move target when moving); missing projects stay permissive
        const targetProject = movedToProject || sourceProject;
        if (targetProject && !targetProject.statuses.includes(req.body.status)) {
          return res.status(400).send({
            error: "Invalid: status (must be one of the project's statuses)",
          });
        }
        task.status = req.body.status;
      }
      if (movedToProject) {
        task.projectId = req.body.projectId;
        // Without an explicit status, a status the target project does not
        // use falls back to its first status
        if (!req.body.status) {
          task.status = resolveTaskStatus(movedToProject, task.status);
        }
      }
      await TasksDataUpdate(task);
      const changes: string[] = [];
      if (task.title !== before.title) changes.push("title");
      if (task.description !== before.description) changes.push("description");
      if (task.status !== before.status) changes.push(`status: ${task.status}`);
      if (task.priority !== before.priority)
        changes.push(`priority: ${task.priority}`);
      if ((task.dueDate || "") !== before.dueDate) changes.push("due date");
      if (JSON.stringify(task.checklist) !== before.checklist)
        changes.push("checklist");
      if (movedToProject) changes.push(`project: ${movedToProject.name}`);
      if (changes.length > 0) {
        await recordTaskUpdate(
          req.params.id,
          userSession.userId,
          changes.join(", "),
        );
      }
      return res.status(201).send(task.toTransportJson());
    });

    // ==================== DELETE ====================
    fastify.delete<{ Params: { id: string } }>("/:id", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const project = await ProjectsDataGet(task.projectId);
      if (!hasProjectPermission(project, userSession, "all")) {
        return res.status(403).send({ error: permissionDeniedMessage("all") });
      }
      await TasksDataDelete(req.params.id);
      return res.status(201).send({});
    });

    // ==================== COMMENTS ====================
    interface PostComment extends RequestGenericInterface {
      Params: { id: string };
      Body: { text: string };
    }
    fastify.post<PostComment>("/:id/comments", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "comment",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      if (!req.body.text)
        return res.status(400).send({ error: "Missing: text" });
      const user = await UsersDataGet(userSession.userId);
      const comment = {
        id: uuidv4(),
        userId: userSession.userId,
        userName: user?.name,
        text: req.body.text,
        dateCreated: new Date().toISOString(),
      };
      await addComment(req.params.id, comment);
      await TasksDataTouch(req.params.id);
      await recordTaskUpdate(req.params.id, userSession.userId, "New comment");
      return res.status(201).send(comment);
    });

    fastify.delete<{ Params: { id: string; commentId: string } }>(
      "/:id/comments/:commentId",
      async (req, res) => {
        const userSession = await AuthGetUserSession(req);
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const task = await getVisibleTask(req.params.id, userSession);
        if (!task)
          return res.status(404).send({ error: "Task Not Found" });
        const guard = await projectMutationError(
          task.projectId,
          userSession,
          "comment",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        const comment = await getComment(req.params.commentId, req.params.id);
        if (!comment)
          return res.status(404).send({ error: "Comment Not Found" });
        if (comment.userId !== userSession.userId && userSession.role !== "admin") {
          return res.status(403).send({ error: "Access Denied" });
        }
        await deleteComment(req.params.commentId);
        await TasksDataTouch(req.params.id);
        await recordTaskUpdate(
          req.params.id,
          userSession.userId,
          "Comment deleted",
        );
        return res.status(201).send({});
      },
    );

    interface PutComment extends RequestGenericInterface {
      Params: { id: string; commentId: string };
      Body: { text: string };
    }
    fastify.put<PutComment>("/:id/comments/:commentId", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task)
        return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "comment",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      const comment = await getComment(req.params.commentId, req.params.id);
      if (!comment)
        return res.status(404).send({ error: "Comment Not Found" });
      if (comment.userId !== userSession.userId && userSession.role !== "admin") {
        return res.status(403).send({ error: "Access Denied" });
      }
      if (!req.body.text)
        return res.status(400).send({ error: "Missing: text" });
      await updateComment(req.params.commentId, req.body.text);
      await TasksDataTouch(req.params.id);
      await recordTaskUpdate(
        req.params.id,
        userSession.userId,
        "Comment updated",
      );
      const updated = await getComment(req.params.commentId, req.params.id);
      return res.status(200).send(updated);
    });

    // ==================== ASSIGNEES ====================
    interface PostAssignee extends RequestGenericInterface {
      Params: { id: string };
      Body: { userId: string };
    }
    fastify.post<PostAssignee>("/:id/assignees", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "update",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      if (!req.body?.userId)
        return res.status(400).send({ error: "Missing: userId" });
      if (!(await UsersDataGet(req.body.userId))) {
        return res
          .status(400)
          .send({ error: "Invalid: userId (unknown user)" });
      }
      await addAssignee(req.params.id, req.body.userId);
      await TasksDataTouch(req.params.id);
      await recordTaskUpdate(
        req.params.id,
        userSession.userId,
        "Assignees updated",
      );
      return res.status(201).send({});
    });

    fastify.delete<{ Params: { id: string; userId: string } }>(
      "/:id/assignees/:userId",
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const userSession = await AuthGetUserSession(req);
        const task = await getVisibleTask(req.params.id, userSession);
        if (!task) return res.status(404).send({ error: "Task Not Found" });
        const guard = await projectMutationError(
          task.projectId,
          userSession,
          "update",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        await removeAssignee(req.params.id, req.params.userId);
        await TasksDataTouch(req.params.id);
        await recordTaskUpdate(
          req.params.id,
          userSession.userId,
          "Assignees updated",
        );
        return res.status(201).send({});
      },
    );

    // ==================== LABELS ====================
    interface PostLabel extends RequestGenericInterface {
      Params: { id: string };
      Body: { labels: string[] };
    }
    fastify.post<PostLabel>("/:id/labels", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "update",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      let labels: string[];
      try {
        labels = validateLabelList(req.body.labels);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      await replaceLabels(req.params.id, labels);
      await TasksDataTouch(req.params.id);
      await recordTaskUpdate(
        req.params.id,
        userSession.userId,
        "Labels updated",
      );
      return res.status(201).send({});
    });

    interface PatchLabel extends RequestGenericInterface {
      Params: { id: string };
      Body: { add?: string[]; remove?: string[]; quiet?: boolean };
    }
    fastify.patch<PatchLabel>("/:id/labels", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "update",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      const body = req.body || ({} as PatchLabel["Body"]);
      let add: string[];
      let remove: string[];
      try {
        add = validateLabelList(body.add === undefined ? [] : body.add, "add");
        remove = validateLabelList(
          body.remove === undefined ? [] : body.remove,
          "remove",
        );
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      if (body.quiet !== undefined && typeof body.quiet !== "boolean") {
        return res
          .status(400)
          .send({ error: "Invalid: quiet (must be a boolean)" });
      }
      const result = await MutateTaskLabels(req.params.id, add, remove);
      if (result.changed) {
        await TasksDataTouch(req.params.id);
        // Quiet mode is for machine-managed labels (agent run state, model
        // provenance): the same permission applies, but the change creates
        // no "Labels updated" feed entry and no assignee push notification
        if (!body.quiet) {
          await recordTaskUpdate(
            req.params.id,
            userSession.userId,
            "Labels updated",
          );
        }
      }
      return res.status(200).send(result);
    });

    // ==================== DEPENDENCIES ====================
    interface PostDependencies extends RequestGenericInterface {
      Params: { id: string };
      Body: { dependencies: string[] };
    }
    fastify.post<PostDependencies>("/:id/dependencies", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const task = await getVisibleTask(req.params.id, userSession);
      if (!task) return res.status(404).send({ error: "Task Not Found" });
      const guard = await projectMutationError(
        task.projectId,
        userSession,
        "update",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      const validation = await validateDependencies(
        task,
        req.body?.dependencies,
        userSession,
      );
      if (validation.errorStatus) {
        return res
          .status(validation.errorStatus)
          .send({ error: validation.errorMessage });
      }
      await replaceDependencies(req.params.id, validation.ids);
      await TasksDataTouch(req.params.id);
      await recordTaskUpdate(
        req.params.id,
        userSession.userId,
        "Dependencies updated",
      );
      return res.status(201).send({});
    });

    // ==================== ATTACHMENTS ====================
    interface PostTaskAttachment extends RequestGenericInterface {
      Params: { id: string };
    }
    fastify.post<PostTaskAttachment>(
      "/:id/attachments",
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const userSession = await AuthGetUserSession(req);
        const task = await getVisibleTask(req.params.id, userSession);
        if (!task) {
          return res.status(404).send({ error: "Task Not Found" });
        }
        const guard = await projectMutationError(
          task.projectId,
          userSession,
          "update",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }

        const data = await req.file({ throwFileSizeLimit: false });
        if (!data) {
          return res.status(400).send({ error: "No file uploaded" });
        }

        const attachmentDir = path.join(this.dataDir, "attachments", "tasks");
        await fs.ensureDir(attachmentDir);

        const attachmentId = uuidv4();
        const ext = path.extname(data.filename);
        const savedFileName = attachmentId + ext;
        const filePath = path.join(attachmentDir, savedFileName);

        const writeStream = fs.createWriteStream(filePath);
        try {
          await new Promise<void>((resolve, reject) => {
            data.file.on("error", reject);
            data.file.pipe(writeStream);
            writeStream.on("finish", () => resolve());
            writeStream.on("error", reject);
          });
        } catch {
          await fs.remove(filePath).catch(() => undefined);
          return res.status(400).send({ error: "Invalid file upload" });
        }
        // The configured file-size limit truncates the stream instead of
        // failing it: reject the partial file rather than registering it as
        // a complete attachment.
        if (data.file.truncated) {
          await fs.remove(filePath).catch(() => undefined);
          return res.status(413).send({ error: "File too large" });
        }

        await addTaskAttachment(
          req.params.id,
          data.filename,
          filePath,
          attachmentId,
        );
        await TasksDataTouch(req.params.id);
        await recordTaskUpdate(
          req.params.id,
          userSession.userId,
          "Attachment added",
        );

        return res.status(201).send({
          id: attachmentId,
          fileName: data.filename,
          dateCreated: new Date().toISOString(),
        });
      },
    );

    fastify.get<{
      Params: { id: string; attachmentId: string };
      Querystring: { inline?: string };
    }>("/:id/attachments/:attachmentId", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const attachment = await getTaskAttachment(req.params.attachmentId);
      if (!attachment) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (attachment.taskId !== req.params.id) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (!(await getVisibleTask(attachment.taskId, userSession))) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (!(await fs.pathExists(attachment.filePath))) {
        return res.status(404).send({ error: "File Not Found" });
      }

      const ext = path.extname(attachment.fileName).toLowerCase();
      // SVG can carry scripts: serving it inline would run them on the app
      // origin (stored XSS), so it is always served as a download
      if (req.query.inline === "true" && ext !== ".svg") {
        const mimeTypes: Record<string, string> = {
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".png": "image/png",
          ".gif": "image/gif",
          ".webp": "image/webp",
          ".bmp": "image/bmp",
          ".ico": "image/x-icon",
          ".avif": "image/avif",
          ".pdf": "application/pdf",
          // Audio (voice message recordings and other audio attachments)
          ".mp3": "audio/mpeg",
          ".wav": "audio/wav",
          ".ogg": "audio/ogg",
          ".oga": "audio/ogg",
          ".opus": "audio/opus",
          ".m4a": "audio/mp4",
          ".aac": "audio/aac",
          ".flac": "audio/flac",
          ".webm": "audio/webm",
        };
        res.type(mimeTypes[ext] || "application/octet-stream");
        res.header(
          "Content-Disposition",
          buildContentDisposition("inline", attachment.fileName),
        );
        // PDFs must not carry this header: a sandbox CSP (or iframe sandbox)
        // blocks the browser's built-in PDF viewer, so the file would never
        // render. The exact content type + nosniff keep it inert anyway.
        if (ext !== ".pdf") {
          // Defense-in-depth: inert even if a listed type turns out active
          res.header("Content-Security-Policy", "sandbox");
        }
        res.header("X-Content-Type-Options", "nosniff");
      } else {
        res.type("application/octet-stream");
        res.header(
          "Content-Disposition",
          buildContentDisposition("attachment", attachment.fileName),
        );
      }

      const stream = fs.createReadStream(attachment.filePath);
      return res.send(stream);
    });

    fastify.delete<{ Params: { id: string; attachmentId: string } }>(
      "/:id/attachments/:attachmentId",
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const userSession = await AuthGetUserSession(req);
        const attachment = await getTaskAttachment(req.params.attachmentId);
        if (!attachment) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        if (attachment.taskId !== req.params.id) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        const visibleTask = await getVisibleTask(attachment.taskId, userSession);
        if (!visibleTask) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        const guard = await projectMutationError(
          visibleTask.projectId,
          userSession,
          "update",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        if (await fs.pathExists(attachment.filePath)) {
          await fs.remove(attachment.filePath);
        }
        await deleteTaskAttachment(req.params.attachmentId);
        await TasksDataTouch(attachment.taskId);
        await recordTaskUpdate(
          attachment.taskId,
          userSession.userId,
          "Attachment deleted",
        );
        return res.status(201).send({});
      },
    );
  }
}
