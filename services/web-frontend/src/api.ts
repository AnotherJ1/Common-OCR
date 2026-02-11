export type OcrResult = {
  requestId: string;
  provider: string;
  capability: string;
  text: string;
  confidence?: number | null;
  quotaUsed: { unit: string; used: number; policyId?: string };
  latencyMs: number;
  warnings?: string[];
};

const baseUrl = import.meta.env.VITE_API_BASE_URL || "http://localhost:7000";

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const apiKey = localStorage.getItem("apiKey") ?? "";
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      "X-API-Key": apiKey
    }
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.message ?? "请求失败");
  }
  return json as T;
}

export async function ocrImage(file: File, provider?: string): Promise<OcrResult> {
  const form = new FormData();
  form.append("file", file);
  if (provider) form.append("provider", provider);
  return await apiFetch<OcrResult>("/v1/ocr/image", { method: "POST", body: form });
}

export async function ocrImages(files: File[], provider?: string): Promise<{ results: OcrResult[] }> {
  const form = new FormData();
  for (const f of files) form.append("files", f);
  if (provider) form.append("provider", provider);
  return await apiFetch<{ results: OcrResult[] }>("/v1/ocr/images", { method: "POST", body: form });
}

export async function submitJob(file: File, provider?: string): Promise<{ jobId: string; requestId: string; status: string }> {
  const form = new FormData();
  form.append("file", file);
  if (provider) form.append("provider", provider);
  return await apiFetch("/v1/ocr/pdf", { method: "POST", body: form });
}


export async function getJob(id: string): Promise<{ id: string; status: string; requestId: string; createdAt: string; updatedAt: string }> {
  return await apiFetch(`/v1/ocr/jobs/${encodeURIComponent(id)}`);
}

export async function getJobResult(id: string): Promise<OcrResult> {
  return await apiFetch(`/v1/ocr/jobs/${encodeURIComponent(id)}/result`);
}

export async function getUsageLogs(limit: number): Promise<any[]> {
  return await apiFetch(`/usage/logs?limit=${encodeURIComponent(String(limit))}`);
}

export async function getUsageCounters(): Promise<any[]> {
  return await apiFetch(`/usage/counters`);
}

export async function initAdmin(): Promise<{ ok: boolean }> {
  return await apiFetch("/admin/init", { method: "POST" });
}

export async function listPlatforms(): Promise<any[]> {
  return await apiFetch("/platforms");
}

export async function savePlatformCredentials(id: number, credentials: any): Promise<{ ok: boolean }> {
  return await apiFetch(`/platforms/${id}/credentials`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credentials })
  });
}

