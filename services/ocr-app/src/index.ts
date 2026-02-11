import "dotenv/config";
import Fastify from "fastify";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import client from "prom-client";
import { OcrError, asOcrError, type ProviderCode } from "@common-ocr/shared";
import { createStore } from "./store.js";
import { getAdapter } from "./adapters/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number.parseInt(process.env.PORT ?? "7000", 10);
const initToken = process.env.INIT_TOKEN ?? "";

const server = Fastify({
  logger: true
});

client.collectDefaultMetrics();

// 1. Plugins
await server.register(cors, { origin: true });
await server.register(multipart, {
  limits: {
    fileSize: 10 * 1024 * 1024
  }
});

// 2. Initialize Store
if (!fs.existsSync("data")) fs.mkdirSync("data");
const store = await createStore();

// 3. OCR Logic (Combined from scheduler-engine)
async function checkQuota(provider: string, capability: string): Promise<boolean> {
  const policies = await store.listQuotaPolicies();
  const policy = policies.find((p) => p.provider_code === provider && p.capability === capability);
  if (!policy) return true;

  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const monthKey = now.toISOString().slice(0, 7);

  const counters = await store.listUsageCounters({ providerCode: provider, capability });

  if (policy.free_daily_limit != null) {
    const dayCounter = counters.find((c) => c.period_type === "daily" && c.period_key === dayKey);
    if ((dayCounter?.used_count ?? 0) >= policy.free_daily_limit) return false;
  }
  if (policy.free_monthly_limit != null) {
    const monthCounter = counters.find((c) => c.period_type === "monthly" && c.period_key === monthKey);
    if ((monthCounter?.used_count ?? 0) >= policy.free_monthly_limit) return false;
  }
  if (policy.free_total_limit != null) {
    const totalCounter = counters.find((c) => c.period_type === "total" && c.period_key === "all");
    if ((totalCounter?.used_count ?? 0) >= policy.free_total_limit) return false;
  }

  return true;
}

async function processImage(args: {
  requestId: string;
  imageBase64: string;
  mimeType?: string;
  language?: string;
  provider?: string;
}) {
  const imageBuffer = Buffer.from(args.imageBase64, "base64");
  let platforms = (await store.listPlatforms()).filter((p) => p.enabled);
  
  // If specific provider requested, filter others
  if (args.provider) {
    platforms = platforms.filter(p => p.provider_code === args.provider);
    if (platforms.length === 0) {
      throw new OcrError({ code: "BAD_REQUEST", message: `Provider ${args.provider} not found or disabled`, httpStatus: 400 });
    }
  } else {
    platforms.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  }

  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const monthKey = now.toISOString().slice(0, 7);

  const errors: Array<{ provider: string; error_code: string; message: string }> = [];

  for (const p of platforms) {
    const provider = String(p.provider_code) as ProviderCode;
    const capability = args.mimeType === "application/pdf" ? "pdf" : "general_text";

    if (!(await checkQuota(provider, capability))) {
      server.log.warn({ provider, capability }, "Quota exceeded, skipping");
      continue;
    }

    const timeoutMs = Number(p.timeout_ms ?? 5000);
    const credentials = await store.getCredentials(p.id);
    if (!credentials || !Object.values(credentials).some(v => typeof v === "string" && v.trim() !== "")) continue;

    server.log.info({
      msg: "OCR Request Start",
      provider,
      requestId: args.requestId,
      hasCredentials: !!credentials
    });

    try {
      const adapter = getAdapter(provider);
      const result = await adapter.recognizeImageSync({
        requestId: args.requestId,
        imageBuffer,
        mimeType: args.mimeType ?? "application/octet-stream",
        options: { language: args.language, timeoutMs },
        context: { provider, credentials }
      });

      server.log.info({ 
        msg: "OCR Request Success", 
        provider, 
        requestId: args.requestId,
        latency: `${result.latencyMs}ms`,
        result: {
          textLength: result.text.length,
          text: result.text.substring(0, 100) + (result.text.length > 100 ? "..." : "")
        }
      });

      await store.addUsageLog({
        requestId: args.requestId,
        providerCode: provider,
        capability: result.capability,
        success: true,
        latencyMs: result.latencyMs,
        quotaUnit: result.quotaUsed.unit,
        quotaUsed: result.quotaUsed.used
      });

      const increment = (type: string, key: string) =>
        store.incrementUsageCounter({
          providerCode: provider,
          capability: result.capability,
          periodType: type,
          periodKey: key,
          delta: result.quotaUsed.used
        });

      await increment("daily", dayKey);
      await increment("monthly", monthKey);
      await increment("total", "all");

      return result;
    } catch (err) {
      const ocrErr = asOcrError(err);
      errors.push({ provider, error_code: ocrErr.code, message: ocrErr.message });

      await store.addUsageLog({
        requestId: args.requestId,
        providerCode: provider,
        capability: "general_text",
        success: false,
        errorCode: ocrErr.code,
        errorMessage: ocrErr.message
      }).catch(() => undefined);

      if (["TIMEOUT", "PROVIDER_UNAVAILABLE", "RATE_LIMITED", "QUOTA_EXCEEDED"].includes(ocrErr.code)) {
        continue;
      }
      throw ocrErr;
    }
  }

  throw new OcrError({
    code: "PROVIDER_UNAVAILABLE",
    message: errors.length > 0 ? JSON.stringify(errors) : "No available provider",
    httpStatus: 503
  });
}

