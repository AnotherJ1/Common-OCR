import fs from "node:fs/promises";
import path from "node:path";
import { decryptJson, encryptJson, requireMasterKey, OcrError } from "@common-ocr/shared";
import { createAccessDb, initSchema, type AccessDb } from "./access.js";

type PlatformRow = {
  id: number;
  provider_code: string;
  name: string;
  enabled: boolean;
  base_endpoint?: string | null;
  region?: string | null;
  priority: number;
  weight: number;
  timeout_ms: number;
  created_at: string;
  updated_at: string;
};

type StoreData = {
  schemaVersion: number;
  systemConfig: { configVersion: number; createdAt: string; updatedAt: string };
  nextIds: { platformId: number; apiKeyId: number; usageCounterId: number; usageLogId: number };
  platforms: PlatformRow[];
  credentials: Array<{ id: number; platform_id: number; enc_json: string; updated_at: string }>;
  apiKeys: Array<{ id: number; api_key: string; name: string; enabled: boolean; created_at: string }>;
  quotaPolicies: any[];
  usageCounters: Array<{
    id: number;
    provider_code: string;
    capability: string;
    period_type: string;
    period_key: string;
    used_count: number;
    updated_at: string;
  }>;
  usageLog: Array<any>;
  jobs: Array<any>;
};

export interface Store {
  init(): Promise<void>;
  getConfigVersion(): Promise<number>;
  bumpConfigVersion(): Promise<number>;
  listPlatforms(): Promise<PlatformRow[]>;
  createPlatform(input: {
    providerCode: string;
    name: string;
    enabled: boolean;
    baseEndpoint?: string | null;
    region?: string | null;
    priority: number;
    weight: number;
    timeoutMs: number;
  }): Promise<{ version: number; platform: PlatformRow }>;
  updatePlatform(
    id: number,
    input: Partial<{
      name: string;
      enabled: boolean | null;
      baseEndpoint?: string | null;
      region?: string | null;
      priority: number | null;
      weight: number | null;
      timeoutMs: number | null;
    }>
  ): Promise<{ version: number; platform: PlatformRow }>;
  getCredentials(platformId: number): Promise<Record<string, string> | null>;
  setCredentials(platformId: number, credentials: Record<string, string>): Promise<number>;
  listApiKeys(): Promise<Array<{ id: number; api_key: string; name: string; enabled: boolean; created_at: string }>>;
  createApiKey(input: { apiKey: string; name: string; enabled: boolean }): Promise<void>;
  listQuotaPolicies(): Promise<any[]>;
  createQuotaPolicy(input: any): Promise<number>;
  listUsageCounters(filter: any): Promise<any[]>;
  incrementUsageCounter(input: {
    providerCode: string;
    capability: string;
    periodType: string;
    periodKey: string;
    delta: number;
  }): Promise<void>;
  addUsageLog(row: any): Promise<void>;
  listUsageLogs(limit: number): Promise<any[]>;
  listJobs(filter: { status?: string; limit?: number }): Promise<any[]>;
  getJob(id: string): Promise<any | null>;
  createJob(input: { id: string; requestId: string; payloadJson: string }): Promise<void>;
  updateJob(id: string, patch: { status?: string | null; resultJson?: string | null; errorJson?: string | null }): Promise<void>;
}

export async function createStore(): Promise<Store> {
  const storeMode = (process.env.STORE_MODE ?? "json").toLowerCase();
  const defaultPath = storeMode === "json" 
    ? path.join(process.cwd(), "data", "common-ocr.json")
    : path.join(process.cwd(), "data", "common-ocr.accdb");
    
  const accessDbPath = process.env.ACCESS_DB_PATH ?? defaultPath;
  const masterKey = requireMasterKey();

  if (storeMode === "json") {
    return createJsonStore(accessDbPath, masterKey);
  }

  const db = createAccessDb(accessDbPath);
  return createAccessStore(db, masterKey);
}

function nowIso(): string {
  return new Date().toISOString();
}

