import * as fs from "fs-extra";
import * as path from "path";
import * as cron from "node-cron";
import webpush from "web-push";
import { Config } from "../Config";
import { Task } from "../model/Task";
import { DbUtilsGetType, DbUtilsQuerySQL } from "../utils/DbUtils";
import { UsersDataGet, UsersDataList, UsersDataListNotificationDigestOptIn } from "../users/UsersData";
import {
  NotificationsDataDeleteSubscriptionByEndpoint,
  NotificationsDataListAssigneesByTaskIds,
  NotificationsDataListSubscriptions,
  NotificationsDataListSubscriptionsByUser,
  NotificationsDataListSubscriptionsByUsers,
  NotificationsDataListVisibleProjectIdsForUsers,
  NotificationsDataLogSent,
  NotificationsDataPruneLog,
  NotificationsDataReleaseSent,
  type PushSubscriptionRecord,
} from "./NotificationsData";
import { mapWithConcurrency } from "../utils/Concurrency";
import {
  NotificationsEndpointCheckForSend,
  NotificationsEndpointCreateSendAgent,
} from "./NotificationsEndpoint";

const logger = console;

export type NotificationKind = "day-before" | "day-of" | "overdue";

let config: Config;
let vapidPublicKey = "";
let vapidPrivateKey = "";

// Socket inactivity timeout handed to web-push, plus a hard wall-clock
// deadline so a stalled connection cannot delay a reminder run indefinitely.
const WEB_PUSH_SEND_TIMEOUT_MS = 10_000;
const WEB_PUSH_SEND_TOTAL_TIMEOUT_MS = 15_000;
// Refuses connections to non-public addresses at lookup time (anti-rebinding).
const pushSendAgent = NotificationsEndpointCreateSendAgent();

// Bounded reminder query: only overdue tasks due within this many days stay
// eligible, scans use keyset pages, and log rows older than the retention are
// pruned once per run.
export const REMINDER_OVERDUE_LOOKBACK_DAYS = 30;
export const REMINDER_PAGE_SIZE = 200;
export const REMINDER_MAX_PAGES = 100;
export const REMINDER_LOG_RETENTION_DAYS = 90;
// Bounded fan-out for push sends (per notification and per subscription).
export const NOTIFICATION_SEND_CONCURRENCY = 8;

// ── Public Interface ──────────────────────────────────────────────────────────

export async function NotificationsInit(configIn: Config): Promise<void> {
  config = configIn;

  if (!config.WEB_PUSH_ENABLED) {
    logger.info("[Notifications] Web push notifications disabled");
    return;
  }

  await resolveVapidKeys();
  webpush.setVapidDetails(
    config.WEB_PUSH_SUBJECT,
    vapidPublicKey,
    vapidPrivateKey,
  );

  validateTimezone(config.WEB_PUSH_TIMEZONE);

  if (!cron.validate(config.WEB_PUSH_SCHEDULE_CRON)) {
    logger.error(
      `[Notifications] Invalid WEB_PUSH_SCHEDULE_CRON "${config.WEB_PUSH_SCHEDULE_CRON}", due date reminders not scheduled`,
    );
    return;
  }

  logger.info(
    `[Notifications] Scheduling due date notifications: ${config.WEB_PUSH_SCHEDULE_CRON}`,
  );
  cron.schedule(config.WEB_PUSH_SCHEDULE_CRON, () => {
    NotificationsCheckAndSend().catch((err) =>
      logger.error(
        `[Notifications] Failed to send due date notifications: ${err.message}`,
      ),
    );
  });
}

export function NotificationsIsEnabled(): boolean {
  return !!config?.WEB_PUSH_ENABLED && !!vapidPublicKey;
}

export function NotificationsGetPublicKey(): string {
  return vapidPublicKey;
}

// ── Due date check ────────────────────────────────────────────────────────────

/**
 * Reminder candidates: due before local midnight of the day after tomorrow
 * and not older than the overdue look-back window. Keyset-paged by id
 * (ORDER BY id ASC LIMIT ?); callers pass page.afterId from the last row of
 * the previous page.
 * Params order: [endExclusive, overdueCutoff, "Done", (afterId), limit].
 */
