import { User } from "../model/User";
import {
  DbUtilsAdvisoryXactLock,
  DbUtilsExecSQL,
  DbUtilsIsUniqueViolation,
  DbUtilsQuerySQL,
  DbUtilsGetType,
  DbUtilsTransaction,
} from "../utils/DbUtils";

const USERS_BOOTSTRAP_LOCK_KEY = "planner:users:bootstrap";
const USERS_ADMINS_LOCK_KEY = "planner:users:admins";

export async function UsersDataGet(id: string): Promise<User> {
  const usersRaw = await DbUtilsQuerySQL(
    SQL_QUERIES.GET_USER_BY_ID[DbUtilsGetType()],
    [id],
  );
  if (usersRaw.length === 0) {
    return null;
  }
  return User.fromJson(usersRaw[0]);
}

export async function UsersDataGetByName(name: string): Promise<User> {
  const usersRaw = await DbUtilsQuerySQL(
    SQL_QUERIES.GET_USER_BY_NAME[DbUtilsGetType()],
    [name],
  );
  if (usersRaw.length === 0) {
    return null;
  }
  return User.fromJson(usersRaw[0]);
}

export async function UsersDataList(): Promise<User[]> {
  const usersRaw = await DbUtilsQuerySQL(
    SQL_QUERIES.LIST_USERS[DbUtilsGetType()],
  );
  return usersRaw.map((raw) => User.fromJson(raw));
}

export async function UsersDataAdd(user: User): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.INSERT_USER[DbUtilsGetType()], [
    user.id,
    user.name,
    user.passwordEncrypted,
    user.role,
    user.dateCreated,
  ]);
}

export async function UsersDataUpdatePassword(user: User): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.UPDATE_PASSWORD[DbUtilsGetType()], [
    user.passwordEncrypted,
    user.id,
  ]);
}

/** Updates the role and revokes every outstanding session of the user. */
export async function UsersDataUpdateUser(user: User): Promise<void> {
  await DbUtilsExecSQL(SQL_QUERIES.UPDATE_USER[DbUtilsGetType()], [
    user.role,
    user.id,
  ]);
}

/**
 * Updates the daily notification digest preference of a user. Unlike role and
 * password updates this does not bump tokenVersion: a settings toggle must
 * not log the user out.
 */
export async function UsersDataSetNotificationDigest(
  id: string,
  digest: boolean,
): Promise<void> {
  if (DbUtilsGetType() === "postgres") {
    await DbUtilsExecSQL(SQL_QUERIES.SET_NOTIFICATION_DIGEST.postgres, [
      digest,
      id,
    ]);
  } else {
    await DbUtilsExecSQL(SQL_QUERIES.SET_NOTIFICATION_DIGEST.sqlite, [
      digest ? 1 : 0,
      id,
    ]);
  }
}

/**
 * Stores the dictation translation target preference (null = no
 * translation). Like the digest toggle this must not bump tokenVersion: a
 * settings change cannot log the user out.
 */
export async function UsersDataSetDictationTargetLanguage(
  id: string,
  language: string | null,
): Promise<void> {
  await DbUtilsExecSQL(
    SQL_QUERIES.SET_DICTATION_TARGET_LANGUAGE[DbUtilsGetType()],
    [language, id],
  );
}

/** Toggles the "dictation ready" push without logging the user out. */
export async function UsersDataSetNotificationDictation(
  id: string,
  enabled: boolean,
): Promise<void> {
  if (DbUtilsGetType() === "postgres") {
    await DbUtilsExecSQL(SQL_QUERIES.SET_NOTIFICATION_DICTATION.postgres, [
      enabled,
      id,
    ]);
  } else {
    await DbUtilsExecSQL(SQL_QUERIES.SET_NOTIFICATION_DICTATION.sqlite, [
      enabled ? 1 : 0,
      id,
    ]);
  }
}

/** Stores the "keep audio after transcription" preference of a user. */
export async function UsersDataSetDictationKeepAudio(
  id: string,
  keepAudio: boolean,
): Promise<void> {
  if (DbUtilsGetType() === "postgres") {
    await DbUtilsExecSQL(SQL_QUERIES.SET_DICTATION_KEEP_AUDIO.postgres, [
      keepAudio,
      id,
    ]);
  } else {
    await DbUtilsExecSQL(SQL_QUERIES.SET_DICTATION_KEEP_AUDIO.sqlite, [
      keepAudio ? 1 : 0,
      id,
    ]);
  }
}

/** Ids of the users who opted in to the daily notification digest. */
export async function UsersDataListNotificationDigestOptIn(): Promise<string[]> {
  const rows = await DbUtilsQuerySQL(
    SQL_QUERIES.LIST_DIGEST_OPT_IN[DbUtilsGetType()],
  );
  return rows.map((row) => row.id as string);
}

/**
 * Creates a user inside a transaction that serializes the "is this the first
 * user?" check with the insert, closing the bootstrap race. When the instance
 * is already initialized (`allowWhenInitialized`) the caller is an
 * authenticated admin adding a regular user.
 */
