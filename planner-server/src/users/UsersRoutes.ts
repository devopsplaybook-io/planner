import { FastifyInstance, RequestGenericInterface } from "fastify";
import { User } from "../model/User";
import { ApiKey } from "../model/ApiKey";
import {
  AuthGenerateJWT,
  AuthGetInteractiveSession,
  AuthGetUserSession,
  AuthInvalidateUserCache,
  AuthMustBeAdmin,
  AuthMustBeAdminInteractive,
  AuthMustBeInteractive,
} from "./Auth";
import {
  UserPasswordCheckPassword,
  UserPasswordCompareDummy,
  UserPasswordSetPassword,
  UserPasswordValidate,
} from "./UserPassword";
import {
  UsersDataAdminUpdate,
  UsersDataBootstrapFirstAdmin,
  UsersDataDeleteWithGuard,
  UsersDataGet,
  UsersDataGetByName,
  UsersDataList,
  UsersDataUpdatePassword,
} from "./UsersData";
import {
  LOGIN_MAX_FAILURES,
  LOGIN_MAX_FAILURES_PER_IP,
  PASSWORD_CHANGE_MAX_FAILURES,
  LoginRateLimiterCreate,
} from "./LoginRateLimiter";
import { DbUtilsIsUniqueViolation } from "../utils/DbUtils";
import {
  ApiKeysDataAdd,
  ApiKeysDataDeleteByUserId,
  ApiKeysDataGetByKey,
  ApiKeysDataGetByUserId,
  ApiKeysDataList,
} from "./ApiKeysData";
import { buildTasksIcs, CalendarFeedEntry } from "./CalendarFeed";
import { ProjectsDataList } from "../projects/ProjectsData";
import { TasksDataList, TaskListFilters } from "../tasks/TasksData";

/** Done tasks stay in the feed for this long after their last update. */
const CALENDAR_DONE_WINDOW_DAYS = 30;
/**
 * The calendar feed keeps only the tasks with the nearest due dates; large
 * accounts receive a truncated feed instead of an unbounded response.
 */
export const CALENDAR_ICS_MAX_EVENTS = 1000;

/**
 * Failed-login limiters. Deliberately not global rate limits so legitimate
 * session refreshes (and API-key clients) are never throttled. The per-name
 * limiter slows guessing of one account, the per-IP limiter caps the total
 * guessing volume from a client regardless of the names it tries.
 */
const loginRateLimiter = LoginRateLimiterCreate(LOGIN_MAX_FAILURES);
const loginIpLimiter = LoginRateLimiterCreate(LOGIN_MAX_FAILURES_PER_IP);
const passwordIpLimiter = LoginRateLimiterCreate(PASSWORD_CHANGE_MAX_FAILURES);
const passwordUserLimiter = LoginRateLimiterCreate(
  PASSWORD_CHANGE_MAX_FAILURES,
);

export class UsersRoutes {
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    // ==================== SESSION (Login) ====================
    interface PostSession extends RequestGenericInterface {
      Body: { name: string; password: string };
    }
    fastify.post<PostSession>("/session", async (req, res) => {
      // From an interactive (JWT) session only: a long-lived API key must
      // never be exchanged for a fresh token.
      const session = await AuthGetInteractiveSession(req);
      if (session) {
        const user = await UsersDataGet(session.userId);
        if (!user) {
          return res.status(403).send({ error: "Authentication Failed" });
        }
        return res.status(201).send({
          success: true,
          token: await AuthGenerateJWT(user, session.sessionStartedAt),
          user: user.toTransportJson(),
        });
      }

      // From User/Pass
      if (typeof req.body?.name !== "string" || req.body.name.trim() === "") {
        return res.status(400).send({ error: "Missing: Name" });
      }
      if (typeof req.body?.password !== "string" || req.body.password === "") {
        return res.status(400).send({ error: "Missing: Password" });
      }
      const limiterKey = `${req.ip}|${req.body.name}`;
      const ipLimiterKey = `ip:${req.ip}`;
      const retryAfter = Math.max(
        loginRateLimiter.retryAfterSeconds(limiterKey),
        loginIpLimiter.retryAfterSeconds(ipLimiterKey),
      );
      if (retryAfter > 0) {
        res.header("Retry-After", String(retryAfter));
        return res.status(429).send({ error: "Too Many Attempts" });
      }
      const user = await UsersDataGetByName(req.body.name);
      if (!user) {
        // Same bcrypt work as a wrong password: a miss must not be
        // distinguishable from a hit by response timing.
        await UserPasswordCompareDummy(req.body.password);
        loginRateLimiter.registerFailure(limiterKey);
        loginIpLimiter.registerFailure(ipLimiterKey);
        return res.status(403).send({ error: "Authentication Failed" });
      }
      if (await UserPasswordCheckPassword(user, req.body.password)) {
        loginRateLimiter.reset(limiterKey);
        return res.status(201).send({
          success: true,
          token: await AuthGenerateJWT(user),
          user: user.toTransportJson(),
        });
      }
      loginRateLimiter.registerFailure(limiterKey);
      loginIpLimiter.registerFailure(ipLimiterKey);
      return res.status(403).send({ error: "Authentication Failed" });
    });