export function buildReminderTasksQuery(
  now: Date,
  timezone: string,
  dbType: "sqlite" | "postgres" = DbUtilsGetType(),
  page: { afterId?: string; limit?: number } = {},
): { sql: string; params: unknown[] } {
  const quote = (name: string) =>
    dbType === "postgres" ? `"${name}"` : name;
  const endExclusive = getZonedDateKey(now, timezone, 2);
  const overdueCutoff = getZonedDateKey(
    now,
    timezone,
    -REMINDER_OVERDUE_LOOKBACK_DAYS,
  );
  const params: unknown[] = [endExclusive, overdueCutoff, "Done"];
  let sql =
    `SELECT id, title, status, ${quote("dueDate")}, ${quote("projectId")} FROM tasks` +
    ` WHERE ${quote("dueDate")} IS NOT NULL AND ${quote("dueDate")} < ? AND ${quote("dueDate")} >= ? AND ${quote("status")} != ?`;
  if (page.afterId) {
    sql += ` AND id > ?`;
    params.push(page.afterId);
  }
  sql += ` ORDER BY id ASC LIMIT ?`;
  params.push(page.limit ?? REMINDER_PAGE_SIZE);
  return { sql, params };
}

let checkAndSendInFlight = false;

export async function NotificationsCheckAndSend(
  now: Date = new Date(),
): Promise<void> {
  if (!NotificationsIsEnabled()) {
    return;
  }
  // Cheap pre-filter only: the configured timezone decides the hour, never
  // the server clock (getTaskNotificationKind remains the authority)
  if (
    getZonedParts(now, config.WEB_PUSH_TIMEZONE).hour <
    config.WEB_PUSH_NOTIFY_HOUR
  ) {
    return;
  }
  if (checkAndSendInFlight) {
    logger.info("[Notifications] Skipping overlapping reminder run");
    return;
  }
  checkAndSendInFlight = true;
  try {
    await runCheckAndSend(now);
  } finally {
    checkAndSendInFlight = false;
  }
}

interface DigestClaimEntry extends ReminderEntry {
  taskId: string;
  dueDateKey: string;
  claimKind: string;
}

