import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Config } from "../Config";
import {
  DbUtilsClose,
  DbUtilsExecSQL,
  DbUtilsInit,
  DbUtilsQuerySQL,
} from "../utils/DbUtils";
import { RunMigrations } from "../DbMigrations";
import { User } from "../model/User";
import {
  UsersDataAdminUpdate,
  UsersDataBootstrapFirstAdmin,
  UsersDataDeleteWithGuard,
  UsersDataGet,
  UsersDataListNotificationDigestOptIn,
  UsersDataSetDictationTargetLanguage,
  UsersDataSetNotificationDigest,
} from "./UsersData";

/**
 * Integration tests of the per-user notification digest preference against a
 * real SQLite database: persistence and no tokenVersion bump (a settings
 * toggle must not revoke the user's sessions).
 */

const dir = path.join(os.tmpdir(), `planner-users-digest-${Date.now()}`);
const now = new Date().toISOString();

async function insertUser(id: string, role: "admin" | "user" = "user"): Promise<void> {
  await DbUtilsExecSQL(
    "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated, tokenVersion) VALUES (?,?,?,?,?,0)",
    [id, `user-${id}`, "x", role, now],
  );
}

describe("UsersData notification digest (integration)", () => {
  beforeAll(async () => {
    await fs.remove(dir);
    await fs.ensureDir(dir);
    const config = new Config();
    config.DATA_DIR = dir;
    await DbUtilsInit(config);
    await RunMigrations();
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(dir);
  });

  it("should persist the digest preference without bumping tokenVersion", async () => {
    await insertUser("u-digest-persist");

    await UsersDataSetNotificationDigest("u-digest-persist", true);
    let user = await UsersDataGet("u-digest-persist");
    expect(user.notificationDigest).toBe(true);
    expect(user.tokenVersion).toBe(0);

    await UsersDataSetNotificationDigest("u-digest-persist", false);
    user = await UsersDataGet("u-digest-persist");
    expect(user.notificationDigest).toBe(false);
    expect(user.tokenVersion).toBe(0);
  });

  it("should default the digest to false and keep users independent", async () => {
    await insertUser("u-digest-off");
    await insertUser("u-digest-on");
    await UsersDataSetNotificationDigest("u-digest-on", true);

    expect((await UsersDataGet("u-digest-off")).notificationDigest).toBe(
      false,
    );
    expect((await UsersDataGet("u-digest-on")).notificationDigest).toBe(true);
  });

  it("should list only the users who opted in", async () => {
    await insertUser("u-optin-a");
    await insertUser("u-optin-b");
    await insertUser("u-optin-c");
    await UsersDataSetNotificationDigest("u-optin-a", true);
    await UsersDataSetNotificationDigest("u-optin-c", true);

    const optedIn = await UsersDataListNotificationDigestOptIn();
    expect(optedIn).toContain("u-optin-a");
    expect(optedIn).toContain("u-optin-c");
    expect(optedIn).not.toContain("u-optin-b");
  });
});

describe("UsersData dictation target language (integration)", () => {
  const targetDir = path.join(
    os.tmpdir(),
    `planner-users-target-language-${Date.now()}`,
  );

  beforeAll(async () => {
    await fs.remove(targetDir);
    await fs.ensureDir(targetDir);
    const config = new Config();
    config.DATA_DIR = targetDir;
    await DbUtilsInit(config);
    await RunMigrations();
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(targetDir);
  });

  it("should persist the target language without bumping tokenVersion", async () => {
    await insertUser("u-target-persist");

    await UsersDataSetDictationTargetLanguage("u-target-persist", "fr");
    let user = await UsersDataGet("u-target-persist");
    expect(user.dictationTargetLanguage).toBe("fr");
    expect(user.tokenVersion).toBe(0);

    await UsersDataSetDictationTargetLanguage("u-target-persist", null);
    user = await UsersDataGet("u-target-persist");
    expect(user.dictationTargetLanguage).toBeNull();
    expect(user.tokenVersion).toBe(0);
  });

  it("should default the target language to null", async () => {
    await insertUser("u-target-default");

    const user = await UsersDataGet("u-target-default");
    expect(user.dictationTargetLanguage).toBeNull();
  });
});

