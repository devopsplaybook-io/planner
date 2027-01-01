import { Config } from "../Config";
import { DbUtilsQuerySQL } from "../utils/DbUtils";
import {
  NotificationsDataDeleteSubscriptionByEndpoint,
  NotificationsDataListAssigneesByTaskIds,
  NotificationsDataListSubscriptions,
  NotificationsDataListSubscriptionsByUser,
  NotificationsDataLogSent,
  NotificationsDataPruneLog,
  NotificationsDataReleaseSent,
} from "./NotificationsData";
import { UsersDataList, UsersDataListNotificationDigestOptIn } from "../users/UsersData";
import {
  NotificationsCheckAndSend,
  NotificationsInit,
  getZonedDateKey,
} from "./Notifications";

jest.mock("web-push", () => ({
  sendNotification: jest.fn(async () => undefined),
  setVapidDetails: jest.fn(),
  generateVAPIDKeys: jest.fn(() => ({
    publicKey: "test-public-key",
    privateKey: "test-private-key",
  })),
}));

jest.mock("node-cron", () => ({
  schedule: jest.fn(),
  validate: jest.fn(() => true),
}));

jest.mock("dns", () => {
  const actual = jest.requireActual("dns");
  return {
    ...actual,
    lookup: jest.fn(),
    promises: { ...actual.promises, lookup: jest.fn() },
  };
});

jest.mock("../utils/DbUtils", () => ({
  DbUtilsGetType: jest.fn(() => "sqlite"),
  DbUtilsQuerySQL: jest.fn(async () => []),
}));

jest.mock("./NotificationsData", () => ({
  NotificationsDataDeleteSubscriptionByEndpoint: jest.fn(),
  NotificationsDataListAssigneesByTaskIds: jest.fn(async () => new Map()),
  NotificationsDataListSubscriptions: jest.fn(async () => []),
  NotificationsDataListSubscriptionsByUser: jest.fn(async () => []),
  NotificationsDataListSubscriptionsByUsers: jest.fn(async () => new Map()),
  NotificationsDataListVisibleProjectIdsForUsers: jest.fn(async () => new Map()),
  NotificationsDataLogSent: jest.fn(async () => true),
  NotificationsDataPruneLog: jest.fn(async () => 0),
  NotificationsDataReleaseSent: jest.fn(async () => undefined),
}));

jest.mock("../users/UsersData", () => ({
  UsersDataList: jest.fn(async () => []),
  UsersDataListNotificationDigestOptIn: jest.fn(async () => []),
}));

const mockQuerySQL = DbUtilsQuerySQL as jest.Mock;
const mockListSubscriptions = NotificationsDataListSubscriptions as jest.Mock;
const mockListSubscriptionsByUser =
  NotificationsDataListSubscriptionsByUser as jest.Mock;
const mockListAssignees = NotificationsDataListAssigneesByTaskIds as jest.Mock;
const mockLogSent = NotificationsDataLogSent as jest.Mock;
const mockPruneLog = NotificationsDataPruneLog as jest.Mock;
const mockReleaseSent = NotificationsDataReleaseSent as jest.Mock;
const mockUsersDataList = UsersDataList as jest.Mock;
const mockDigestOptIn = UsersDataListNotificationDigestOptIn as jest.Mock;
const mockDnsPromisesLookup = (
  jest.requireMock("dns") as { promises: { lookup: jest.Mock } }
).promises.lookup;

// Every send resolves its endpoint first: default hostnames to a public address
// so existing tests never touch the network and are not dropped.
beforeEach(() => {
  mockDnsPromisesLookup.mockResolvedValue([
    { address: "93.184.216.34", family: 4 },
  ]);
});

// 2026-10-15 10:00 local (after the default 9:00 notification hour)
const now = new Date(2026, 9, 15, 10, 0);

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
};

async function initNotifications(): Promise<void> {
  const config = new Config();
  config.WEB_PUSH_ENABLED = true;
  config.WEB_PUSH_VAPID_PUBLIC_KEY = "test-public-key";
  config.WEB_PUSH_VAPID_PRIVATE_KEY = "test-private-key";
  config.WEB_PUSH_NOTIFY_HOUR = 9;
  config.WEB_PUSH_TIMEZONE = "";
  await NotificationsInit(config);
}