export async function UsersDataBootstrapFirstAdmin(
  user: User,
  allowWhenInitialized: boolean,
): Promise<"created" | "already_initialized" | "duplicate_name"> {
  try {
    return await DbUtilsTransaction(async () => {
      await DbUtilsAdvisoryXactLock(USERS_BOOTSTRAP_LOCK_KEY);
      if (!allowWhenInitialized) {
        const usersRaw = await DbUtilsQuerySQL(
          SQL_QUERIES.LIST_USERS[DbUtilsGetType()],
        );
        if (usersRaw.length > 0) {
          return "already_initialized" as const;
        }
      }
      const existing = await DbUtilsQuerySQL(
        SQL_QUERIES.GET_USER_BY_NAME[DbUtilsGetType()],
        [user.name],
      );
      if (existing.length > 0) {
        return "duplicate_name" as const;
      }
      await DbUtilsExecSQL(SQL_QUERIES.INSERT_USER[DbUtilsGetType()], [
        user.id,
        user.name,
        user.passwordEncrypted,
        user.role,
        user.dateCreated,
      ]);
      return "created" as const;
    });
  } catch (error) {
    if (DbUtilsIsUniqueViolation(error)) {
      return "duplicate_name";
    }
    throw error;
  }
}

/**
 * Updates the role and/or password hash of a user while enforcing the
 * "at least one admin" invariant transactionally. Any applied change bumps
 * tokenVersion (revoking outstanding sessions).
 */
export async function UsersDataAdminUpdate(
  userId: string,
  changes: { role?: "admin" | "user"; passwordEncrypted?: string },
): Promise<
  | { status: "ok"; user: User }
  | { status: "not_found" }
  | { status: "last_admin" }
> {
  return await DbUtilsTransaction(async () => {
    await DbUtilsAdvisoryXactLock(USERS_ADMINS_LOCK_KEY);
    const rows = await DbUtilsQuerySQL(
      SQL_QUERIES.GET_USER_BY_ID[DbUtilsGetType()],
      [userId],
    );
    if (rows.length === 0) {
      return { status: "not_found" as const };
    }
    const current = User.fromJson(rows[0]);
    if (changes.role === "user" && current.role === "admin") {
      const adminCount = await countAdmins();
      if (adminCount <= 1) {
        return { status: "last_admin" as const };
      }
    }
    const hasChange =
      changes.role !== undefined || changes.passwordEncrypted !== undefined;
    if (hasChange) {
      const role = changes.role !== undefined ? changes.role : current.role;
      const passwordEncrypted =
        changes.passwordEncrypted !== undefined
          ? changes.passwordEncrypted
          : current.passwordEncrypted;
      await DbUtilsExecSQL(SQL_QUERIES.UPDATE_ADMIN_FIELDS[DbUtilsGetType()], [
        role,
        passwordEncrypted,
        userId,
      ]);
    }
    const updated = await DbUtilsQuerySQL(
      SQL_QUERIES.GET_USER_BY_ID[DbUtilsGetType()],
      [userId],
    );
    if (updated.length === 0) {
      return { status: "not_found" as const };
    }
    return { status: "ok" as const, user: User.fromJson(updated[0]) };
  });
}

/**
 * Deletes a user (and dependent rows) while enforcing the "at least one
 * admin" invariant transactionally so two concurrent deletes cannot remove
 * the last two admins.
 */
export async function UsersDataDeleteWithGuard(
  userId: string,
): Promise<"deleted" | "not_found" | "last_admin"> {
  return await DbUtilsTransaction(async () => {
    await DbUtilsAdvisoryXactLock(USERS_ADMINS_LOCK_KEY);
    const rows = await DbUtilsQuerySQL(
      SQL_QUERIES.GET_USER_BY_ID[DbUtilsGetType()],
      [userId],
    );
    if (rows.length === 0) {
      return "not_found" as const;
    }
    const target = User.fromJson(rows[0]);
    if (target.role === "admin") {
      const adminCount = await countAdmins();
      if (adminCount <= 1) {
        return "last_admin" as const;
      }
    }
    await deleteUserRows(userId);
    return "deleted" as const;
  });
}

async function countAdmins(): Promise<number> {
  const rows = await DbUtilsQuerySQL(SQL_QUERIES.COUNT_ADMINS[DbUtilsGetType()]);
  return Number(rows[0]?.count ?? 0);
}

/**
 * Deletes the user and every row referencing it that would otherwise be
 * orphaned (task assignments, project access, API key, push subscriptions).
 * Comments are kept (their author is resolved through a join).
 */
export async function UsersDataDelete(id: string): Promise<void> {
  await DbUtilsTransaction(async () => {
    await deleteUserRows(id);
  });
}