async function runCheckAndSend(now: Date): Promise<void> {
  // Prune stale claim rows once per run (best-effort)
  try {
    const pruneBefore = new Date(
      now.getTime() - REMINDER_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    await NotificationsDataPruneLog(pruneBefore);
  } catch (error) {
    logger.error(
      `[Notifications] Failed to prune notification log: ${(error as Error).message}`,
    );
  }

  const subscriptions = await NotificationsDataListSubscriptions();
  if (subscriptions.length === 0) {
    // Nothing to claim either: reminders stay available until someone subscribes
    return;
  }
  const subscriptionsByUser = new Map<string, PushSubscriptionRecord[]>();
  for (const subscription of subscriptions) {
    const list = subscriptionsByUser.get(subscription.userId) ?? [];
    list.push(subscription);
    subscriptionsByUser.set(subscription.userId, list);
  }
  // Users without any subscribed device are skipped before any claim
  const subscribedUsers = new Set(subscriptionsByUser.keys());

  const digestOptedIn = new Set(await UsersDataListNotificationDigestOptIn());
  const digestUsers = new Set(
    [...digestOptedIn].filter((userId) => subscribedUsers.has(userId)),
  );

  const digestEntries = new Map<string, DigestClaimEntry[]>();
  let afterId: string | undefined;
  for (let page = 0; page < REMINDER_MAX_PAGES; page++) {
    const { sql, params } = buildReminderTasksQuery(
      now,
      config.WEB_PUSH_TIMEZONE,
      DbUtilsGetType(),
      { afterId, limit: REMINDER_PAGE_SIZE },
    );
    const rows = await DbUtilsQuerySQL(sql, params);
    if (rows.length === 0) {
      break;
    }
    afterId = rows[rows.length - 1].id as string;
    const assigneesByTask = await NotificationsDataListAssigneesByTaskIds(
      rows.map((row) => row.id as string),
    );
    const canSeeProject = await buildProjectVisibilityChecker(
      [...assigneesByTask.values()].flat(),
    );

    for (const row of rows) {
      const kind = getTaskNotificationKind(
        row.dueDate as string,
        row.status as string,
        now,
        config.WEB_PUSH_NOTIFY_HOUR,
        config.WEB_PUSH_TIMEZONE,
      );
      if (!kind) {
        continue;
      }
      // Personal reminders: only the assignees who can see the task's project
      // and have at least one subscribed device
      const recipients = getRecipientsForTask(
        assigneesByTask.get(row.id as string) ?? [],
        (userId) => canSeeProject(userId, row.projectId as string),
      ).filter((userId) => subscribedUsers.has(userId));
      if (recipients.length === 0) {
        continue;
      }
      const dueDateKey = (row.dueDate as string).substring(0, 10);
      const claimKind = getClaimKind(kind, now);
      for (const userId of recipients) {
        const channel = digestUsers.has(userId) ? "digest" : "push";
        // First sender to log the entry wins; skips duplicates on later runs
        const claimed = await NotificationsDataLogSent(
          row.id as string,
          dueDateKey,
          claimKind,
          userId,
          channel,
        );
        if (!claimed) {
          continue;
        }
        if (channel === "digest") {
          const entries = digestEntries.get(userId) ?? [];
          entries.push({
            title: row.title as string,
            kind,
            taskId: row.id as string,
            dueDateKey,
            claimKind,
          });
          digestEntries.set(userId, entries);
        } else {
          const userSubscriptions = subscriptionsByUser.get(userId) ?? [];
          const result = await sendToSubscriptions(
            userSubscriptions,
            row.id as string,
            row.title as string,
            kind,
          );
          if (result.transientFailure) {
            // Nothing was delivered and the failure may be transient: release
            // the claim so the next run retries
            await NotificationsDataReleaseSent(
              row.id as string,
              dueDateKey,
              claimKind,
              userId,
              channel,
            );
          }
        }
      }
    }
    if (rows.length < REMINDER_PAGE_SIZE) {
      break;
    }
  }

  // One consolidated push per digest user for this run
  for (const [userId, entries] of digestEntries) {
    const userSubscriptions = subscriptionsByUser.get(userId) ?? [];
    if (userSubscriptions.length === 0) {
      continue;
    }
    const payload = JSON.stringify(
      buildDigestPayload(
        entries,
        getZonedDateKey(now, config.WEB_PUSH_TIMEZONE, 0),
      ),
    );
    const result = await sendPayloadToSubscriptions(
      userSubscriptions,
      payload,
    );
    if (result.transientFailure) {
      for (const entry of entries) {
        await NotificationsDataReleaseSent(
          entry.taskId,
          entry.dueDateKey,
          entry.claimKind,
          userId,
          "digest",
        );
      }
    }
  }
}

// ── Pure helpers (exported for tests) ─────────────────────────────────────────

export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

/** Calendar parts (year/month/day/hour) of an instant, in the given timezone. */
function getZonedParts(
  date: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number } {
  if (!timeZone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
    };
  }
  let formatter = dateFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    dateFormatterCache.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    parseInt(parts.find((part) => part.type === type)?.value ?? "0", 10);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
  };
}

/** YYYY-MM-DD of the calendar day offset from the day of `date` in `timeZone`. */
export function getZonedDateKey(
  date: Date,
  timeZone: string,
  dayOffset: number,
): string {
  const { year, month, day } = getZonedParts(date, timeZone);
  // Calendar arithmetic in UTC space stays correct across month, year and DST
  // boundaries, independently of the server timezone.
  const shifted = new Date(Date.UTC(year, month - 1, day + dayOffset));
  return `${shifted.getUTCFullYear()}-${`${shifted.getUTCMonth() + 1}`.padStart(2, "0")}-${`${shifted.getUTCDate()}`.padStart(2, "0")}`;
}

/**
 * Decides which reminder (if any) should be sent for a task:
 * - "day-of" when the task is due today
 * - "day-before" when the task is due tomorrow
 * - "overdue" when the task is past its due date
 * Notifications are only sent from WEB_PUSH_NOTIFY_HOUR onwards
 * and completed ("Done") tasks never trigger reminders.
 * "Today" and the hour are evaluated in WEB_PUSH_TIMEZONE (server timezone
 * when empty).
 */
export function getTaskNotificationKind(
  dueDate: string | null | undefined,
  status: string,
  now: Date,
  notifyHour: number,
  timezone = "",
): NotificationKind | null {
  if (!dueDate || status === "Done") {
    return null;
  }
  if (getZonedParts(now, timezone).hour < notifyHour) {
    return null;
  }
  const due = dueDate.substring(0, 10);
  const today = getZonedDateKey(now, timezone, 0);
  if (due === today) {
    return "day-of";
  }
  if (due === getZonedDateKey(now, timezone, 1)) {
    return "day-before";
  }
  // YYYY-MM-DD strings compare chronologically
  if (due < today) {
    return "overdue";
  }
  return null;
}