function createJsonStore(filePath: string, masterKey: Buffer): Store {
  let cache: StoreData | null = null;
  let saving: Promise<void> = Promise.resolve();

  async function load(): Promise<StoreData> {
    if (cache) return cache;
    try {
      const raw = await fs.readFile(filePath, "utf8");
      cache = JSON.parse(raw) as StoreData;
      return cache;
    } catch {
      const createdAt = nowIso();
      cache = {
        schemaVersion: 1,
        systemConfig: { configVersion: 0, createdAt, updatedAt: createdAt },
        nextIds: { platformId: 1, apiKeyId: 1, usageCounterId: 1, usageLogId: 1 },
        platforms: [],
        credentials: [],
        apiKeys: [],
        quotaPolicies: [],
        usageCounters: [],
        usageLog: [],
        jobs: []
      };
      await save();
      return cache;
    }
  }

  async function save(): Promise<void> {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const data = cache ?? (await load());
    saving = saving.then(() => fs.writeFile(filePath, JSON.stringify(data, null, 2), "utf8"));
    await saving;
  }

  return {
    async init() {
      const d = await load();
      // 补全缺失的默认平台
      const ts = nowIso();
      const defaultPlatforms = [
        { code: "baidu", name: "百度智能云 OCR", priority: 1 },
        { code: "tencent", name: "腾讯云 OCR", priority: 2 },
        { code: "azure", name: "Azure AI Vision", priority: 3 },
        { code: "ocrspace", name: "OCR.space", priority: 4 },
        { code: "aliyun", name: "阿里云 OCR", priority: 5 },
        { code: "huawei", name: "华为云 OCR", priority: 6 },
        { code: "jdcloud", name: "京东云 OCR", priority: 7 },
        { code: "aws_textract", name: "AWS Textract", priority: 8 }
      ];

      const existingCodes = new Set(d.platforms.map(p => p.provider_code));
      let added = false;
      for (const p of defaultPlatforms) {
        if (existingCodes.has(p.code)) continue;
        const id = d.nextIds.platformId++;
        d.platforms.push({
          id,
          provider_code: p.code,
          name: p.name,
          enabled: true,
          priority: p.priority,
          weight: 100,
          timeout_ms: 10000,
          created_at: ts,
          updated_at: ts
        });
        added = true;
      }
      if (added) {
        d.systemConfig.configVersion += 1;
        d.systemConfig.updatedAt = ts;
      }
      await save();
    },
    async getConfigVersion() {
      const d = await load();
      return d.systemConfig.configVersion;
    },
    async bumpConfigVersion() {
      const d = await load();
      d.systemConfig.configVersion += 1;
      d.systemConfig.updatedAt = nowIso();
      await save();
      return d.systemConfig.configVersion;
    },
    async listPlatforms() {
      const d = await load();
      return d.platforms.slice().sort((a, b) => a.priority - b.priority || a.id - b.id);
    },
    async createPlatform(input) {
      const d = await load();
      const id = d.nextIds.platformId++;
      const ts = nowIso();
      const row: PlatformRow = {
        id,
        provider_code: input.providerCode,
        name: input.name,
        enabled: input.enabled,
        base_endpoint: input.baseEndpoint ?? null,
        region: input.region ?? null,
        priority: input.priority,
        weight: input.weight,
        timeout_ms: input.timeoutMs,
        created_at: ts,
        updated_at: ts
      };
      const existingIdx = d.platforms.findIndex((p) => p.provider_code === row.provider_code);
      if (existingIdx >= 0) d.platforms.splice(existingIdx, 1);
      d.platforms.push(row);
      const version = await this.bumpConfigVersion();
      await save();
      return { version, platform: row };
    },
    async updatePlatform(id, input) {
      const d = await load();
      const row = d.platforms.find((p) => p.id === id);
      if (!row) throw new OcrError({ code: "BAD_REQUEST", message: "Platform not found", httpStatus: 404 });
      if (input.name !== undefined && input.name !== null) row.name = input.name;
      if (input.enabled !== undefined && input.enabled !== null) row.enabled = input.enabled;
      if (input.baseEndpoint !== undefined) row.base_endpoint = input.baseEndpoint;
      if (input.region !== undefined) row.region = input.region;
      if (input.priority !== undefined && input.priority !== null) row.priority = input.priority;
      if (input.weight !== undefined && input.weight !== null) row.weight = input.weight;
      if (input.timeoutMs !== undefined && input.timeoutMs !== null) row.timeout_ms = input.timeoutMs;
      row.updated_at = nowIso();
      const version = await this.bumpConfigVersion();
      await save();
      return { version, platform: row };
    },
    async getCredentials(platformId) {
      const d = await load();
      const cred = d.credentials
        .filter((c) => c.platform_id === platformId)
        .sort((a, b) => b.id - a.id)[0];
      if (!cred) return null;
      return decryptJson<Record<string, string>>(cred.enc_json, masterKey);
    },
    async setCredentials(platformId, credentials) {
      const d = await load();
      const id = (d.credentials.at(-1)?.id ?? 0) + 1;
      d.credentials.push({ id, platform_id: platformId, enc_json: encryptJson(credentials, masterKey), updated_at: nowIso() });
      const version = await this.bumpConfigVersion();
      await save();
      return version;
    },
    async listApiKeys() {
      const d = await load();
      return d.apiKeys.slice().sort((a, b) => b.id - a.id);
    },
    async createApiKey(input) {
      const d = await load();
      const exists = d.apiKeys.find((k) => k.api_key === input.apiKey);
      if (exists) return;
      const id = d.nextIds.apiKeyId++;
      d.apiKeys.push({ id, api_key: input.apiKey, name: input.name, enabled: input.enabled, created_at: nowIso() });
      await save();
    },
    async listQuotaPolicies() {
      const d = await load();
      return d.quotaPolicies;
    },
    async createQuotaPolicy(input) {
      const d = await load();
      d.quotaPolicies.push(input);
      const version = await this.bumpConfigVersion();
      await save();
      return version;
    },
    async listUsageCounters(filter) {
      const d = await load();
      return d.usageCounters
        .filter((c) => {
          if (filter.providerCode && c.provider_code !== filter.providerCode) return false;
          if (filter.capability && c.capability !== filter.capability) return false;
          if (filter.periodType && c.period_type !== filter.periodType) return false;
          if (filter.periodKey && c.period_key !== filter.periodKey) return false;
          return true;
        })
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    },
    async incrementUsageCounter(input) {
      const d = await load();
      const row = d.usageCounters.find(
        (c) =>
          c.provider_code === input.providerCode &&
          c.capability === input.capability &&
          c.period_type === input.periodType &&
          c.period_key === input.periodKey
      );
      if (row) {
        row.used_count += input.delta;
        row.updated_at = nowIso();
      } else {
        const id = d.nextIds.usageCounterId++;
        d.usageCounters.push({
          id,
          provider_code: input.providerCode,
          capability: input.capability,
          period_type: input.periodType,
          period_key: input.periodKey,
          used_count: input.delta,
          updated_at: nowIso()
        });
      }
      await save();
    },
    async addUsageLog(row) {
      const d = await load();
      d.usageLog.push({ id: d.nextIds.usageLogId++, ...row, created_at: nowIso() });
      await save();
    },
    async listUsageLogs(limit) {
      const d = await load();
      return d.usageLog.slice(-limit).reverse();
    },
    async listJobs(filter) {
      const d = await load();
      const limit = Math.min(filter.limit ?? 50, 200);
      let jobs = d.jobs.slice();
      if (filter.status) jobs = jobs.filter((j) => j.status === filter.status);
      jobs.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
      return jobs.slice(0, limit);
    },
    async getJob(id) {
      const d = await load();
      return d.jobs.find((j) => j.id === id) ?? null;
    },
    async createJob(input) {
      const d = await load();
      const now = nowIso();
      d.jobs.push({
        id: input.id,
        status: "queued",
        request_id: input.requestId,
        payload_json: input.payloadJson,
        result_json: null,
        error_json: null,
        created_at: now,
        updated_at: now
      });
      await save();
    },
    async updateJob(id, patch) {
      const d = await load();
      const job = d.jobs.find((j) => j.id === id);
      if (!job) return;
      if (patch.status !== undefined && patch.status !== null) job.status = patch.status;
      if (patch.resultJson !== undefined) job.result_json = patch.resultJson;
      if (patch.errorJson !== undefined) job.error_json = patch.errorJson;
      job.updated_at = nowIso();
      await save();
    }
  };
}

