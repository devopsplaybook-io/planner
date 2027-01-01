import { FastifyInstance, RequestGenericInterface } from "fastify";
import {
  PROJECT_PERMISSIONS,
  Project,
  ProjectUserAccess,
  normalizeUserAccess,
} from "../model/Project";
import { AuthGetUserSession, AuthMustBeAdmin } from "../users/Auth";
import {
  StatusCatalogEntry,
  StatusesCatalogGet,
} from "../statuses/StatusesData";
import { isProjectVisibility, isProjectVisible } from "./ProjectVisibility";
import {
  ProjectsDataAdd,
  ProjectsDataClearInvalidTemplateStatuses,
  ProjectsDataDelete,
  ProjectsDataGet,
  ProjectsDataList,
  ProjectsDataResetRemovedStatuses,
  ProjectsDataUpdate,
  ProjectsDataUpdateName,
  ProjectsDataCountOpenTasks,
} from "./ProjectsData";
import { DbUtilsTransaction } from "../utils/DbUtils";
import {
  cascadeRenameName,
  displayName,
  isDescendantName,
  isNameTakenIn,
  normalizeName,
} from "./ProjectHierarchy";
import { TaskTemplatesListIdsByProject } from "../tasktemplates/TaskTemplatesData";
import { TaskTemplatesSchedulerRefresh } from "../tasktemplates/TaskTemplatesScheduler";

export function validateProjectStatusSelection(
  statuses: string[],
  catalog: StatusCatalogEntry[],
): string | null {
  if (!Array.isArray(statuses) || statuses.length < 2) {
    return "At least 2 statuses are required";
  }
  if (statuses.some((s) => typeof s !== "string" || !s.trim())) {
    return "All statuses must be non-empty strings";
  }
  if (new Set(statuses).size !== statuses.length) {
    return "Duplicate statuses are not allowed";
  }
  if (!statuses.includes("Done")) {
    return '"Done" must be included';
  }
  const catalogNames = catalog.map((s) => s.name);
  const unknown = statuses.filter((s) => !catalogNames.includes(s));
  if (unknown.length > 0) {
    return `Unknown statuses: ${unknown.join(", ")}`;
  }
  return null;
}

export function normalizeStatusSelection(
  statuses: string[],
  catalog: StatusCatalogEntry[],
): string[] {
  return catalog
    .filter((s) => statuses.includes(s.name))
    .map((s) => s.name);
}

/**
 * Validates the userAccess list as written by an admin: the legacy
 * string-array form and object entries without a permission are fine
 * (normalized to "all" afterwards), but an object entry carrying a
 * permission outside the four levels is rejected so a typo cannot silently
 * grant elevated rights. Returns the error message, null when valid.
 */
export function validateUserAccessWrite(raw: unknown): string | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const permission = (entry as { permission?: unknown }).permission;
    if (
      permission !== undefined &&
      !PROJECT_PERMISSIONS.includes(permission as never)
    ) {
      return `Invalid: userAccess (unknown permission '${String(permission)}')`;
    }
  }
  return null;
}