async function deleteUserRows(id: string): Promise<void> {
  await DbUtilsExecSQL(
    SQL_QUERIES.DELETE_USER_TASK_ASSIGNEES[DbUtilsGetType()],
    [id],
  );
  await DbUtilsExecSQL(
    SQL_QUERIES.DELETE_USER_PROJECT_USERS[DbUtilsGetType()],
    [id],
  );
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_USER_API_KEYS[DbUtilsGetType()], [
    id,
  ]);
  await DbUtilsExecSQL(
    SQL_QUERIES.DELETE_USER_PUSH_SUBSCRIPTIONS[DbUtilsGetType()],
    [id],
  );
  await DbUtilsExecSQL(
    SQL_QUERIES.DELETE_USER_DICTATION_VOCABULARY[DbUtilsGetType()],
    [id],
  );
  await DbUtilsExecSQL(SQL_QUERIES.DELETE_USER[DbUtilsGetType()], [id]);
}

const SQL_QUERIES = {
  GET_USER_BY_ID: {
    postgres: 'SELECT * FROM users WHERE "id" = $1',
    sqlite: "SELECT * FROM users WHERE id = ?",
  },
  GET_USER_BY_NAME: {
    postgres: 'SELECT * FROM users WHERE "name" = $1',
    sqlite: "SELECT * FROM users WHERE name = ?",
  },
  LIST_USERS: {
    postgres: "SELECT * FROM users",
    sqlite: "SELECT * FROM users",
  },
  INSERT_USER: {
    postgres:
      'INSERT INTO users ("id", "name", "passwordEncrypted", "role", "dateCreated") VALUES ($1, $2, $3, $4, $5)',
    sqlite:
      "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?, ?, ?, ?, ?)",
  },
  UPDATE_USER: {
    postgres:
      'UPDATE users SET "role" = $1, "tokenVersion" = "tokenVersion" + 1 WHERE "id" = $2',
    sqlite: "UPDATE users SET role = ?, tokenVersion = tokenVersion + 1 WHERE id = ?",
  },
  UPDATE_ADMIN_FIELDS: {
    postgres:
      'UPDATE users SET "role" = $1, "passwordEncrypted" = $2, "tokenVersion" = "tokenVersion" + 1 WHERE "id" = $3',
    sqlite:
      "UPDATE users SET role = ?, passwordEncrypted = ?, tokenVersion = tokenVersion + 1 WHERE id = ?",
  },
  COUNT_ADMINS: {
    postgres: "SELECT COUNT(*) AS count FROM users WHERE \"role\" = 'admin'",
    sqlite: "SELECT COUNT(*) AS count FROM users WHERE role = 'admin'",
  },
  UPDATE_PASSWORD: {
    postgres:
      'UPDATE users SET "passwordEncrypted" = $1, "tokenVersion" = "tokenVersion" + 1 WHERE "id" = $2',
    sqlite:
      "UPDATE users SET passwordEncrypted = ?, tokenVersion = tokenVersion + 1 WHERE id = ?",
  },
  SET_NOTIFICATION_DIGEST: {
    postgres: 'UPDATE users SET "notificationDigest" = $1 WHERE "id" = $2',
    sqlite: "UPDATE users SET notificationDigest = ? WHERE id = ?",
  },
  SET_DICTATION_TARGET_LANGUAGE: {
    postgres:
      'UPDATE users SET "dictationTargetLanguage" = $1 WHERE "id" = $2',
    sqlite: "UPDATE users SET dictationTargetLanguage = ? WHERE id = ?",
  },
  SET_NOTIFICATION_DICTATION: {
    postgres: 'UPDATE users SET "notificationDictation" = $1 WHERE "id" = $2',
    sqlite: "UPDATE users SET notificationDictation = ? WHERE id = ?",
  },
  SET_DICTATION_KEEP_AUDIO: {
    postgres: 'UPDATE users SET "dictationKeepAudio" = $1 WHERE "id" = $2',
    sqlite: "UPDATE users SET dictationKeepAudio = ? WHERE id = ?",
  },
  LIST_DIGEST_OPT_IN: {
    postgres: 'SELECT "id" FROM users WHERE "notificationDigest" = TRUE',
    sqlite: "SELECT id FROM users WHERE notificationDigest = 1",
  },
  DELETE_USER: {
    postgres: 'DELETE FROM users WHERE "id" = $1',
    sqlite: "DELETE FROM users WHERE id = ?",
  },
  DELETE_USER_TASK_ASSIGNEES: {
    postgres: 'DELETE FROM task_assignees WHERE "userId" = $1',
    sqlite: "DELETE FROM task_assignees WHERE userId = ?",
  },
  DELETE_USER_PROJECT_USERS: {
    postgres: 'DELETE FROM project_users WHERE "userId" = $1',
    sqlite: "DELETE FROM project_users WHERE userId = ?",
  },
  DELETE_USER_API_KEYS: {
    postgres: 'DELETE FROM api_keys WHERE "userId" = $1',
    sqlite: "DELETE FROM api_keys WHERE userId = ?",
  },
  DELETE_USER_PUSH_SUBSCRIPTIONS: {
    postgres: 'DELETE FROM push_subscriptions WHERE "userId" = $1',
    sqlite: "DELETE FROM push_subscriptions WHERE userId = ?",
  },
  DELETE_USER_DICTATION_VOCABULARY: {
    postgres: 'DELETE FROM dictation_vocabulary WHERE "userId" = $1',
    sqlite: "DELETE FROM dictation_vocabulary WHERE userId = ?",
  },
};