// 4. API Routes (Consolidated)

// Rate Limiting
const rateLimit = {
  capacity: 10,
  refillPerSec: 10,
  buckets: new Map<string, { tokens: number; lastMs: number }>()
};

function allowRequest(ip: string): boolean {
  const now = Date.now();
  const bucket = rateLimit.buckets.get(ip) ?? { tokens: rateLimit.capacity, lastMs: now };
  const elapsed = Math.max(0, now - bucket.lastMs) / 1000;
  const refill = elapsed * rateLimit.refillPerSec;
  bucket.tokens = Math.min(rateLimit.capacity, bucket.tokens + refill);
  bucket.lastMs = now;
  if (bucket.tokens < 1) {
    rateLimit.buckets.set(ip, bucket);
    return false;
  }
  bucket.tokens -= 1;
  rateLimit.buckets.set(ip, bucket);
  return true;
}

// Auth Hook (已移除鉴权限制)
server.addHook("preHandler", async (req) => {
  const ip = req.ip;
  if (!allowRequest(ip)) throw new OcrError({ code: "RATE_LIMITED", message: "Too many requests", httpStatus: 429 });
});

// Admin & Config Routes
server.post("/admin/init", async () => {
  await store.init();
  return { ok: true };
});

server.get("/platforms", async () => {
  const platforms = await store.listPlatforms();
  const results = [];
  for (const p of platforms) {
    const creds = await store.getCredentials(p.id);
    const hasCredentials = !!creds && Object.values(creds).some(v => typeof v === "string" && v.trim() !== "");
    results.push({ ...p, hasCredentials });
  }
  return results;
});
server.post("/platforms", async (req: any) => store.createPlatform(req.body));
server.put("/platforms/:id", async (req: any) => store.updatePlatform(Number(req.params.id), req.body));
server.get("/platforms/:id/credentials", async (req: any) => ({ credentials: await store.getCredentials(Number(req.params.id)) }));
server.put("/platforms/:id/credentials", async (req: any) => ({ version: await store.setCredentials(Number(req.params.id), req.body.credentials), ok: true }));

server.get("/apikeys", async () => store.listApiKeys());
server.post("/apikeys", async (req: any) => { await store.createApiKey(req.body); return { ok: true }; });

server.get("/quota-policies", async () => store.listQuotaPolicies());
server.post("/quota-policies", async (req: any) => ({ version: await store.createQuotaPolicy(req.body), ok: true }));

server.get("/usage/counters", async (req: any) => store.listUsageCounters(req.query));
server.get("/usage/logs", async (req: any) => store.listUsageLogs(Number(req.query.limit || 100)));

// OCR Public Routes
server.post("/v1/ocr/image", async (req) => {
  const file = await req.file();
  const requestId = crypto.randomUUID();
  if (!file) {
    const body = req.body as any;
    if (!body?.imageBase64) throw new OcrError({ code: "BAD_REQUEST", message: "Missing image", httpStatus: 400 });
    return await processImage({ requestId, ...body });
  }
  const buffer = await file.toBuffer();
  const fields = (file as any).fields ?? {};
  const provider = fields.provider?.value;
  const language = fields.language?.value;
  return await processImage({
    requestId,
    imageBase64: buffer.toString("base64"),
    mimeType: file.mimetype,
    provider,
    language
  });
});

