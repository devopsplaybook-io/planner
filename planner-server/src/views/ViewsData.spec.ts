import { DbUtilsQuerySQL } from "../utils/DbUtils";
import { DASHBOARD_SECTION_LIMIT, ViewsDataGetDashboard } from "./ViewsData";

jest.mock("../utils/DbUtils", () => ({
  DbUtilsQuerySQL: jest.fn(async () => []),
  DbUtilsExecSQL: jest.fn(async () => undefined),
  DbUtilsGetType: jest.fn(() => "sqlite"),
  buildInPlaceholders: (count: number) =>
    Array.from({ length: count }, () => "?").join(", "),
}));

const mockQuery = DbUtilsQuerySQL as jest.Mock;

function taskRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    projectId: "proj-1",
    title: `Task ${id}`,
    status: "To Do",
    priority: "medium",
    dueDate: null,
    ...overrides,
  };
}

describe("ViewsDataGetDashboard visibility", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should add the visibility condition to every section for non-admin viewers", async () => {
    await ViewsDataGetDashboard({ visibleTo: { userId: "user-1" } });
    const calls = mockQuery.mock.calls;
    expect(calls.length).toBe(4);
    for (const [sql, params] of calls) {
      expect(sql).toContain(
        "projectId IN (SELECT id FROM projects WHERE visibility = 'public')",
      );
      expect(sql).toContain(
        "projectId IN (SELECT projectId FROM project_users WHERE userId = ?)",
      );
      expect(params).toContain("user-1");
    }
  });

  it("should not add the visibility clause without visibleTo (admin)", async () => {
    await ViewsDataGetDashboard({});
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).not.toContain("project_users");
    }
  });

  it("should combine the visibility clause with the project filter", async () => {
    await ViewsDataGetDashboard({
      projectId: "proj-1",
      visibleTo: { userId: "user-1" },
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("projectId = ?");
    expect(sql).toContain("project_users");
    expect(params).toContain("proj-1");
    expect(params.indexOf("proj-1")).toBeLessThan(params.indexOf("user-1"));
  });
});

describe("ViewsDataGetDashboard projectIds (subtree)", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should add the IN clause to every section query with params in order", async () => {
    await ViewsDataGetDashboard({ projectIds: ["proj-1", "proj-2"] });
    const calls = mockQuery.mock.calls;
    expect(calls.length).toBe(4);
    for (const [sql, params] of calls) {
      expect(sql).toContain("projectId IN (?, ?)");
      expect(params).toContain("proj-1");
      expect(params).toContain("proj-2");
    }
  });

  it("should combine projectIds with the visibility clause", async () => {
    await ViewsDataGetDashboard({
      projectIds: ["proj-1"],
      visibleTo: { userId: "user-1" },
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("projectId IN (?)");
    expect(sql).toContain("project_users");
    expect(params.indexOf("proj-1")).toBeLessThan(params.indexOf("user-1"));
  });

  it("should ignore an empty projectIds array", async () => {
    await ViewsDataGetDashboard({ projectIds: [] });
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).not.toContain("projectId IN");
    }
  });
});

describe("ViewsDataGetDashboard labels filter", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should add one EXISTS per label (AND) to every section query with params in order", async () => {
    await ViewsDataGetDashboard({ labels: ["urgent", "ui"] });
    const calls = mockQuery.mock.calls;
    expect(calls.length).toBe(4);
    for (const [sql, params] of calls) {
      expect(sql).toContain(
        "EXISTS (SELECT 1 FROM task_labels tl WHERE tl.taskId = tasks.id AND tl.name = ?) " +
          "AND EXISTS (SELECT 1 FROM task_labels tl WHERE tl.taskId = tasks.id AND tl.name = ?)",
      );
      expect(sql).not.toContain("name IN");
      expect(params).toContain("urgent");
      expect(params).toContain("ui");
      expect((params as unknown[]).indexOf("urgent")).toBeLessThan(
        (params as unknown[]).indexOf("ui"),
      );
    }
    // The section params (dates, status) come before the filter params
    const overdueParams = mockQuery.mock.calls[0][1] as unknown[];
    expect(overdueParams.indexOf("urgent")).toBeGreaterThan(
      overdueParams.indexOf("Done"),
    );
  });

  it("should qualify tasks.id so the inner task_labels.id cannot shadow it", async () => {
    await ViewsDataGetDashboard({ labels: ["urgent"] });
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).toContain("tl.taskId = tasks.id");
    }
  });

  it("should combine the labels clause with the visibility clause", async () => {
    await ViewsDataGetDashboard({
      labels: ["urgent"],
      visibleTo: { userId: "user-1" },
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("task_labels");
    expect(sql).toContain("project_users");
    expect(params.indexOf("urgent")).toBeLessThan(params.indexOf("user-1"));
  });

  it("should ignore an empty labels array", async () => {
    await ViewsDataGetDashboard({ labels: [] });
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).not.toContain("task_labels");
    }
  });
});

