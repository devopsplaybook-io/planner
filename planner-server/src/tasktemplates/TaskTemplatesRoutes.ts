import { FastifyInstance, RequestGenericInterface } from "fastify";
import { v4 as uuidv4 } from "uuid";
import * as fs from "fs-extra";
import * as path from "path";
import * as cron from "node-cron";
import { buildContentDisposition } from "../utils/FileUtils";
import { ChecklistItem } from "../model/Task";
import { TaskTemplate } from "../model/TaskTemplate";
import { UserSession } from "../model/UserSession";
import { AuthGetUserSession, AuthMustBeAuthenticated } from "../users/Auth";
import { UsersDataGet } from "../users/UsersData";
import {
  hasProjectPermission,
  isProjectItemVisible,
  isProjectVisible,
  permissionDeniedMessage,
  projectMutationError,
} from "../projects/ProjectVisibility";
import { Project } from "../model/Project";
import { ProjectsDataGet } from "../projects/ProjectsData";
import { TaskTemplatesSchedulerRefresh } from "./TaskTemplatesScheduler";
import { createInstanceFromTemplate } from "./TaskTemplatesInstance";
import {
  TaskTemplatesAdd,
  TaskTemplatesDelete,
  TaskTemplatesGet,
  TaskTemplatesList,
  TaskTemplatesReplace,
  TaskTemplateListFilters,
  addTemplateComment,
  addTemplateAttachment,
  deleteTemplateAttachment,
  deleteTemplateComment,
  getTemplateAttachment,
  getTemplateComment,
  updateTemplateComment,
} from "./TaskTemplatesData";
import { validateAssigneeList } from "../tasks/TasksRoutes";
import {
  parseLimit,
  parseOffset,
  parseProjectIds,
  validateCommentText,
  validateLabelList,
  validateTaskChecklist,
  validateTaskDescription,
  validateTaskPriority,
  validateTaskTitle,
} from "../utils/Validation";
import { getInlineAttachmentMimeType } from "../utils/AttachmentMime";

/**
 * Validates an automation payload: a valid 5-field cron string (or null =
 * no schedule), the two boolean flags and an optional initial instance
 * status. Returns the normalized values or an error message. Pure so routes
 * can answer 400 without touching the database.
 */
interface ParsedAutomation {
  scheduleCron?: string | null;
  skipIfPreviousNotDone?: boolean;
  addDateToTitle?: boolean;
  instanceStatus?: string | null;
  error?: string;
}

export function parseAutomation(value: unknown): ParsedAutomation {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Invalid: automation (must be an object)" };
  }
  const raw = value as Record<string, unknown>;
  let scheduleCron: string | null | undefined;
  if (raw.scheduleCron !== undefined) {
    if (raw.scheduleCron === null || raw.scheduleCron === "") {
      scheduleCron = null;
    } else if (typeof raw.scheduleCron === "string") {
      if (!cron.validate(raw.scheduleCron)) {
        return {
          error:
            "Invalid: automation.scheduleCron (must be a valid cron expression)",
        };
      }
      scheduleCron = raw.scheduleCron;
    } else {
      return {
        error:
          "Invalid: automation.scheduleCron (must be a valid cron expression)",
      };
    }
  }
  if (
    raw.skipIfPreviousNotDone !== undefined &&
    typeof raw.skipIfPreviousNotDone !== "boolean"
  ) {
    return {
      error: "Invalid: automation.skipIfPreviousNotDone (must be a boolean)",
    };
  }
  if (raw.addDateToTitle !== undefined && typeof raw.addDateToTitle !== "boolean") {
    return { error: "Invalid: automation.addDateToTitle (must be a boolean)" };
  }
  let instanceStatus: string | null | undefined;
  if (raw.instanceStatus !== undefined) {
    if (raw.instanceStatus === null || raw.instanceStatus === "") {
      instanceStatus = null;
    } else if (typeof raw.instanceStatus === "string") {
      instanceStatus = raw.instanceStatus;
    } else {
      return {
        error:
          "Invalid: automation.instanceStatus (must be a status of the project)",
      };
    }
  }
  return {
    scheduleCron,
    skipIfPreviousNotDone: raw.skipIfPreviousNotDone as boolean | undefined,
    addDateToTitle: raw.addDateToTitle as boolean | undefined,
    instanceStatus,
  };
}