/** Fails fast (and clearly) on an unusable WEB_PUSH_TIMEZONE instead of every tick. */
function validateTimezone(timezone: string): void {
  if (!timezone) {
    return;
  }
  try {
    getZonedParts(new Date(), timezone);
    logger.info(`[Notifications] Due dates evaluated in timezone ${timezone}`);
  } catch {
    logger.error(
      `[Notifications] Invalid WEB_PUSH_TIMEZONE "${timezone}", falling back to the server timezone`,
    );
    config.WEB_PUSH_TIMEZONE = "";
  }
}

/** One reminder of a digest push. */
export interface ReminderEntry {
  title: string;
  kind: NotificationKind;
}

/** Reminder of a task goes to its assignees only; unassigned tasks remind nobody. */
export function getRecipientsForTask(
  assigneeIds: string[],
  canSeeProject: (userId: string) => boolean,
): string[] {
  return [...new Set(assigneeIds)].filter(canSeeProject);
}

const DIGEST_KIND_ORDER: NotificationKind[] = [
  "overdue",
  "day-of",
  "day-before",
];

const DIGEST_KIND_LABELS: Record<NotificationKind, string> = {
  overdue: "Overdue",
  "day-of": "Due today",
  "day-before": "Due tomorrow",
};

/** One consolidated push listing the run's reminders, grouped by kind. */
export function buildDigestPayload(
  entries: ReminderEntry[],
  dayKey: string,
): { title: string; body: string; url: string; tag: string } {
  const sections: string[] = [];
  for (const kind of DIGEST_KIND_ORDER) {
    const titles = entries
      .filter((entry) => entry.kind === kind)
      .map((entry) => entry.title);
    if (titles.length > 0) {
      sections.push(`${DIGEST_KIND_LABELS[kind]}: ${titles.join(", ")}`);
    }
  }
  return {
    title: "Your task reminders",
    body: sections.join(" — "),
    url: "/",
    tag: `task-digest-${dayKey}`,
  };
}

// ── Task update notifications ─────────────────────────────────────────────

/**
 * Notifies the assignees of a task (except the acting user) that the task
 * was updated. Failures are logged, never propagated: a notification
 * problem must not fail the underlying task mutation.
 */
export async function NotificationsTaskUpdated(
  task: Task,
  actorUserId: string,
  actorName: string,
  summary: string,
): Promise<void> {
  if (!NotificationsIsEnabled() || !task) {
    return;
  }
  try {
    const assigneeIds = [
      ...new Set(
        (task.assignees || [])
          .map((a) => a.userId)
          .filter((id) => id && id !== actorUserId),
      ),
    ];
    if (assigneeIds.length === 0) {
      return;
    }
    const canSeeProject = await buildProjectVisibilityChecker(assigneeIds);
    const recipients = getRecipientsForTask(assigneeIds, (userId) =>
      canSeeProject(userId, task.projectId),
    );
    if (recipients.length === 0) {
      return;
    }
    const payload = JSON.stringify({
      title: `Task updated by ${actorName || "someone"}`,
      body: summary ? `${task.title} — ${summary}` : task.title,
      url: `/?taskId=${task.id}`,
      // Same tag replaces the previous update notification instead of stacking
      tag: `task-${task.id}-update`,
    });
    const subscriptionsByUser =
      await NotificationsDataListSubscriptionsByUsers(recipients);
    await mapWithConcurrency(
      recipients,
      NOTIFICATION_SEND_CONCURRENCY,
      async (userId) => {
        const subscriptions = subscriptionsByUser.get(userId) ?? [];
        await mapWithConcurrency(
          subscriptions,
          NOTIFICATION_SEND_CONCURRENCY,
          (subscription) => sendPushToSubscription(subscription, payload),
        );
      },
    );
  } catch (error) {
    logger.error(
      `[Notifications] Failed to send task update notifications: ${(error as Error).message}`,
    );
  }
}

// ── Dictation ready notifications ────────────────────────────────────────────

/**
 * Informs the user that a dictation or long-form job finished. Content-free:
 * the payload never includes audio, transcript, summary or error text. The
 * kill switch, the feature availability and the user's preference are all
 * required; failures are logged, never propagated to the job.
 */
