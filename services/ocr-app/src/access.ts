import ADODB from "node-adodb";
import { OcrError } from "@common-ocr/shared";

export interface AccessDb {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
}

function buildConnectionString(accessDbPath: string): string {
  return `Provider=Microsoft.ACE.OLEDB.12.0;Data Source=${accessDbPath};Persist Security Info=False;`;
}

export function createAccessDb(accessDbPath: string): AccessDb {
  const connectionString = buildConnectionString(accessDbPath);
  const connection = ADODB.open(connectionString);

  return {
    async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
      const expandedSql = expandParams(sql, params);
      return (await connection.query(expandedSql)) as T[];
    },
    async execute(sql: string, params: unknown[] = []): Promise<void> {
      const expandedSql = expandParams(sql, params);
      await connection.execute(expandedSql);
    }
  };
}

function escapeValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) {
    const s = value.toISOString().replace("T", " ").replace("Z", "");
    return `#${s}#`;
  }
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  return `'${JSON.stringify(value).replaceAll("'", "''")}'`;
}

function expandParams(sql: string, params: unknown[]): string {
  let i = 0;
  return sql.replaceAll("?", () => {
    const value = params[i++];
    return escapeValue(value);
  });
}

async function safeExecute(db: AccessDb, sql: string): Promise<void> {
  try {
    await db.execute(sql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already exists/i.test(msg)) return;
    throw new OcrError({
      code: "PROVIDER_BUG",
      message: `Access schema init failed: ${msg}`,
      httpStatus: 500,
      cause: err
    });
  }
}

export async function initSchema(db: AccessDb): Promise<void> {
  await safeExecute(
    db,
    "CREATE TABLE SchemaMigrations (version LONG NOT NULL, applied_at DATETIME NOT NULL)"
  );

  await safeExecute(
    db,
    "CREATE TABLE SystemConfig (id AUTOINCREMENT PRIMARY KEY, config_version LONG NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)"
  );

  await safeExecute(
    db,
    "CREATE TABLE ApiKeys (id AUTOINCREMENT PRIMARY KEY, api_key TEXT(128) NOT NULL, name TEXT(128) NOT NULL, enabled YESNO NOT NULL, created_at DATETIME NOT NULL, UNIQUE (api_key))"
  );

  await safeExecute(
    db,
    "CREATE TABLE Platforms (id AUTOINCREMENT PRIMARY KEY, provider_code TEXT(64) NOT NULL, name TEXT(128) NOT NULL, enabled YESNO NOT NULL, base_endpoint TEXT(255), region TEXT(64), priority LONG NOT NULL, weight LONG NOT NULL, timeout_ms LONG NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, UNIQUE (provider_code))"
  );

  await safeExecute(
    db,
    "CREATE TABLE Credentials (id AUTOINCREMENT PRIMARY KEY, platform_id LONG NOT NULL, enc_json LONGTEXT NOT NULL, updated_at DATETIME NOT NULL)"
  );

  await safeExecute(
    db,
    "CREATE TABLE QuotaPolicies (id TEXT(36) NOT NULL, provider_code TEXT(64) NOT NULL, capability TEXT(64) NOT NULL, unit TEXT(16) NOT NULL, free_daily_limit LONG, free_monthly_limit LONG, free_total_limit LONG, valid_from DATETIME, valid_to DATETIME, reset_policy TEXT(16) NOT NULL, qps_limit LONG, rpm_limit LONG, language_support LONGTEXT NOT NULL, accuracy_tier TEXT(16) NOT NULL, cost_per_unit DOUBLE, notes LONGTEXT, PRIMARY KEY (id))"
  );

  await safeExecute(
    db,
    "CREATE TABLE UsageCounters (id AUTOINCREMENT PRIMARY KEY, provider_code TEXT(64) NOT NULL, capability TEXT(64) NOT NULL, period_type TEXT(16) NOT NULL, period_key TEXT(32) NOT NULL, used_count LONG NOT NULL, updated_at DATETIME NOT NULL)"
  );

  await safeExecute(
    db,
    "CREATE TABLE UsageLog (id AUTOINCREMENT PRIMARY KEY, request_id TEXT(64) NOT NULL, provider_code TEXT(64), capability TEXT(64), success YESNO NOT NULL, latency_ms LONG, quota_unit TEXT(16), quota_used LONG, created_at DATETIME NOT NULL, error_code TEXT(32), error_message LONGTEXT)"
  );

  await safeExecute(
    db,
    "CREATE TABLE Jobs (id TEXT(64) NOT NULL, status TEXT(16) NOT NULL, request_id TEXT(64) NOT NULL, payload_json LONGTEXT NOT NULL, result_json LONGTEXT, error_json LONGTEXT, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (id))"
  );

  const rows = await db.query<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM SystemConfig");
  if (!rows[0] || rows[0].cnt === 0) {
    const now = new Date();
    await db.execute(
      "INSERT INTO SystemConfig (config_version, created_at, updated_at) VALUES (?, ?, ?)",
      [0, now, now]
    );
  }
}