describe("UsersData bootstrap and admin guards (integration)", () => {
  const guardDir = path.join(
    os.tmpdir(),
    `planner-users-guards-${Date.now()}`,
  );

  function makeUser(
    id: string,
    name: string,
    role: "admin" | "user" = "user",
  ): User {
    const user = new User();
    user.id = id;
    user.name = name;
    user.passwordEncrypted = "hash";
    user.role = role;
    user.dateCreated = now;
    return user;
  }

  beforeAll(async () => {
    await fs.remove(guardDir);
    await fs.ensureDir(guardDir);
    const config = new Config();
    config.DATA_DIR = guardDir;
    await DbUtilsInit(config);
    await RunMigrations();
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(guardDir);
  });

  beforeEach(async () => {
    await DbUtilsExecSQL("DELETE FROM users");
  });

  it("should create the first admin when uninitialized", async () => {
    const result = await UsersDataBootstrapFirstAdmin(
      makeUser("u-bootstrap", "root", "admin"),
      false,
    );
    expect(result).toBe("created");
    const user = await UsersDataGet("u-bootstrap");
    expect(user.role).toBe("admin");
  });

  it("should report already_initialized when a user exists", async () => {
    await UsersDataBootstrapFirstAdmin(
      makeUser("u-first", "root", "admin"),
      false,
    );
    const result = await UsersDataBootstrapFirstAdmin(
      makeUser("u-second", "other", "admin"),
      false,
    );
    expect(result).toBe("already_initialized");
    expect(await UsersDataGet("u-second")).toBeNull();
  });

  it("should allow an admin to add users once initialized and reject duplicate names", async () => {
    await UsersDataBootstrapFirstAdmin(
      makeUser("u-first", "root", "admin"),
      false,
    );
    expect(
      await UsersDataBootstrapFirstAdmin(
        makeUser("u-second", "alice", "user"),
        true,
      ),
    ).toBe("created");
    expect(
      await UsersDataBootstrapFirstAdmin(
        makeUser("u-third", "alice", "user"),
        true,
      ),
    ).toBe("duplicate_name");
    expect(await UsersDataGet("u-third")).toBeNull();
  });

  it("should let exactly one concurrent bootstrap win", async () => {
    const results = await Promise.all([
      UsersDataBootstrapFirstAdmin(
        makeUser("u-race-1", "root-one", "admin"),
        false,
      ),
      UsersDataBootstrapFirstAdmin(
        makeUser("u-race-2", "root-two", "admin"),
        false,
      ),
    ]);
    expect(results.filter((result) => result === "created")).toHaveLength(1);
    expect(
      results.filter((result) => result === "already_initialized"),
    ).toHaveLength(1);
    expect((await DbUtilsQuerySQL("SELECT id FROM users")).length).toBe(1);
  });

  it("should report not_found when the admin-updated user does not exist", async () => {
    expect(
      await UsersDataAdminUpdate("missing", { role: "admin" }),
    ).toEqual({ status: "not_found" });
  });

  it("should update role and revoke sessions", async () => {
    await insertUser("u-role", "admin");
    await insertUser("u-role-other", "admin");
    const result = await UsersDataAdminUpdate("u-role", { role: "user" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.user.role).toBe("user");
      expect(result.user.tokenVersion).toBe(1);
    }
  });

  it("should update the password hash and revoke sessions", async () => {
    await insertUser("u-pass", "user");
    const result = await UsersDataAdminUpdate("u-pass", {
      passwordEncrypted: "new-hash",
    });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.user.passwordEncrypted).toBe("new-hash");
      expect(result.user.tokenVersion).toBe(1);
    }
  });

  it("should refuse to demote the last admin", async () => {
    await insertUser("u-only-admin", "admin");
    expect(
      await UsersDataAdminUpdate("u-only-admin", { role: "user" }),
    ).toEqual({ status: "last_admin" });
    expect((await UsersDataGet("u-only-admin")).role).toBe("admin");
  });

  it("should allow demoting an admin when another admin remains", async () => {
    await insertUser("u-admin-a", "admin");
    await insertUser("u-admin-b", "admin");
    const result = await UsersDataAdminUpdate("u-admin-a", { role: "user" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.user.role).toBe("user");
    }
    expect((await UsersDataGet("u-admin-b")).role).toBe("admin");
  });

  it("should keep at least one admin under concurrent demotions", async () => {
    await insertUser("u-admin-a", "admin");
    await insertUser("u-admin-b", "admin");
    const results = await Promise.all([
      UsersDataAdminUpdate("u-admin-a", { role: "user" }),
      UsersDataAdminUpdate("u-admin-b", { role: "user" }),
    ]);
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results.filter((r) => r.status === "last_admin")).toHaveLength(1);
    const remaining = await DbUtilsQuerySQL(
      "SELECT id FROM users WHERE role = 'admin'",
    );
    expect(remaining).toHaveLength(1);
  });

  it("should report not_found deleting a missing user", async () => {
    expect(await UsersDataDeleteWithGuard("missing")).toBe("not_found");
  });

  it("should refuse to delete the last admin", async () => {
    await insertUser("u-only-admin", "admin");
    expect(await UsersDataDeleteWithGuard("u-only-admin")).toBe("last_admin");
    expect(await UsersDataGet("u-only-admin")).not.toBeNull();
  });

  it("should delete a non-admin user", async () => {
    await insertUser("u-delete", "user");
    expect(await UsersDataDeleteWithGuard("u-delete")).toBe("deleted");
    expect(await UsersDataGet("u-delete")).toBeNull();
  });

  it("should keep at least one admin under concurrent deletes", async () => {
    await insertUser("u-admin-a", "admin");
    await insertUser("u-admin-b", "admin");
    const results = await Promise.all([
      UsersDataDeleteWithGuard("u-admin-a"),
      UsersDataDeleteWithGuard("u-admin-b"),
    ]);
    expect(results.filter((r) => r === "deleted")).toHaveLength(1);
    expect(results.filter((r) => r === "last_admin")).toHaveLength(1);
    const remaining = await DbUtilsQuerySQL(
      "SELECT id FROM users WHERE role = 'admin'",
    );
    expect(remaining).toHaveLength(1);
  });
});