export async function NotificationsDictationReady(
  userId: string,
  job: { id: string; jobKind: "short" | "meeting" },
): Promise<boolean> {
  if (
    !NotificationsIsEnabled() ||
    !config?.DICTATION_NOTIFY_READY ||
    !job?.id
  ) {
    return false;
  }
  try {
    const user = await UsersDataGet(userId);
    if (!user || !user.notificationDictation) {
      return false;
    }
    const subscriptions =
      await NotificationsDataListSubscriptionsByUser(userId);
    if (subscriptions.length === 0) {
      return false;
    }
    const isMeeting = job.jobKind === "meeting";
    const payload = JSON.stringify({
      title: isMeeting ? "Meeting ready" : "Dictation ready",
      body: isMeeting
        ? "Open the inbox to review the summary"
        : "Open the inbox to review",
      url: `/inbox?jobId=${encodeURIComponent(job.id)}`,
      tag: `planner-dictation-${job.id}`,
      // Lets an open page show an in-app toast and refresh the inbox badge
      kind: "dictation",
    });
    for (const subscription of subscriptions) {
      await sendPushToSubscription(subscription, payload);
    }
    logger.info(
      `[Notifications] Sent dictation-ready push for job ${job.id} (${job.jobKind})`,
    );
    return true;
  } catch (error) {
    logger.error(
      `[Notifications] Failed to send dictation-ready notification: ${(error as Error).message}`,
    );
    return false;
  }
}

// ── Private helpers ───────────────────────────────────────────────────────────

/**
 * Per-run project visibility for the given users: admins bypass the filter,
 * every other user gets the projects they can see resolved once up front.
 */
async function buildProjectVisibilityChecker(
  userIds: Iterable<string>,
): Promise<(userId: string, projectId: string) => boolean> {
  const adminIds = await getAdminIds();
  const nonAdminIds = [...new Set(userIds)].filter((id) => !adminIds.has(id));
  // One batched query for every non-admin user in this run
  const visibleProjectsByUser =
    await NotificationsDataListVisibleProjectIdsForUsers(nonAdminIds);
  return createProjectVisibilityChecker(adminIds, visibleProjectsByUser);
}

/**
 * Per-run project visibility, mirroring ProjectVisibility.isProjectVisible:
 * admins see every project, other users only the projects they can see
 * (resolved once per user by the caller and passed in here).
 */
function createProjectVisibilityChecker(
  adminIds: Set<string>,
  visibleProjectsByUser: Map<string, Set<string>>,
): (userId: string, projectId: string) => boolean {
  return (userId, projectId) => {
    if (adminIds.has(userId)) {
      return true;
    }
    return visibleProjectsByUser.get(userId)?.has(projectId) ?? false;
  };
}

/** Ids of the admin users, for the visibility checker. */
function getAdminIds(): Promise<Set<string>> {
  return UsersDataList().then((users) => {
    return new Set(
      users.filter((user) => user.role === "admin").map((user) => user.id),
    );
  });
}

/**
 * VAPID keys are read from the configuration when provided, then from a
 * previously generated file, and generated on first start otherwise.
 * Explicit keys keep subscriptions valid across reinstalls of the data volume
 * and when several instances share the same database.
 */
async function resolveVapidKeys(): Promise<void> {
  if (config.WEB_PUSH_VAPID_PUBLIC_KEY && config.WEB_PUSH_VAPID_PRIVATE_KEY) {
    vapidPublicKey = config.WEB_PUSH_VAPID_PUBLIC_KEY;
    vapidPrivateKey = config.WEB_PUSH_VAPID_PRIVATE_KEY;
    logger.info("[Notifications] Using VAPID keys from the configuration");
    return;
  }

  const keysFile = path.join(config.DATA_DIR, "vapid-keys.json");
  if (await fs.pathExists(keysFile)) {
    const keys = await fs.readJson(keysFile);
    vapidPublicKey = keys.publicKey;
    vapidPrivateKey = keys.privateKey;
    logger.info("[Notifications] Using VAPID keys from " + keysFile);
    return;
  }

  const keys = webpush.generateVAPIDKeys();
  vapidPublicKey = keys.publicKey;
  vapidPrivateKey = keys.privateKey;
  await fs.ensureDir(path.dirname(keysFile));
  await fs.writeJson(keysFile, keys);
  logger.info("[Notifications] Generated new VAPID keys in " + keysFile);
}

/**
 * Rejects when `promise` does not settle within `timeoutMs`. The timer is
 * always cleared so a fast success does not keep the event loop alive.
 */
function withTotalTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Push send timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