describe("NotificationsCheckAndSend overlap guard", () => {
  beforeAll(async () => {
    await initNotifications();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuerySQL.mockResolvedValue([]);
    mockListSubscriptions.mockResolvedValue([]);
    mockListSubscriptionsByUser.mockResolvedValue([]);
    mockListAssignees.mockResolvedValue(new Map());
    mockLogSent.mockResolvedValue(true);
    mockUsersDataList.mockResolvedValue([]);
    mockDigestOptIn.mockResolvedValue([]);
  });

  it("should skip a run while the previous one is still in flight", async () => {
    const subscriptions = deferred<unknown[]>();
    mockListSubscriptions.mockReturnValue(subscriptions.promise);

    const run1 = NotificationsCheckAndSend(now);
    await flush();
    // The first run is paused inside the subscription lookup
    expect(mockListSubscriptions).toHaveBeenCalledTimes(1);
    expect(mockQuerySQL).not.toHaveBeenCalled();

    // A second tick while run 1 is in flight is a no-op
    await NotificationsCheckAndSend(now);
    expect(mockListSubscriptions).toHaveBeenCalledTimes(1);
    expect(mockQuerySQL).not.toHaveBeenCalled();

    subscriptions.resolve([]);
    await run1;

    // A run after the first one completed executes again
    mockListSubscriptions.mockResolvedValue([]);
    await NotificationsCheckAndSend(now);
    expect(mockListSubscriptions).toHaveBeenCalledTimes(2);
    expect(mockQuerySQL).not.toHaveBeenCalled();
  });

  it("should skip the task query entirely when nobody is subscribed", async () => {
    await NotificationsCheckAndSend(now);
    expect(mockListSubscriptions).toHaveBeenCalledTimes(1);
    expect(mockQuerySQL).not.toHaveBeenCalled();
  });

  it("should query only tasks within the bounded window, paged by id", async () => {
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "https://push.example/u1",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);
    await NotificationsCheckAndSend(now);
    expect(mockQuerySQL).toHaveBeenCalledWith(
      "SELECT id, title, status, dueDate, projectId FROM tasks " +
        "WHERE dueDate IS NOT NULL AND dueDate < ? AND dueDate >= ? AND status != ? " +
        "ORDER BY id ASC LIMIT ?",
      [
        "2026-10-17",
        getZonedDateKey(now, "", -30),
        "Done",
        200,
      ],
    );
  });
});

describe("NotificationsCheckAndSend timezone", () => {
  async function initWithTimezone(timezone: string): Promise<void> {
    const config = new Config();
    config.WEB_PUSH_ENABLED = true;
    config.WEB_PUSH_VAPID_PUBLIC_KEY = "test-public-key";
    config.WEB_PUSH_VAPID_PRIVATE_KEY = "test-private-key";
    config.WEB_PUSH_NOTIFY_HOUR = 9;
    config.WEB_PUSH_TIMEZONE = timezone;
    await NotificationsInit(config);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuerySQL.mockResolvedValue([]);
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "https://push.example/u1",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);
    mockListAssignees.mockResolvedValue(new Map());
    mockUsersDataList.mockResolvedValue([]);
    mockDigestOptIn.mockResolvedValue([]);
  });

  it("should use the configured hour for users east of the server", async () => {
    await initWithTimezone("Asia/Tokyo");

    // 2026-10-15T00:30:00Z = 09:30 JST: the reminder run proceeds
    await NotificationsCheckAndSend(new Date("2026-10-15T00:30:00Z"));
    expect(mockQuerySQL).toHaveBeenCalledTimes(1);

    // 2026-10-14T23:30:00Z = 08:30 JST: before the notification hour
    mockQuerySQL.mockClear();
    await NotificationsCheckAndSend(new Date("2026-10-14T23:30:00Z"));
    expect(mockQuerySQL).not.toHaveBeenCalled();
  });

  it("should use the configured hour for users west of the server", async () => {
    await initWithTimezone("America/Los_Angeles");

    // 2026-10-15T16:30:00Z = 09:30 PDT: the reminder run proceeds
    await NotificationsCheckAndSend(new Date("2026-10-15T16:30:00Z"));
    expect(mockQuerySQL).toHaveBeenCalledTimes(1);

    // 2026-10-15T15:30:00Z = 08:30 PDT: before the notification hour
    mockQuerySQL.mockClear();
    await NotificationsCheckAndSend(new Date("2026-10-15T15:30:00Z"));
    expect(mockQuerySQL).not.toHaveBeenCalled();
  });
});

