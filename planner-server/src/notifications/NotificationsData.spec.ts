import {
  DbUtilsExecSQL,
  DbUtilsGetType,
  DbUtilsQuerySQL,
} from "../utils/DbUtils";
import {
  NotificationsDataListSubscriptionsByUsers,
  NotificationsDataListVisibleProjectIdsForUsers,
  NotificationsDataLogSent,
  NotificationsDataPruneLog,
  NotificationsDataReleaseSent,
} from "./NotificationsData";

jest.mock("../utils/DbUtils", () => {
  const query = jest.fn(async (_sql?: string, _params?: unknown[]) => [] as unknown[]);
  const queryIn = jest.fn(async (template: string, items: unknown[], chunkSize = 500) => {
    if (items.length === 0) return [];
    const rows: unknown[] = [];
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      const sql = template.replace(":ids", chunk.map(() => "?").join(", "));
      rows.push(...(await query(sql, chunk)));
    }
    return rows;
  });
  return {
    DbUtilsQuerySQL: query,
    DbUtilsQuerySQLIn: queryIn,
    DbUtilsExecSQL: jest.fn(async () => undefined),
    DbUtilsGetType: jest.fn(() => "sqlite"),
  };
});

const mockQuery = DbUtilsQuerySQL as jest.Mock;
const mockExec = DbUtilsExecSQL as jest.Mock;
const mockType = DbUtilsGetType as jest.Mock;

describe("NotificationsDataListVisibleProjectIdsForUsers", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should not query when no user is requested", async () => {
    const result = await NotificationsDataListVisibleProjectIdsForUsers([]);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });

  it("should resolve public and membership projects in one query", async () => {
    mockQuery.mockResolvedValue([
      // Public projects come back once with a NULL userId
      { projectId: "p-public", userId: null },
      { projectId: "p-a", userId: "user-a" },
      { projectId: "p-b", userId: "user-b" },
    ]);

    const result = await NotificationsDataListVisibleProjectIdsForUsers([
      "user-a",
      "user-b",
    ]);

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("visibility = 'public'");
    expect(sql).toContain("UNION ALL");
    expect(sql).toContain("userId IN (?, ?)");
    expect(params).toEqual(["user-a", "user-b"]);

    // Public projects are visible to every requested user
    expect(result.get("user-a")).toEqual(new Set(["p-public", "p-a"]));
    expect(result.get("user-b")).toEqual(new Set(["p-public", "p-b"]));
  });

  it("should ignore memberships of users that were not requested", async () => {
    mockQuery.mockResolvedValue([
      { projectId: "p-other", userId: "user-other" },
    ]);

    const result = await NotificationsDataListVisibleProjectIdsForUsers([
      "user-a",
    ]);

    expect(result.get("user-a")).toEqual(new Set());
  });
});

describe("NotificationsDataLogSent", () => {
  beforeEach(() => {
    mockExec.mockReset();
    mockType.mockReset();
    mockType.mockReturnValue("sqlite");
  });

  it("should insert the recipient and channel and report whether it was the first claim", async () => {
    mockExec.mockResolvedValue(1);
    await expect(
      NotificationsDataLogSent("task-1", "2026-10-17", "due", "user-1", "push"),
    ).resolves.toBe(true);
    const [sql, params] = mockExec.mock.calls[0];
    expect(sql).toContain("INSERT OR IGNORE INTO push_notifications_log");
    expect(sql).toContain("userId, channel");
    expect(params.slice(0, 5)).toEqual([
      "task-1",
      "2026-10-17",
      "due",
      "user-1",
      "push",
    ]);

    mockExec.mockResolvedValue(0);
    await expect(
      NotificationsDataLogSent("task-1", "2026-10-17", "due", "user-1", "push"),
    ).resolves.toBe(false);
  });

  it("should use the PostgreSQL ON CONFLICT form", async () => {
    mockType.mockReturnValue("postgres");
    mockExec.mockResolvedValue(1);
    await NotificationsDataLogSent(
      "task-1",
      "2026-10-17",
      "digest",
      "user-2",
      "digest",
    );
    const [pgSql, pgParams] = mockExec.mock.calls[0];
    expect(pgSql).toContain("ON CONFLICT DO NOTHING");
    expect(pgParams.slice(3, 5)).toEqual(["user-2", "digest"]);
  });
});