    // ==================== CURRENT USER ====================
    // Identity of the caller from either credential (interactive JWT or API
    // key). Read-only on purpose: unlike POST /session it never mints a
    // token, so API-key clients (agents, scripts) can learn who they are
    // without a long-lived key being exchanged for an interactive session.
    fastify.get("/me", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      return res.status(200).send({
        user: {
          id: userSession.userId,
          name: userSession.userName,
          role: userSession.role,
        },
      });
    });

    // ==================== LIST USERS (Admin only) ====================
    fastify.get("/", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }
      const users = await UsersDataList();
      const apiKeys = await ApiKeysDataList();
      const keyByUser = new Map(apiKeys.map((key) => [key.userId, key]));
      return res.status(200).send(
        users.map((u) => {
          const apiKey = keyByUser.get(u.id);
          return {
            ...u.toTransportJson(),
            apiKey: apiKey
              ? {
                  keyPrefix: apiKey.keyPrefix,
                  expiresAt: apiKey.expiresAt,
                  dateCreated: apiKey.dateCreated,
                }
              : null,
          };
        }),
      );
    });

    // ==================== USER PICKER (Authenticated users) ====================
    fastify.get("/picker", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const users = await UsersDataList();
      return res
        .status(200)
        .send(users.map((u) => ({ id: u.id, name: u.name })));
    });

    // ==================== CREATE USER ====================
    interface PostUser extends RequestGenericInterface {
      Body: { name: string; password: string; role?: string };
    }
    fastify.post<PostUser>("/", async (req, res) => {
      const initialized = (await UsersDataList()).length > 0;

      if (initialized) {
        try {
          await AuthMustBeAdmin(req, res);
        } catch {
          return;
        }
      }

      if (typeof req.body?.name !== "string" || req.body.name.trim() === "") {
        return res.status(400).send({ error: "Missing: Name" });
      }
      if (typeof req.body?.password !== "string" || req.body.password === "") {
        return res.status(400).send({ error: "Missing: Password" });
      }
      if (
        req.body.role !== undefined &&
        req.body.role !== "admin" &&
        req.body.role !== "user"
      ) {
        return res.status(400).send({ error: "Invalid: role" });
      }
      const passwordError = UserPasswordValidate(req.body.password);
      if (passwordError) {
        return res.status(400).send({ error: passwordError });
      }

      const newUser = new User();
      newUser.name = req.body.name;
      newUser.role = initialized
        ? req.body.role === "admin"
          ? "admin"
          : "user"
        : "admin";
      await UserPasswordSetPassword(newUser, req.body.password);
      try {
        const result = await UsersDataBootstrapFirstAdmin(
          newUser,
          initialized,
        );
        if (result === "already_initialized") {
          return res.status(409).send({ error: "Already Initialized" });
        }
        if (result === "duplicate_name") {
          return res.status(409).send({ error: "Username Already Exists" });
        }
      } catch (error) {
        // The unique index settles the race between the check above and the
        // insert (including the concurrent first-user bootstrap)
        if (DbUtilsIsUniqueViolation(error)) {
          return res.status(409).send({ error: "Username Already Exists" });
        }
        throw error;
      }
      return res.status(201).send({ user: newUser.toTransportJson() });
    });

    // ==================== CHANGE OWN PASSWORD ====================
    interface PutOwnPassword extends RequestGenericInterface {
      Body: { password: string; passwordOld: string };
    }
    fastify.put<PutOwnPassword>("/password", async (req, res) => {
      const session = await AuthMustBeInteractive(req, res);
      if (!session) {
        return;
      }
      if (
        typeof req.body?.passwordOld !== "string" ||
        req.body.passwordOld === ""
      ) {
        return res.status(400).send({ error: "Missing: Old Password" });
      }
      if (typeof req.body?.password !== "string" || req.body.password === "") {
        return res.status(400).send({ error: "Missing: Password" });
      }
      const passwordError = UserPasswordValidate(req.body.password);
      if (passwordError) {
        return res.status(400).send({ error: passwordError });
      }
      const userLimiterKey = `user:${session.userId}`;
      const ipLimiterKey = `ip:${req.ip}`;
      const retryAfter = Math.max(
        passwordUserLimiter.retryAfterSeconds(userLimiterKey),
        passwordIpLimiter.retryAfterSeconds(ipLimiterKey),
      );
      if (retryAfter > 0) {
        res.header("Retry-After", String(retryAfter));
        return res.status(429).send({ error: "Too Many Attempts" });
      }
      const user = await UsersDataGet(session.userId);
      if (!user) {
        return res.status(401).send({ error: "Access Denied" });
      }
      if (!(await UserPasswordCheckPassword(user, req.body.passwordOld))) {
        passwordUserLimiter.registerFailure(userLimiterKey);
        passwordIpLimiter.registerFailure(ipLimiterKey);
        return res.status(403).send({ error: "Old Password Wrong" });
      }
      passwordUserLimiter.reset(userLimiterKey);
      passwordIpLimiter.reset(ipLimiterKey);
      await UserPasswordSetPassword(user, req.body.password);
      // Revokes every session of the user, including the current one
      await UsersDataUpdatePassword(user);
      AuthInvalidateUserCache(user.id);
      return res.status(201).send({});
    });

    // ==================== ADMIN: UPDATE USER ====================
    interface PutUser extends RequestGenericInterface {
      Params: { id: string };
      Body: { role?: string; password?: string };
    }
    fastify.put<PutUser>("/:id", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }

      if (!req.body) {
        return res.status(400).send({ error: "Missing: body" });
      }
      if (
        req.body.role !== undefined &&
        req.body.role !== "admin" &&
        req.body.role !== "user"
      ) {
        return res.status(400).send({ error: "Invalid: role" });
      }
      if (req.body.password !== undefined) {
        const passwordError = UserPasswordValidate(req.body.password);
        if (passwordError) {
          return res.status(400).send({ error: passwordError });
        }
      }

      const user = await UsersDataGet(req.params.id);
      if (!user) {
        return res.status(404).send({ error: "User Not Found" });
      }
      const roleChanged =
        req.body.role !== undefined && req.body.role !== user.role;
      const passwordGiven = req.body.password !== undefined;
      if (passwordGiven) {
        await UserPasswordSetPassword(user, req.body.password as string);
      }

      const result = await UsersDataAdminUpdate(user.id, {
        role: roleChanged ? (req.body.role as "admin" | "user") : undefined,
        passwordEncrypted: passwordGiven ? user.passwordEncrypted : undefined,
      });
      if (result.status === "not_found") {
        return res.status(404).send({ error: "User Not Found" });
      }
      if (result.status === "last_admin") {
        return res
          .status(400)
          .send({ error: "At least 1 admin must be defined" });
      }
      AuthInvalidateUserCache(user.id);
      return res.status(201).send({ user: result.user.toTransportJson() });
    });

    // ==================== ADMIN: DELETE USER ====================
    interface DeleteUser extends RequestGenericInterface {
      Params: { id: string };
    }
    fastify.delete<DeleteUser>("/:id", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }

      const userSession = await AuthGetUserSession(req);
      if (userSession.userId === req.params.id) {
        return res.status(400).send({ error: "Cannot Delete Yourself" });
      }

      const result = await UsersDataDeleteWithGuard(req.params.id);
      if (result === "not_found") {
        return res.status(404).send({ error: "User Not Found" });
      }
      if (result === "last_admin") {
        return res
          .status(400)
          .send({ error: "At least 1 admin must be defined" });
      }
      AuthInvalidateUserCache(req.params.id);
      return res.status(201).send({});
    });

    // ==================== API KEYS (Self) ====================
    fastify.get("/api-key", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const apiKey = await ApiKeysDataGetByUserId(userSession.userId);
      if (!apiKey) {
        return res.status(404).send({ error: "No API Key" });
      }
      return res.status(200).send(apiKey.toTransportJson());
    });

    interface PostApiKey extends RequestGenericInterface {
      Body: { expiresAt?: string };
    }
    fastify.post<PostApiKey>("/api-key", async (req, res) => {
      const session = await AuthMustBeInteractive(req, res);
      if (!session) {
        return;
      }
      const apiKey = new ApiKey();
      apiKey.userId = session.userId;
      const expiresAt = parseExpiresAt(req.body?.expiresAt);
      if (expiresAt === null) {
        return res.status(400).send({ error: "Invalid: expiresAt" });
      }
      apiKey.expiresAt = expiresAt;
      await ApiKeysDataAdd(apiKey);
      // Return the full key ONCE so the user can copy it
      return res.status(201).send({
        key: apiKey.key,
        keyPrefix: apiKey.keyPrefix,
        expiresAt: apiKey.expiresAt,
      });
    });

    fastify.delete("/api-key", async (req, res) => {
      const session = await AuthMustBeInteractive(req, res);
      if (!session) {
        return;
      }
      await ApiKeysDataDeleteByUserId(session.userId);
      return res.status(201).send({});
    });

    // ==================== CALENDAR FEED (ICS) ====================
    interface CalendarIcsQuery extends RequestGenericInterface {
      Querystring: { apiKey?: string };
    }
    fastify.get<CalendarIcsQuery>("/calendar.ics", async (req, res) => {
      // The feed carries private task data and may be authenticated by an API
      // key in the URL: never let proxies or browsers cache it.
      res.header("Cache-Control", "private, no-store");
      res.header("Pragma", "no-cache");
      let userId: string;
      let role: string;
      const userSession = await AuthGetUserSession(req);
      if (userSession.isAuthenticated) {
        userId = userSession.userId;
        role = userSession.role;
      } else {
        // Calendar clients cannot send custom headers, so this route also
        // accepts the API key as a query parameter. The fallback is scoped
        // to this route on purpose: a key in a URL leaks into logs and
        // history, and the key owner treats the feed URL as a secret.
        const apiKeyParam = req.query?.apiKey;
        if (!apiKeyParam) {
          return res.status(401).send({ error: "Access Denied" });
        }
        const keyRecord = await ApiKeysDataGetByKey(apiKeyParam);
        const user = keyRecord ? await UsersDataGet(keyRecord.userId) : null;
        if (!user) {
          return res.status(401).send({ error: "Access Denied" });
        }
        userId = user.id;
        role = user.role;
      }

      const filters: TaskListFilters = {
        doneSince: new Date(
          Date.now() - CALENDAR_DONE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString(),
        hasDueDate: true,
        limit: CALENDAR_ICS_MAX_EVENTS,
        orderBy: "dueDate",
      };
      // Admins see everything; other users only get tasks from projects
      // they can see (same enforcement as the task list endpoint).
      if (role !== "admin") {
        filters.visibleTo = { userId };
      }
      const tasks = await TasksDataList(
        filters,
        new Set(["id", "projectId", "title", "description", "status", "dueDate"]),
      );
      const projects = await ProjectsDataList();
      const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
      const entries: CalendarFeedEntry[] = tasks
        .filter((t) => t.dueDate)
        .map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          projectName: projectNameById.get(t.projectId),
          dueDate: t.dueDate,
        }));
      res.header("Content-Type", "text/calendar; charset=utf-8");
      return res.status(200).send(buildTasksIcs(entries, new Date()));
    });

    // ==================== API KEYS (Admin) ====================
    fastify.get<{ Params: { id: string } }>("/:id/api-key", async (req, res) => {
      try {
        await AuthMustBeAdmin(req, res);
      } catch {
        return;
      }
      const apiKey = await ApiKeysDataGetByUserId(req.params.id);
      if (!apiKey) {
        return res.status(404).send({ error: "No API Key" });
      }
      return res.status(200).send(apiKey.toTransportJson());
    });

    fastify.post<{ Params: { id: string }; Body: { expiresAt?: string } }>(
      "/:id/api-key",
      async (req, res) => {
        const session = await AuthMustBeAdminInteractive(req, res);
        if (!session) {
          return;
        }
        const user = await UsersDataGet(req.params.id);
        if (!user) {
          return res.status(404).send({ error: "User Not Found" });
        }
        const expiresAt = parseExpiresAt(req.body?.expiresAt);
        if (expiresAt === null) {
          return res.status(400).send({ error: "Invalid: expiresAt" });
        }
        const apiKey = new ApiKey();
        apiKey.userId = user.id;
        apiKey.expiresAt = expiresAt;
        await ApiKeysDataAdd(apiKey);
        // Return the full key ONCE so the admin can share it with the user
        return res.status(201).send({
          key: apiKey.key,
          keyPrefix: apiKey.keyPrefix,
          expiresAt: apiKey.expiresAt,
        });
      },
    );

    fastify.delete<{ Params: { id: string } }>("/:id/api-key", async (req, res) => {
      const session = await AuthMustBeAdminInteractive(req, res);
      if (!session) {
        return;
      }
      await ApiKeysDataDeleteByUserId(req.params.id);
      return res.status(201).send({});
    });
  }
}

/**
 * Normalizes an optional ISO 8601 expiry. Returns undefined when absent and
 * null when present but invalid (caller answers 400).
 */
function parseExpiresAt(value: unknown): string | undefined | null {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    return null;
  }
  const date = new Date(value);
  if (isNaN(date.getTime()) || date.getTime() <= Date.now()) {
    return null;
  }
  return date.toISOString();
}