export type PushSendResult = "sent" | "dropped" | "transient-failure";

/**
 * Sends a push payload to one subscription, cleaning it up when expired.
 * "dropped" means nothing is retryable (blocked/non-public endpoint or an
 * expired 404/410 subscription); "transient-failure" means the send may
 * succeed on a later run (unresolved DNS, timeout, 5xx/other send errors).
 */
async function sendPushToSubscription(
  subscription: PushSubscriptionRecord,
  payload: string,
): Promise<PushSendResult> {
  // Re-validate and resolve before every send: rows written before the
  // validation existed (or corrupted afterwards) must never be called, and a
  // hostname that now resolves to an internal address must not be contacted.
  const check = await NotificationsEndpointCheckForSend(subscription.endpoint);
  if (check.ok === false) {
    if (check.reason === "unresolved") {
      // Transient DNS failure: keep the subscription for a later run
      logger.error(
        `[Notifications] Skipping push to an unresolved endpoint: ${subscription.endpoint}`,
      );
      return "transient-failure";
    }
    logger.error(
      "[Notifications] Dropping subscription with a non-public endpoint",
    );
    await NotificationsDataDeleteSubscriptionByEndpoint(subscription.endpoint);
    return "dropped";
  }
  try {
    await withTotalTimeout(
      webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: subscription.keys },
        payload,
        { agent: pushSendAgent, timeout: WEB_PUSH_SEND_TIMEOUT_MS },
      ),
      WEB_PUSH_SEND_TOTAL_TIMEOUT_MS,
    );
    return "sent";
  } catch (error) {
    const statusCode = (error as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      // Subscription expired or invalid: clean it up
      await NotificationsDataDeleteSubscriptionByEndpoint(
        subscription.endpoint,
      );
      return "dropped";
    }
    // web-push does not follow redirects and a 3xx is already a send failure:
    // re-check the target so a redirect to an internal host is never followed.
    if (statusCode && statusCode >= 300 && statusCode < 400) {
      const location = (error as { headers?: Record<string, string> }).headers
        ?.location;
      if (location) {
        try {
          const target = new URL(location, subscription.endpoint).toString();
          const redirectCheck = await NotificationsEndpointCheckForSend(target);
          logger.error(
            `[Notifications] Push redirect not followed (target ${
              redirectCheck.ok === true
                ? "public but ignored"
                : `rejected: ${redirectCheck.reason}`
            })`,
          );
        } catch {
          logger.error("[Notifications] Push redirect had an unparsable location");
        }
      }
    }
    logger.error(
      `[Notifications] Push failed (status=${statusCode || "n/a"}): ${(error as Error).message}`,
    );
    return "transient-failure";
  }
}

const KIND_TITLES: Record<NotificationKind, string> = {
  "day-of": "Task due today",
  "day-before": "Task due tomorrow",
  overdue: "Task overdue",
};

/**
 * Dedup key inside push_notifications_log. "overdue" repeats every day for
 * the same due date, so it is claimed per send day ("overdue-YYYY-MM-DD",
 * 18 chars) instead of once ever.
 */
function getClaimKind(kind: NotificationKind, now: Date): string {
  return kind === "overdue"
    ? `overdue-${getZonedDateKey(now, config.WEB_PUSH_TIMEZONE, 0)}`
    : kind;
}

async function sendPayloadToSubscriptions(
  subscriptions: PushSubscriptionRecord[],
  payload: string,
): Promise<{ delivered: boolean; transientFailure: boolean }> {
  const results = await mapWithConcurrency(
    subscriptions,
    NOTIFICATION_SEND_CONCURRENCY,
    (subscription) => sendPushToSubscription(subscription, payload),
  );
  const delivered = results.some((result) => result === "sent");
  const transientFailure =
    !delivered && results.some((result) => result === "transient-failure");
  return { delivered, transientFailure };
}

async function sendToSubscriptions(
  subscriptions: PushSubscriptionRecord[],
  taskId: string,
  taskTitle: string,
  kind: NotificationKind,
): Promise<{ delivered: boolean; transientFailure: boolean }> {
  const payload = JSON.stringify({
    title: KIND_TITLES[kind],
    body: taskTitle,
    url: `/?taskId=${taskId}`,
    // Same tag replaces the previous reminder instead of stacking
    tag: `${taskId}-${kind}`,
  });
  return sendPayloadToSubscriptions(subscriptions, payload);
}