describe("NotificationsCheckAndSend subscription batching", () => {
  beforeAll(async () => {
    await initNotifications();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuerySQL.mockResolvedValue([
      {
        id: "t1",
        title: "Task one",
        status: "To Do",
        dueDate: "2026-10-15",
        projectId: "p1",
      },
    ]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1", "u2"]]]));
    mockLogSent.mockResolvedValue(true);
    mockUsersDataList.mockResolvedValue([
      { id: "u1", role: "admin" },
      { id: "u2", role: "admin" },
    ]);
    mockDigestOptIn.mockResolvedValue([]);
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "https://push.example/u1",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
      {
        userId: "u2",
        endpoint: "https://push.example/u2",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);
    mockListSubscriptionsByUser.mockResolvedValue([]);
  });

  it("should load the subscriptions once per run and group them per user", async () => {
    const webpush = jest.requireMock("web-push");

    await NotificationsCheckAndSend(now);

    expect(mockListSubscriptions).toHaveBeenCalledTimes(1);
    expect(mockListSubscriptionsByUser).not.toHaveBeenCalled();
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    expect(webpush.sendNotification.mock.calls[0][0].endpoint).toBe(
      "https://push.example/u1",
    );
    expect(webpush.sendNotification.mock.calls[1][0].endpoint).toBe(
      "https://push.example/u2",
    );
  });
});

describe("NotificationsCheckAndSend endpoint validation", () => {
  const mockDeleteByEndpoint =
    NotificationsDataDeleteSubscriptionByEndpoint as jest.Mock;

  beforeAll(async () => {
    await initNotifications();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuerySQL.mockResolvedValue([
      {
        id: "t1",
        title: "Task one",
        status: "To Do",
        dueDate: "2026-10-15",
        projectId: "p1",
      },
    ]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1", "u2"]]]));
    mockLogSent.mockResolvedValue(true);
    mockUsersDataList.mockResolvedValue([
      { id: "u1", role: "admin" },
      { id: "u2", role: "admin" },
    ]);
    mockDigestOptIn.mockResolvedValue([]);
    mockListSubscriptionsByUser.mockResolvedValue([]);
  });

  it("should delete invalid stored endpoints and never call them", async () => {
    const webpush = jest.requireMock("web-push");
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "http://127.0.0.1/legacy",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
      {
        userId: "u2",
        endpoint: "https://push.example/u2",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);

    await NotificationsCheckAndSend(now);

    expect(mockDeleteByEndpoint).toHaveBeenCalledWith(
      "http://127.0.0.1/legacy",
    );
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(webpush.sendNotification.mock.calls[0][0].endpoint).toBe(
      "https://push.example/u2",
    );
  });

  it("should skip a subscription whose hostname resolves to a private address", async () => {
    const webpush = jest.requireMock("web-push");
    mockDnsPromisesLookup.mockImplementation(async (hostname: string) =>
      hostname === "rebind.example"
        ? [{ address: "127.0.0.1", family: 4 }]
        : [{ address: "93.184.216.34", family: 4 }],
    );
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "https://rebind.example/u1",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
      {
        userId: "u2",
        endpoint: "https://push.example/u2",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);

    await NotificationsCheckAndSend(now);

    expect(mockDeleteByEndpoint).toHaveBeenCalledWith(
      "https://rebind.example/u1",
    );
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(webpush.sendNotification.mock.calls[0][0].endpoint).toBe(
      "https://push.example/u2",
    );
  });

  it("should clean up a subscription when delivery answers 410", async () => {
    const webpush = jest.requireMock("web-push");
    webpush.sendNotification.mockRejectedValueOnce(
      Object.assign(new Error("Gone"), { statusCode: 410 }),
    );
    mockListSubscriptions.mockResolvedValue([
      {
        userId: "u1",
        endpoint: "https://push.example/u1",
        keys: { p256dh: "k", auth: "a" },
        dateCreated: "2026-10-15T00:00:00.000Z",
      },
    ]);

    await NotificationsCheckAndSend(now);

    expect(mockDeleteByEndpoint).toHaveBeenCalledWith(
      "https://push.example/u1",
    );
  });
});

describe("NotificationsInit cron validation", () => {
  it("should not schedule and should not throw when WEB_PUSH_SCHEDULE_CRON is invalid", async () => {
    const cronMock = jest.requireMock("node-cron") as {
      schedule: jest.Mock;
      validate: jest.Mock;
    };
    cronMock.schedule.mockClear();
    cronMock.validate.mockReturnValueOnce(false);
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const config = new Config();
    config.WEB_PUSH_ENABLED = true;
    config.WEB_PUSH_VAPID_PUBLIC_KEY = "test-public-key";
    config.WEB_PUSH_VAPID_PRIVATE_KEY = "test-private-key";
    config.WEB_PUSH_TIMEZONE = "";
    config.WEB_PUSH_SCHEDULE_CRON = "not a cron";
    await expect(NotificationsInit(config)).resolves.toBeUndefined();
    expect(cronMock.schedule).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe("NotificationsCheckAndSend claims, retries and bounded pages", () => {
  const webpush = jest.requireMock("web-push") as {
    sendNotification: jest.Mock;
  };
  const baseSubscription = (userId: string) => ({
    userId,
    endpoint: `https://push.example/${userId}`,
    keys: { p256dh: "k", auth: "a" },
    dateCreated: "2026-10-15T00:00:00.000Z",
  });
  const dueTask = (id = "t1") => ({
    id,
    title: `Task ${id}`,
    status: "To Do",
    dueDate: "2026-10-15",
    projectId: "p1",
  });
  const adminUsers = [
    { id: "u1", role: "admin" },
    { id: "u2", role: "admin" },
  ];

  beforeAll(async () => {
    await initNotifications();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockDnsPromisesLookup.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ]);
    webpush.sendNotification.mockImplementation(async () => undefined);
    mockLogSent.mockResolvedValue(true);
    mockPruneLog.mockResolvedValue(0);
    mockReleaseSent.mockResolvedValue(undefined);
    mockDigestOptIn.mockResolvedValue([]);
    mockUsersDataList.mockResolvedValue(adminUsers);
    mockListSubscriptionsByUser.mockResolvedValue([]);
  });

  it("should prune stale log rows once per run with the retention cutoff", async () => {
    mockQuerySQL.mockResolvedValue([]);
    mockListSubscriptions.mockResolvedValue([]);
    await NotificationsCheckAndSend(now);
    expect(mockPruneLog).toHaveBeenCalledTimes(1);
    expect(mockPruneLog).toHaveBeenCalledWith(
      new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString(),
    );
  });

  it("should never claim a recipient without a subscribed device", async () => {
    mockQuerySQL.mockResolvedValue([dueTask()]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1", "u2"]]]));
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);
    await NotificationsCheckAndSend(now);
    expect(mockLogSent).toHaveBeenCalledTimes(1);
    expect(mockLogSent).toHaveBeenCalledWith(
      "t1",
      "2026-10-15",
      "day-of",
      "u1",
      "push",
    );
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
  });

  it("should create one claim per recipient for a shared task", async () => {
    mockQuerySQL.mockResolvedValue([dueTask()]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1", "u2"]]]));
    mockListSubscriptions.mockResolvedValue([
      baseSubscription("u1"),
      baseSubscription("u2"),
    ]);
    await NotificationsCheckAndSend(now);
    expect(mockLogSent).toHaveBeenCalledTimes(2);
    expect(mockLogSent.mock.calls).toEqual([
      ["t1", "2026-10-15", "day-of", "u1", "push"],
      ["t1", "2026-10-15", "day-of", "u2", "push"],
    ]);
    expect(mockReleaseSent).not.toHaveBeenCalled();
  });

  it("should keep the claim after a successful push", async () => {
    mockQuerySQL.mockResolvedValue([dueTask()]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1"]]]));
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);
    await NotificationsCheckAndSend(now);
    expect(mockLogSent).toHaveBeenCalledTimes(1);
    expect(mockReleaseSent).not.toHaveBeenCalled();
  });

  it("should release the claim on a transient push failure so a later run re-claims", async () => {
    mockQuerySQL.mockResolvedValue([dueTask()]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1"]]]));
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);
    webpush.sendNotification.mockRejectedValueOnce(
      Object.assign(new Error("server error"), { statusCode: 500 }),
    );

    await NotificationsCheckAndSend(now);
    expect(mockReleaseSent).toHaveBeenCalledTimes(1);
    expect(mockReleaseSent).toHaveBeenCalledWith(
      "t1",
      "2026-10-15",
      "day-of",
      "u1",
      "push",
    );

    await NotificationsCheckAndSend(now);
    expect(mockLogSent).toHaveBeenCalledTimes(2);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
  });

  it("should release every digest claim when the consolidated digest push fails transiently", async () => {
    mockQuerySQL.mockResolvedValue([dueTask("t1"), dueTask("t2")]);
    mockListAssignees.mockResolvedValue(
      new Map([
        ["t1", ["u1"]],
        ["t2", ["u1"]],
      ]),
    );
    mockDigestOptIn.mockResolvedValue(["u1"]);
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);
    webpush.sendNotification.mockRejectedValueOnce(
      Object.assign(new Error("server error"), { statusCode: 503 }),
    );

    await NotificationsCheckAndSend(now);

    expect(mockLogSent.mock.calls).toEqual([
      ["t1", "2026-10-15", "day-of", "u1", "digest"],
      ["t2", "2026-10-15", "day-of", "u1", "digest"],
    ]);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(mockReleaseSent.mock.calls).toEqual([
      ["t1", "2026-10-15", "day-of", "u1", "digest"],
      ["t2", "2026-10-15", "day-of", "u1", "digest"],
    ]);
  });

  it("should keep digest claims when the digest push succeeds", async () => {
    mockQuerySQL.mockResolvedValue([dueTask("t1")]);
    mockListAssignees.mockResolvedValue(new Map([["t1", ["u1"]]]));
    mockDigestOptIn.mockResolvedValue(["u1"]);
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);
    await NotificationsCheckAndSend(now);
    expect(mockLogSent).toHaveBeenCalledWith(
      "t1",
      "2026-10-15",
      "day-of",
      "u1",
      "digest",
    );
    expect(mockReleaseSent).not.toHaveBeenCalled();
  });

  it("should page by id until a short page is returned", async () => {
    const pageOne = Array.from({ length: 200 }, (_, i) => dueTask(`row-${i}`));
    const pageTwo = [dueTask("row-200")];
    mockQuerySQL
      .mockResolvedValueOnce(pageOne)
      .mockResolvedValueOnce(pageTwo);
    mockListAssignees.mockResolvedValue(new Map());
    mockListSubscriptions.mockResolvedValue([baseSubscription("u1")]);

    await NotificationsCheckAndSend(now);

    expect(mockQuerySQL).toHaveBeenCalledTimes(2);
    const firstParams = mockQuerySQL.mock.calls[0][1] as unknown[];
    expect(firstParams).toEqual([
      "2026-10-17",
      getZonedDateKey(now, "", -30),
      "Done",
      200,
    ]);
    const secondSql = mockQuerySQL.mock.calls[1][0] as string;
    const secondParams = mockQuerySQL.mock.calls[1][1] as unknown[];
    expect(secondSql).toContain("AND id > ?");
    expect(secondParams).toEqual([
      "2026-10-17",
      getZonedDateKey(now, "", -30),
      "Done",
      "row-199",
      200,
    ]);
  });
});