describe("NotificationsDataReleaseSent", () => {
  beforeEach(() => {
    mockExec.mockReset();
    mockType.mockReset();
    mockType.mockReturnValue("sqlite");
  });

  it("should delete only the claim of the given recipient and channel", async () => {
    await NotificationsDataReleaseSent(
      "task-1",
      "2026-10-17",
      "due",
      "user-1",
      "push",
    );
    const [sql, params] = mockExec.mock.calls[0];
    expect(sql).toContain("DELETE FROM push_notifications_log");
    expect(sql).toContain("userId = ?");
    expect(sql).toContain("channel = ?");
    expect(params).toEqual([
      "task-1",
      "2026-10-17",
      "due",
      "user-1",
      "push",
    ]);
  });
});

describe("NotificationsDataPruneLog", () => {
  beforeEach(() => {
    mockExec.mockReset();
    mockType.mockReset();
    mockType.mockReturnValue("sqlite");
  });

  it("should delete rows sent before the cutoff and return the count", async () => {
    mockExec.mockResolvedValue(4);
    await expect(
      NotificationsDataPruneLog("2026-07-01T00:00:00.000Z"),
    ).resolves.toBe(4);
    const [sql, params] = mockExec.mock.calls[0];
    expect(sql).toContain("DELETE FROM push_notifications_log");
    expect(sql).toContain("dateSent < ?");
    expect(params).toEqual(["2026-07-01T00:00:00.000Z"]);
  });
});

describe("NotificationsDataListSubscriptionsByUsers", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should return an empty map without querying for no users", async () => {
    const result = await NotificationsDataListSubscriptionsByUsers([]);
    expect(result.size).toBe(0);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("should chunk the user id IN list and group rows per user", async () => {
    const keys = JSON.stringify({ p256dh: "k", auth: "a" });
    mockQuery.mockImplementation(async (_sql: string, params: string[]) =>
      params.map((userId, index) => ({
        userId,
        endpoint: `https://push/${userId}/${index}`,
        keys,
        dateCreated: "2026-10-01T00:00:00.000Z",
      })),
    );
    const userIds = Array.from({ length: 501 }, (_, i) => `u-${i}`);
    const result = await NotificationsDataListSubscriptionsByUsers(userIds);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[0][1]).toHaveLength(500);
    expect(mockQuery.mock.calls[1][1]).toHaveLength(1);
    expect(result.get("u-0")).toHaveLength(1);
    expect(result.get("u-0")[0].keys).toEqual({ p256dh: "k", auth: "a" });
    expect(result.get("u-500")).toHaveLength(1);
    expect(result.size).toBe(501);
  });

  it("should group multiple subscriptions of the same user together", async () => {
    mockQuery.mockResolvedValue([
      {
        userId: "user-a",
        endpoint: "https://push/a/1",
        keys: JSON.stringify({ p256dh: "k", auth: "a" }),
        dateCreated: "2026-10-01T00:00:00.000Z",
      },
      {
        userId: "user-a",
        endpoint: "https://push/a/2",
        keys: { p256dh: "k2", auth: "a2" },
        dateCreated: "2026-10-02T00:00:00.000Z",
      },
      {
        userId: "user-b",
        endpoint: "https://push/b/1",
        keys: JSON.stringify({ p256dh: "k", auth: "a" }),
        dateCreated: "2026-10-01T00:00:00.000Z",
      },
    ]);
    const result = await NotificationsDataListSubscriptionsByUsers([
      "user-a",
      "user-b",
    ]);
    expect(result.get("user-a")?.map((s) => s.endpoint)).toEqual([
      "https://push/a/1",
      "https://push/a/2",
    ]);
    expect(result.get("user-b")).toHaveLength(1);
  });
});