export class ProjectsRoutes {
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== LIST ====================
    fastify.get("/", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      // Admins bypass visibility and manage every project; other users only
      // see public projects and restricted projects they are a member of.
      const projects = await ProjectsDataList(
        userSession.role === "admin" ? undefined : userSession.userId,
      );
      return res.status(200).send(projects.map((p) => p.toTransportJson()));
    });

    // ==================== GET BY ID ====================
    fastify.get<{ Params: { id: string } }>("/:id", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const project = await ProjectsDataGet(req.params.id);
      if (!project || !isProjectVisible(project, userSession)) {
        return res.status(404).send({ error: "Project Not Found" });
      }
      return res.status(200).send(project.toTransportJson());
    });

    // ==================== CREATE ====================
    interface PostProject extends RequestGenericInterface {
      Body: {
        name: string;
        description?: string;
        statuses?: string[];
        visibility?: string;
        userAccess?: Array<string | { userId: string; permission?: string }>;
      };
    }
    fastify.post<PostProject>("/", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }
      const name = normalizeName(req.body?.name || "");
      if (!name) {
        return res.status(400).send({ error: "Missing: Name" });
      }
      if (
        req.body.visibility !== undefined &&
        !isProjectVisibility(req.body.visibility)
      ) {
        return res.status(400).send({ error: "Invalid visibility" });
      }
      const userAccessError = validateUserAccessWrite(req.body.userAccess);
      if (userAccessError) {
        return res.status(400).send({ error: userAccessError });
      }
      const existingProjects = await ProjectsDataList();
      if (isNameTakenIn(existingProjects, name)) {
        return res.status(400).send({
          error: `A project named "${displayName(name)}" already exists`,
        });
      }
      const project = new Project();
      project.name = name;
      project.description = req.body.description || "";
      if (req.body.visibility) {
        project.visibility = req.body.visibility;
      }
      if (req.body.userAccess) {
        project.userAccess = normalizeUserAccess(req.body.userAccess);
      }
      if (req.body.statuses) {
        const catalog = await StatusesCatalogGet();
        const statusError = validateProjectStatusSelection(
          req.body.statuses,
          catalog,
        );
        if (statusError) {
          return res.status(400).send({ error: statusError });
        }
        project.statuses = normalizeStatusSelection(req.body.statuses, catalog);
      }
      await ProjectsDataAdd(project);
      return res.status(201).send(project.toTransportJson());
    });

    // ==================== UPDATE ====================
    interface PutProject extends RequestGenericInterface {
      Params: { id: string };
      Body: {
        name?: string;
        description?: string;
        statuses?: string[];
        visibility?: string;
        userAccess?: Array<string | { userId: string; permission?: string }>;
        archived?: boolean;
        cascadeRename?: boolean;
      };
    }
    fastify.put<PutProject>("/:id", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }
      const project = await ProjectsDataGet(req.params.id);
      if (!project) {
        return res.status(404).send({ error: "Project Not Found" });
      }
      // Archived projects are frozen: only the archived flag itself may
      // change (un-archiving). Every other edit is rejected.
      const hasMetadataChanges =
        req.body.name !== undefined ||
        req.body.description !== undefined ||
        req.body.statuses !== undefined ||
        req.body.visibility !== undefined ||
        req.body.userAccess !== undefined;
      if (project.archived && hasMetadataChanges) {
        return res
          .status(400)
          .send({ error: "Archived projects cannot be updated" });
      }
      if (
        req.body.visibility !== undefined &&
        !isProjectVisibility(req.body.visibility)
      ) {
        return res.status(400).send({ error: "Invalid visibility" });
      }
      if (
        req.body.cascadeRename !== undefined &&
        typeof req.body.cascadeRename !== "boolean"
      ) {
        return res
          .status(400)
          .send({ error: "Invalid: cascadeRename (must be a boolean)" });
      }
      if (req.body.archived === true && !project.archived) {
        const openTasks = await ProjectsDataCountOpenTasks(project.id);
        if (openTasks > 0) {
          return res.status(400).send({
            error: `Cannot archive: ${openTasks} task(s) are not Done`,
          });
        }
        project.archived = true;
      } else if (req.body.archived === false) {
        project.archived = false;
      }
      const oldName = normalizeName(project.name);
      let newName = oldName;
      let descendants: Project[] = [];
      if (req.body.name !== undefined) {
        newName = normalizeName(req.body.name || "");
        if (!newName) {
          return res.status(400).send({ error: "Missing: Name" });
        }
        const allProjects = await ProjectsDataList();
        if (isNameTakenIn(allProjects, newName, project.id)) {
          return res.status(400).send({
            error: `A project named "${displayName(newName)}" already exists`,
          });
        }
        descendants = allProjects.filter(
          (p) =>
            p.id !== project.id &&
            isDescendantName(normalizeName(p.name), oldName),
        );
      }
      const nameChanged = newName !== oldName;
      if (
        nameChanged &&
        req.body.cascadeRename === true &&
        descendants.length > 0
      ) {
        const archived = descendants.filter((d) => d.archived);
        if (archived.length > 0) {
          const names = archived.map((d) => displayName(d.name)).join(", ");
          return res.status(400).send({
            error:
              archived.length === 1
                ? `Cannot rename: ${names} is archived — unarchive it first`
                : `Cannot rename: ${names} are archived — unarchive them first`,
          });
        }
      }
      project.name = newName;
      if (req.body.description !== undefined) {
        project.description = req.body.description;
      }
      let statusesChanged = false;
      if (req.body.statuses) {
        const catalog = await StatusesCatalogGet();
        const statusError = validateProjectStatusSelection(
          req.body.statuses,
          catalog,
        );
        if (statusError) {
          return res.status(400).send({ error: statusError });
        }
        project.statuses = normalizeStatusSelection(req.body.statuses, catalog);
        statusesChanged = true;
      }
      if (req.body.visibility) {
        project.visibility = req.body.visibility;
      }
      let replaceUserAccess: ProjectUserAccess[] | undefined;
      if (req.body.userAccess) {
        const userAccessError = validateUserAccessWrite(req.body.userAccess);
        if (userAccessError) {
          return res.status(400).send({ error: userAccessError });
        }
        replaceUserAccess = normalizeUserAccess(req.body.userAccess);
        project.userAccess = replaceUserAccess;
      }
      await DbUtilsTransaction(async () => {
        await ProjectsDataUpdate(project, replaceUserAccess);
        if (nameChanged && req.body.cascadeRename === true) {
          for (const child of descendants) {
            await ProjectsDataUpdateName(
              child.id,
              cascadeRenameName(oldName, newName, child.name),
            );
          }
        }
        if (statusesChanged) {
          await ProjectsDataResetRemovedStatuses(
            project.id,
            project.statuses,
          );
          await ProjectsDataClearInvalidTemplateStatuses(
            project.id,
            project.statuses,
          );
        }
      });
      return res.status(201).send(project.toTransportJson());
    });

    // ==================== DELETE ====================
    fastify.delete<{
      Params: { id: string };
      Querystring: { moveTasksTo?: string };
    }>("/:id", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }
      const project = await ProjectsDataGet(req.params.id);
      if (!project) {
        return res.status(404).send({ error: "Project Not Found" });
      }
      if (project.isDefault) {
        return res.status(400).send({ error: "Cannot delete default project" });
      }
      const allProjects = await ProjectsDataList();
      const projectName = normalizeName(project.name);
      if (
        allProjects.some(
          (p) =>
            p.id !== project.id &&
            isDescendantName(normalizeName(p.name), projectName),
        )
      ) {
        return res
          .status(400)
          .send({ error: "Cannot delete: delete or move the sub-projects first" });
      }
      // Optional reassignment: the project's tasks move to another project
      // instead of being deleted with it (tasks cannot land in an archived
      // project and the destination must be another existing project).
      const moveTasksToId = req.query.moveTasksTo?.trim();
      let moveTasksTo: Project = null;
      if (moveTasksToId) {
        if (moveTasksToId === project.id) {
          return res
            .status(400)
            .send({ error: "Cannot move tasks to the deleted project" });
        }
        moveTasksTo = await ProjectsDataGet(moveTasksToId);
        if (!moveTasksTo) {
          return res.status(404).send({ error: "Project Not Found" });
        }
        if (moveTasksTo.archived) {
          return res
            .status(400)
            .send({ error: "Cannot move tasks to an archived project" });
        }
      }
      const templateIds = await TaskTemplatesListIdsByProject(req.params.id);
      const tasksMoved = await ProjectsDataDelete(
        req.params.id,
        moveTasksTo,
      );
      // The templates (and their cron jobs) are gone with the project
      for (const templateId of templateIds) {
        TaskTemplatesSchedulerRefresh(templateId);
      }
      return res.status(201).send({ tasksMoved });
    });
  }
}