server.post("/v1/ocr/images", async (req) => {
  const parts = req.parts();
  const buffers: Array<{ buffer: Buffer; mimetype: string }> = [];
  let provider: string | undefined;
  for await (const part of parts) {
    if (part.type === "file") {
      buffers.push({ buffer: await part.toBuffer(), mimetype: part.mimetype });
    } else if (part.fieldname === "provider") {
      provider = (part as any).value;
    }
  }
  if (buffers.length === 0) throw new OcrError({ code: "BAD_REQUEST", message: "Missing files", httpStatus: 400 });
  const results = [];
  for (const item of buffers) {
    const requestId = crypto.randomUUID();
    const result = await processImage({
      requestId,
      imageBase64: item.buffer.toString("base64"),
      mimeType: item.mimetype,
      provider
    });
    results.push(result);
  }
  return { results };
});

server.post("/v1/ocr/pdf", async (req) => {
  const file = await req.file();
  if (!file) throw new OcrError({ code: "BAD_REQUEST", message: "Missing file", httpStatus: 400 });
  const buffer = await file.toBuffer();
  const jobId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const provider = (file as any).fields?.provider?.value;
  await store.createJob({ 
    id: jobId, 
    requestId, 
    payloadJson: JSON.stringify({ 
      pdfBase64: buffer.toString("base64"), 
      mimeType: file.mimetype,
      provider 
    }) 
  });
  return { jobId, requestId, status: "queued" };
});

server.get("/v1/ocr/jobs/:id", async (req: any) => {
  const job = await store.getJob(req.params.id);
  if (!job) throw new OcrError({ code: "BAD_REQUEST", message: "Job not found", httpStatus: 404 });
  return { id: job.id, status: job.status, requestId: job.request_id, createdAt: job.created_at, updatedAt: job.updated_at };
});

server.get("/v1/ocr/jobs/:id/result", async (req: any) => {
  const job = await store.getJob(req.params.id);
  if (!job) throw new OcrError({ code: "BAD_REQUEST", message: "Job not found", httpStatus: 404 });
  if (job.status !== "succeeded") throw new OcrError({ code: "BAD_REQUEST", message: "Job not succeeded", httpStatus: 409 });
  return JSON.parse(job.result_json);
});

// System Routes
server.get("/healthz", async () => ({ ok: true }));
server.get("/metrics", async (_req, reply) => {
  reply.header("content-type", client.register.contentType);
  return await client.register.metrics();
});

// 5. Static Frontend
const frontendPath = path.join(__dirname, "../../web-frontend/dist");
await server.register(fastifyStatic, {
  root: frontendPath,
  prefix: "/",
  wildcard: false
});
// Redirect non-API routes to index.html for SPA
server.setNotFoundHandler(async (req, reply) => {
  if (req.url.startsWith("/v1") || req.url.startsWith("/platforms") || req.url.startsWith("/apikeys") || req.url.startsWith("/admin")) {
    reply.status(404).send({ error: "Not Found" });
    return;
  }
  return reply.sendFile("index.html");
});

// 6. Job Worker
let jobLoopRunning = false;
async function jobLoop() {
  if (jobLoopRunning) return;
  jobLoopRunning = true;
  try {
    const jobs = await store.listJobs({ status: "queued", limit: 5 });
    for (const job of jobs) {
      await store.updateJob(job.id, { status: "running" });
      try {
        const payload = JSON.parse(job.payload_json);
        const result = await processImage({
          requestId: job.request_id,
          imageBase64: payload.imageBase64 || payload.pdfBase64,
          mimeType: payload.mimeType,
          language: payload.language,
          provider: payload.provider
        });
        await store.updateJob(job.id, { status: "succeeded", resultJson: JSON.stringify(result) });
      } catch (err) {
        const ocrErr = asOcrError(err);
        await store.updateJob(job.id, {
          status: "failed",
          errorJson: JSON.stringify({ code: ocrErr.code, message: ocrErr.message, provider: ocrErr.provider })
        });
      }
    }
  } finally {
    jobLoopRunning = false;
  }
}

// 7. Error Handler
server.setErrorHandler((err, _req, reply) => {
  const ocrErr = asOcrError(err);
  reply.status(ocrErr.httpStatus).send({ error_code: ocrErr.code, message: ocrErr.message, provider: ocrErr.provider });
});

// 8. Main
async function main() {
  setInterval(() => jobLoop().catch(() => undefined), 2000);
  // Clean up stale rate limit buckets every 60s
  setInterval(() => {
    const now = Date.now();
    for (const [ip, bucket] of rateLimit.buckets) {
      if (now - bucket.lastMs > 60000) rateLimit.buckets.delete(ip);
    }
  }, 60000);
  await server.listen({ port, host: "0.0.0.0" });
  console.log(`OCR Tool All-in-one server running on port ${port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