/**
 * Validates the editable template fields with the same limits tasks enforce.
 * On create the title is required; on update only provided fields are
 * validated. Returns the normalized values, throws on invalid input.
 */
function validateTemplateFields(
  body: {
    title?: string;
    description?: string;
    priority?: string;
    checklist?: { text: string; done: boolean }[];
  },
  isCreate = false,
): {
  title?: string;
  description?: string;
  priority?: string;
  checklist?: ChecklistItem[];
} {
  const fields: {
    title?: string;
    description?: string;
    priority?: string;
    checklist?: ChecklistItem[];
  } = {};
  if (isCreate || body.title !== undefined) {
    fields.title = validateTaskTitle(body.title);
  }
  if (body.description !== undefined) {
    fields.description = validateTaskDescription(body.description);
  }
  if (body.priority !== undefined) {
    fields.priority = validateTaskPriority(body.priority);
  }
  if (body.checklist !== undefined && body.checklist !== null) {
    fields.checklist = validateTaskChecklist(body.checklist);
  }
  return fields;
}

/**
 * Loads a template and returns null when it does not exist or sits in a
 * project the user cannot see (admins bypass). Both cases answer 404 so
 * restricted templates are not distinguishable from missing ones.
 */
async function getVisibleTemplate(
  id: string,
  userSession: UserSession,
): Promise<TaskTemplate> {
  const template = await TaskTemplatesGet(id);
  if (!template) {
    return null;
  }
  if (!(await isProjectItemVisible(template, userSession))) {
    return null;
  }
  return template;
}

export class TaskTemplatesRoutes {
  constructor(private dataDir: string = "/data") {}

  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== LIST ====================
    fastify.get<{
      Querystring: {
        projectId?: string;
        projectIds?: string;
        q?: string;
        limit?: string;
        offset?: string;
      };
    }>("/", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      let limit: number;
      let offset: number;
      let projectIds: string[] | undefined;
      try {
        limit = parseLimit(req.query.limit);
        offset = parseOffset(req.query.offset);
        projectIds = parseProjectIds(req.query.projectIds);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      const filters: TaskTemplateListFilters = {
        projectId: req.query.projectId,
        projectIds,
        q: req.query.q?.trim() || undefined,
        limit,
        offset,
      };
      if (userSession.role !== "admin") {
        filters.visibleTo = { userId: userSession.userId };
      }
      const templates = await TaskTemplatesList(filters);
      return res.status(200).send(templates.map((t) => t.toTransportJson()));
    });