describe("ViewsDataGetDashboard sections", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it("should cap the overdue, upcoming and no-date sections", async () => {
    await ViewsDataGetDashboard({});
    const overdueSql = mockQuery.mock.calls[0][0] as string;
    const upcomingSql = mockQuery.mock.calls[1][0] as string;
    const noDateSql = mockQuery.mock.calls[2][0] as string;
    expect(overdueSql).toContain(`LIMIT ${DASHBOARD_SECTION_LIMIT}`);
    expect(upcomingSql).toContain(`LIMIT ${DASHBOARD_SECTION_LIMIT}`);
    expect(noDateSql).toContain(`LIMIT ${DASHBOARD_SECTION_LIMIT}`);
  });

  it("should bound overdue and upcoming with server-local day keys, not timestamps", async () => {
    await ViewsDataGetDashboard({});
    const [overdueSql, overdueParams] = mockQuery.mock.calls[0];
    const [upcomingSql, upcomingParams] = mockQuery.mock.calls[1];
    // A date-only dueDate is compared against day keys: a task due today is
    // upcoming and becomes overdue only from tomorrow (server timezone)
    expect(overdueSql).toContain("dueDate < ?");
    expect(overdueParams[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(upcomingSql).toContain("dueDate >= ? AND dueDate <= ?");
    expect(upcomingParams[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(upcomingParams[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(upcomingParams[0]).toBe(overdueParams[0]);
    expect(upcomingParams[1] >= upcomingParams[0]).toBe(true);
  });

  it("should limit recently-done to the 5 most recently updated (spec)", async () => {
    await ViewsDataGetDashboard({});
    const doneSql = mockQuery.mock.calls[3][0] as string;
    expect(doneSql).toContain("ORDER BY dateUpdated DESC");
    expect(doneSql).toContain("LIMIT 5");
  });

  it("should keep only done tasks updated in the last 30 days", async () => {
    const before = Date.now();
    await ViewsDataGetDashboard({});
    const [doneSql, doneParams] = mockQuery.mock.calls[3];
    expect(doneSql).toContain("status = ? AND dateUpdated >= ?");
    expect(doneParams[0]).toBe("Done");
    const cutoffMs = new Date(doneParams[1] as string).getTime();
    const expectedCutoff = before - 30 * 24 * 60 * 60 * 1000;
    expect(Math.abs(cutoffMs - expectedCutoff)).toBeLessThan(5 * 1000);
  });

  it("should fetch all section labels with one batched query", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM task_labels")) {
        return [
          { taskId: "t1", name: "bug" },
          { taskId: "t1", name: "ui" },
          { taskId: "t2", name: "idea" },
        ];
      }
      if (sql.includes("dueDate IS NOT NULL AND dueDate <")) {
        return [taskRow("t1")];
      }
      if (sql.includes("dateUpdated >=")) {
        return [taskRow("t2", { status: "Done" })];
      }
      return [];
    });

    const data = await ViewsDataGetDashboard({});

    // 4 section queries + 1 labels query for every row of every section
    expect(mockQuery).toHaveBeenCalledTimes(5);
    const [labelsSql, labelsParams] = mockQuery.mock.calls[4];
    expect(labelsSql).toContain("FROM task_labels");
    expect(labelsSql).toContain("taskId IN (?, ?)");
    expect(labelsParams).toEqual(["t1", "t2"]);

    expect(data.overdue).toHaveLength(1);
    expect(data.overdue[0].labels).toEqual(["bug", "ui"]);
    expect(data.recentlyDone).toHaveLength(1);
    expect(data.recentlyDone[0].labels).toEqual(["idea"]);
    expect(data.upcoming).toEqual([]);
    expect(data.noDate).toEqual([]);
  });

  it("should skip the labels query when no section has rows", async () => {
    const data = await ViewsDataGetDashboard({});
    expect(mockQuery).toHaveBeenCalledTimes(4);
    expect(data).toEqual({
      overdue: [],
      upcoming: [],
      noDate: [],
      recentlyDone: [],
    });
  });

  it("should return empty labels for tasks without labels", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM task_labels")) {
        return [];
      }
      if (sql.includes("dueDate IS NOT NULL AND dueDate <")) {
        return [taskRow("t1")];
      }
      return [];
    });
    const data = await ViewsDataGetDashboard({});
    expect(data.overdue[0].labels).toEqual([]);
  });
});

describe("ViewsDataGetDashboard concurrency", () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  it("should run the four section queries concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const resolvers: Array<() => void> = [];
    mockQuery.mockImplementation(() => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((resolve) => {
        resolvers.push(() => {
          inFlight -= 1;
          resolve([]);
        });
      });
    });

    const dashboardPromise = ViewsDataGetDashboard({});
    await new Promise((resolve) => setTimeout(resolve, 0));

    // All four sections are in flight before any of them resolves
    expect(resolvers).toHaveLength(4);
    expect(maxInFlight).toBe(4);

    for (const resolve of resolvers) {
      resolve();
    }
    await dashboardPromise;
    expect(inFlight).toBe(0);
  });
});