function createAccessStore(db: AccessDb, masterKey: Buffer): Store {
  return {
    async init() {
      await initSchema(db);
    },
    async getConfigVersion() {
      const rows = await db.query<{ config_version: number }>(
        "SELECT TOP 1 config_version FROM SystemConfig ORDER BY id ASC"
      );
      return rows[0]?.config_version ?? 0;
    },
    async bumpConfigVersion() {
      const now = new Date();
      const current = await db.query<{ config_version: number }>(
        "SELECT TOP 1 config_version FROM SystemConfig ORDER BY id ASC"
      );
      const next = (current[0]?.config_version ?? 0) + 1;
      await db.execute("UPDATE SystemConfig SET config_version = ?, updated_at = ?", [next, now]);
      return next;
    },
    async listPlatforms() {
      return await db.query<PlatformRow>(
        "SELECT id, provider_code, name, enabled, base_endpoint, region, priority, weight, timeout_ms, created_at, updated_at FROM Platforms ORDER BY priority ASC, id ASC"
      );
    },
    async createPlatform(input) {
      const now = new Date();
      await db.execute(
        "INSERT INTO Platforms (provider_code, name, enabled, base_endpoint, region, priority, weight, timeout_ms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          input.providerCode,
          input.name,
          input.enabled,
          input.baseEndpoint ?? null,
          input.region ?? null,
          input.priority,
          input.weight,
          input.timeoutMs,
          now,
          now
        ]
      );
      const version = await this.bumpConfigVersion();
      const rows = await db.query<PlatformRow>(
        "SELECT TOP 1 id, provider_code, name, enabled, base_endpoint, region, priority, weight, timeout_ms, created_at, updated_at FROM Platforms WHERE provider_code = ? ORDER BY id DESC",
        [input.providerCode]
      );
      return { version, platform: rows[0] };
    },
    async updatePlatform(id, input) {
      const now = new Date();
      await db.execute(
        "UPDATE Platforms SET name = COALESCE(?, name), enabled = COALESCE(?, enabled), base_endpoint = COALESCE(?, base_endpoint), region = COALESCE(?, region), priority = COALESCE(?, priority), weight = COALESCE(?, weight), timeout_ms = COALESCE(?, timeout_ms), updated_at = ? WHERE id = ?",
        [
          input.name ?? null,
          input.enabled ?? null,
          input.baseEndpoint ?? null,
          input.region ?? null,
          input.priority ?? null,
          input.weight ?? null,
          input.timeoutMs ?? null,
          now,
          id
        ]
      );
      const version = await this.bumpConfigVersion();
      const rows = await db.query<PlatformRow>(
        "SELECT TOP 1 id, provider_code, name, enabled, base_endpoint, region, priority, weight, timeout_ms, created_at, updated_at FROM Platforms WHERE id = ?",
        [id]
      );
      return { version, platform: rows[0] };
    },
    async getCredentials(platformId) {
      const rows = await db.query<{ enc_json: string }>(
        "SELECT TOP 1 enc_json FROM Credentials WHERE platform_id = ? ORDER BY id DESC",
        [platformId]
      );
      if (!rows[0]) return null;
      return decryptJson<Record<string, string>>(rows[0].enc_json, masterKey);
    },
    async setCredentials(platformId, credentials) {
      const now = new Date();
      const enc = encryptJson(credentials, masterKey);
      await db.execute("INSERT INTO Credentials (platform_id, enc_json, updated_at) VALUES (?, ?, ?)", [
        platformId,
        enc,
        now
      ]);
      return await this.bumpConfigVersion();
    },
    async listApiKeys() {
      return await db.query(
        "SELECT id, api_key, name, enabled, created_at FROM ApiKeys ORDER BY id DESC"
      );
    },
    async createApiKey(input) {
      const now = new Date();
      await db
        .execute("INSERT INTO ApiKeys (api_key, name, enabled, created_at) VALUES (?, ?, ?, ?)", [
          input.apiKey,
          input.name,
          input.enabled,
          now
        ])
        .catch(() => undefined);
    },
    async listQuotaPolicies() {
      return await db.query("SELECT * FROM QuotaPolicies ORDER BY provider_code ASC, capability ASC");
    },
    async createQuotaPolicy(input) {
      await db.execute(
        "INSERT INTO QuotaPolicies (id, provider_code, capability, unit, free_daily_limit, free_monthly_limit, free_total_limit, valid_from, valid_to, reset_policy, qps_limit, rpm_limit, language_support, accuracy_tier, cost_per_unit, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          input.id,
          input.providerCode,
          input.capability,
          input.unit,
          input.freeDailyLimit ?? null,
          input.freeMonthlyLimit ?? null,
          input.freeTotalLimit ?? null,
          input.validFrom ?? null,
          input.validTo ?? null,
          input.resetPolicy,
          input.qpsLimit ?? null,
          input.rpmLimit ?? null,
          JSON.stringify(input.languageSupport ?? []),
          input.accuracyTier ?? "unknown",
          input.costPerUnit ?? null,
          input.notes ?? null
        ]
      );
      return await this.bumpConfigVersion();
    },
    async listUsageCounters(filter) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.providerCode) {
        where.push("provider_code = ?");
        params.push(filter.providerCode);
      }
      if (filter.capability) {
        where.push("capability = ?");
        params.push(filter.capability);
      }
      if (filter.periodType) {
        where.push("period_type = ?");
        params.push(filter.periodType);
      }
      if (filter.periodKey) {
        where.push("period_key = ?");
        params.push(filter.periodKey);
      }
      const sql =
        "SELECT provider_code, capability, period_type, period_key, used_count, updated_at FROM UsageCounters" +
        (where.length > 0 ? " WHERE " + where.join(" AND ") : "") +
        " ORDER BY updated_at DESC";
      return await db.query(sql, params);
    },
    async incrementUsageCounter(input) {
      const now = new Date();
      const rows = await db.query<{ id: number; used_count: number }>(
        "SELECT TOP 1 id, used_count FROM UsageCounters WHERE provider_code = ? AND capability = ? AND period_type = ? AND period_key = ? ORDER BY id DESC",
        [input.providerCode, input.capability, input.periodType, input.periodKey]
      );
      if (rows[0]) {
        await db.execute("UPDATE UsageCounters SET used_count = ?, updated_at = ? WHERE id = ?", [
          rows[0].used_count + input.delta,
          now,
          rows[0].id
        ]);
      } else {
        await db.execute(
          "INSERT INTO UsageCounters (provider_code, capability, period_type, period_key, used_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          [input.providerCode, input.capability, input.periodType, input.periodKey, input.delta, now]
        );
      }
    },
    async addUsageLog(row) {
      const now = new Date();
      await db.execute(
        "INSERT INTO UsageLog (request_id, provider_code, capability, success, latency_ms, quota_unit, quota_used, created_at, error_code, error_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          row.requestId,
          row.providerCode ?? null,
          row.capability ?? null,
          row.success,
          row.latencyMs ?? null,
          row.quotaUnit ?? null,
          row.quotaUsed ?? null,
          now,
          row.errorCode ?? null,
          row.errorMessage ?? null
        ]
      );
    },
    async listUsageLogs(limit) {
      return await db.query(
        `SELECT TOP ${limit} id, request_id, provider_code, capability, success, latency_ms, quota_unit, quota_used, created_at, error_code, error_message FROM UsageLog ORDER BY id DESC`
      );
    },
    async listJobs(filter) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.status) {
        where.push("status = ?");
        params.push(filter.status);
      }
      const limit = Math.min(filter.limit ?? 50, 200);
      const sql =
        `SELECT TOP ${limit} id, status, request_id, payload_json, result_json, error_json, created_at, updated_at FROM Jobs` +
        (where.length > 0 ? " WHERE " + where.join(" AND ") : "") +
        " ORDER BY created_at ASC";
      return await db.query(sql, params);
    },
    async getJob(id) {
      const rows = await db.query(
        "SELECT TOP 1 id, status, request_id, payload_json, result_json, error_json, created_at, updated_at FROM Jobs WHERE id = ?",
        [id]
      );
      return rows[0] ?? null;
    },
    async createJob(input) {
      const now = new Date();
      await db.execute(
        "INSERT INTO Jobs (id, status, request_id, payload_json, result_json, error_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [input.id, "queued", input.requestId, input.payloadJson, null, null, now, now]
      );
    },
    async updateJob(id, patch) {
      const now = new Date();
      await db.execute(
        "UPDATE Jobs SET status = COALESCE(?, status), result_json = COALESCE(?, result_json), error_json = COALESCE(?, error_json), updated_at = ? WHERE id = ?",
        [patch.status ?? null, patch.resultJson ?? null, patch.errorJson ?? null, now, id]
      );
    }
  };
}