    // ==================== GET BY ID ====================
    fastify.get<{ Params: { id: string } }>("/:id", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const template = await getVisibleTemplate(req.params.id, userSession);
      if (!template) {
        return res.status(404).send({ error: "Template Not Found" });
      }
      return res.status(200).send(template.toTransportJson());
    });

    // ==================== CREATE ====================
    interface PostTemplate extends RequestGenericInterface {
      Body: {
        projectId: string;
        title: string;
        description?: string;
        priority?: string;
        checklist?: { text: string; done: boolean }[];
        automation?: {
          scheduleCron?: string | null;
          skipIfPreviousNotDone?: boolean;
          addDateToTitle?: boolean;
          instanceStatus?: string | null;
        };
        assignees?: string[];
        labels?: string[];
      };
    }
    fastify.post<PostTemplate>("/", async (req, res) => {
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
      let createFields: ReturnType<typeof validateTemplateFields>;
      try {
        createFields = validateTemplateFields(req.body, true);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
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
      let automation: ParsedAutomation = {};
      if (req.body.automation !== undefined) {
        const parsed = parseAutomation(req.body.automation);
        if (parsed.error) {
          return res.status(400).send({ error: parsed.error });
        }
        if (
          parsed.instanceStatus &&
          !project.statuses.includes(parsed.instanceStatus)
        ) {
          return res.status(400).send({
            error:
              "Invalid: automation.instanceStatus (must be a status of the project)",
          });
        }
        automation = parsed;
      }
      let assigneeIds: string[] | undefined;
      if (req.body.assignees !== undefined) {
        try {
          assigneeIds = await validateAssigneeList(req.body.assignees);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      let labels: string[] | undefined;
      if (req.body.labels !== undefined) {
        try {
          labels = validateLabelList(req.body.labels);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      const template = new TaskTemplate();
      template.projectId = req.body.projectId;
      template.title = createFields.title;
      template.description = createFields.description ?? "";
      if (createFields.priority) template.priority = createFields.priority;
      if (createFields.checklist) template.checklist = createFields.checklist;
      if (automation.scheduleCron !== undefined)
        template.scheduleCron = automation.scheduleCron || undefined;
      if (automation.skipIfPreviousNotDone !== undefined)
        template.skipIfPreviousNotDone = automation.skipIfPreviousNotDone;
      if (automation.addDateToTitle !== undefined)
        template.addDateToTitle = automation.addDateToTitle;
      if (automation.instanceStatus !== undefined)
        template.instanceStatus = automation.instanceStatus || undefined;
      if (assigneeIds)
        template.assignees = assigneeIds.map((userId) => ({ userId }));
      if (labels) template.labels = labels;
      await TaskTemplatesAdd(template);
      TaskTemplatesSchedulerRefresh(template.id);
      return res.status(201).send(template.toTransportJson());
    });

    // ==================== UPDATE ====================
    interface PutTemplate extends RequestGenericInterface {
      Params: { id: string };
      Body: {
        projectId?: string;
        title?: string;
        description?: string;
        priority?: string;
        checklist?: { text: string; done: boolean }[];
        automation?: {
          scheduleCron?: string | null;
          skipIfPreviousNotDone?: boolean;
          addDateToTitle?: boolean;
          instanceStatus?: string | null;
        };
        assignees?: string[];
        labels?: string[];
      };
    }
    fastify.put<PutTemplate>("/:id", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const template = await getVisibleTemplate(req.params.id, userSession);
      if (!template) return res.status(404).send({ error: "Template Not Found" });
      // Source-project guard runs before anything is mutated: a user without
      // update permission on the source (or an archived source) cannot move
      // the template out of the project.
      const sourceGuard = await projectMutationError(
        template.projectId,
        userSession,
        "update",
      );
      if (sourceGuard) {
        return res.status(sourceGuard.status).send({ error: sourceGuard.error });
      }
      let fields: ReturnType<typeof validateTemplateFields>;
      try {
        fields = validateTemplateFields(req.body);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      const movingProject =
        !!req.body.projectId && req.body.projectId !== template.projectId;
      let targetProject: Project = null;
      if (movingProject) {
        targetProject = await ProjectsDataGet(req.body.projectId);
        if (!targetProject || !isProjectVisible(targetProject, userSession)) {
          return res.status(404).send({ error: "Project Not Found" });
        }
        if (targetProject.archived) {
          return res.status(400).send({ error: "Project is archived" });
        }
        if (!hasProjectPermission(targetProject, userSession, "update")) {
          return res
            .status(403)
            .send({ error: permissionDeniedMessage("update") });
        }
      }
      // Effective project resolved once for the instanceStatus checks
      const effectiveProject =
        targetProject ?? (await ProjectsDataGet(template.projectId));
      let automation: ParsedAutomation | undefined;
      if (req.body.automation !== undefined) {
        const parsed = parseAutomation(req.body.automation);
        if (parsed.error) {
          return res.status(400).send({ error: parsed.error });
        }
        if (
          parsed.instanceStatus &&
          !effectiveProject?.statuses.includes(parsed.instanceStatus)
        ) {
          return res.status(400).send({
            error:
              "Invalid: automation.instanceStatus (must be a status of the project)",
          });
        }
        automation = parsed;
      }
      let assigneeIds: string[] | undefined;
      if (req.body.assignees !== undefined) {
        try {
          assigneeIds = await validateAssigneeList(req.body.assignees);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      let labels: string[] | undefined;
      if (req.body.labels !== undefined) {
        try {
          labels = validateLabelList(req.body.labels);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
      }
      if (movingProject) template.projectId = req.body.projectId;
      if (fields.title !== undefined) template.title = fields.title;
      if (fields.description !== undefined) {
        template.description = fields.description;
      }
      if (fields.priority !== undefined) template.priority = fields.priority;
      if (fields.checklist !== undefined) template.checklist = fields.checklist;
      if (automation) {
        if (automation.scheduleCron !== undefined)
          template.scheduleCron = automation.scheduleCron || undefined;
        if (automation.skipIfPreviousNotDone !== undefined)
          template.skipIfPreviousNotDone = automation.skipIfPreviousNotDone;
        if (automation.addDateToTitle !== undefined)
          template.addDateToTitle = automation.addDateToTitle;
        if (automation.instanceStatus !== undefined)
          template.instanceStatus = automation.instanceStatus || undefined;
      }
      // Clear an initial status the (possibly new) project does not have:
      // instance creation would silently fall back to the project's first
      // status, so the stored value must not outlive its project
      if (
        template.instanceStatus &&
        !effectiveProject?.statuses.includes(template.instanceStatus)
      ) {
        template.instanceStatus = undefined;
      }
      if (assigneeIds)
        template.assignees = assigneeIds.map((userId) => ({ userId }));
      if (labels) template.labels = labels;
      await TaskTemplatesReplace(template, assigneeIds, labels);
      TaskTemplatesSchedulerRefresh(template.id);
      return res.status(201).send(template.toTransportJson());
    });

    // ==================== DELETE ====================
    fastify.delete<{ Params: { id: string } }>("/:id", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const template = await getVisibleTemplate(req.params.id, userSession);
      if (!template) return res.status(404).send({ error: "Template Not Found" });
      const guard = await projectMutationError(
        template.projectId,
        userSession,
        "all",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      await TaskTemplatesDelete(req.params.id);
      TaskTemplatesSchedulerRefresh(req.params.id);
      return res.status(201).send({});
    });

    // ==================== CREATE INSTANCE ====================
    fastify.post<{ Params: { id: string } }>(
      "/:id/create-instance",
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const userSession = await AuthGetUserSession(req);
        const template = await getVisibleTemplate(req.params.id, userSession);
        if (!template)
          return res.status(404).send({ error: "Template Not Found" });
        const project = await ProjectsDataGet(template.projectId);
        if (project?.archived) {
          return res.status(400).send({ error: "Project is archived" });
        }
        if (!hasProjectPermission(project, userSession, "update")) {
          return res
            .status(403)
            .send({ error: permissionDeniedMessage("update") });
        }
        const task = await createInstanceFromTemplate(template, project);
        return res.status(201).send(task.toTransportJson());
      },
    );

    // ==================== COMMENTS ====================
    interface PostTemplateComment extends RequestGenericInterface {
      Params: { id: string };
      Body: { text: string };
    }
    fastify.post<PostTemplateComment>("/:id/comments", async (req, res) => {
      try {
        await AuthMustBeAuthenticated(req, res);
      } catch {
        return;
      }
      const userSession = await AuthGetUserSession(req);
      const template = await getVisibleTemplate(req.params.id, userSession);
      if (!template) return res.status(404).send({ error: "Template Not Found" });
      const guard = await projectMutationError(
        template.projectId,
        userSession,
        "comment",
      );
      if (guard) {
        return res.status(guard.status).send({ error: guard.error });
      }
      let text: string;
      try {
        text = validateCommentText(req.body?.text);
      } catch (error) {
        return res.status(400).send({ error: (error as Error).message });
      }
      const user = await UsersDataGet(userSession.userId);
      const comment = {
        id: uuidv4(),
        userId: userSession.userId,
        userName: user?.name,
        text,
        dateCreated: new Date().toISOString(),
      };
      await addTemplateComment(req.params.id, comment);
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
        const template = await getVisibleTemplate(req.params.id, userSession);
        if (!template)
          return res.status(404).send({ error: "Template Not Found" });
        const guard = await projectMutationError(
          template.projectId,
          userSession,
          "comment",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        const comment = await getTemplateComment(req.params.commentId, req.params.id);
        if (!comment)
          return res.status(404).send({ error: "Comment Not Found" });
        if (
          comment.userId !== userSession.userId &&
          userSession.role !== "admin"
        ) {
          return res.status(403).send({ error: "Access Denied" });
        }
        await deleteTemplateComment(req.params.commentId);
        return res.status(201).send({});
      },
    );

    interface PutTemplateComment extends RequestGenericInterface {
      Params: { id: string; commentId: string };
      Body: { text: string };
    }
    fastify.put<PutTemplateComment>(
      "/:id/comments/:commentId",
      async (req, res) => {
        const userSession = await AuthGetUserSession(req);
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const template = await getVisibleTemplate(req.params.id, userSession);
        if (!template)
          return res.status(404).send({ error: "Template Not Found" });
        const guard = await projectMutationError(
          template.projectId,
          userSession,
          "comment",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        const comment = await getTemplateComment(req.params.commentId, req.params.id);
        if (!comment)
          return res.status(404).send({ error: "Comment Not Found" });
        if (
          comment.userId !== userSession.userId &&
          userSession.role !== "admin"
        ) {
          return res.status(403).send({ error: "Access Denied" });
        }
        let text: string;
        try {
          text = validateCommentText(req.body?.text);
        } catch (error) {
          return res.status(400).send({ error: (error as Error).message });
        }
        await updateTemplateComment(req.params.commentId, text);
        const updated = await getTemplateComment(req.params.commentId, req.params.id);
        return res.status(200).send(updated);
      },
    );

    // ==================== ATTACHMENTS ====================
    fastify.post<{ Params: { id: string } }>(
      "/:id/attachments",
      async (req, res) => {
        try {
          await AuthMustBeAuthenticated(req, res);
        } catch {
          return;
        }
        const userSession = await AuthGetUserSession(req);
        const template = await getVisibleTemplate(req.params.id, userSession);
        if (!template)
          return res.status(404).send({ error: "Template Not Found" });
        const guard = await projectMutationError(
          template.projectId,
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

        const attachmentDir = path.join(
          this.dataDir,
          "attachments",
          "task-templates",
        );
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
        if (data.file.truncated) {
          await fs.remove(filePath).catch(() => undefined);
          return res.status(413).send({ error: "File too large" });
        }

        await addTemplateAttachment(
          req.params.id,
          data.filename,
          filePath,
          attachmentId,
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
      const attachment = await getTemplateAttachment(req.params.attachmentId);
      if (!attachment) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (attachment.templateId !== req.params.id) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (!(await getVisibleTemplate(attachment.templateId, userSession))) {
        return res.status(404).send({ error: "Attachment Not Found" });
      }
      if (!(await fs.pathExists(attachment.filePath))) {
        return res.status(404).send({ error: "File Not Found" });
      }

      const ext = path.extname(attachment.fileName).toLowerCase();
      // SVG can carry scripts: serving it inline would run them on the app
      // origin (stored XSS), so it is always served as a download
      if (req.query.inline === "true" && ext !== ".svg") {
        res.type(getInlineAttachmentMimeType(ext));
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
        const attachment = await getTemplateAttachment(req.params.attachmentId);
        if (!attachment) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        if (attachment.templateId !== req.params.id) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        const visibleTemplate = await getVisibleTemplate(
          attachment.templateId,
          userSession,
        );
        if (!visibleTemplate) {
          return res.status(404).send({ error: "Attachment Not Found" });
        }
        const guard = await projectMutationError(
          visibleTemplate.projectId,
          userSession,
          "update",
        );
        if (guard) {
          return res.status(guard.status).send({ error: guard.error });
        }
        if (await fs.pathExists(attachment.filePath)) {
          await fs.remove(attachment.filePath);
        }
        await deleteTemplateAttachment(req.params.attachmentId);
        return res.status(201).send({});
      },
    );
  }
}
