export type ProviderCode =
  | "baidu"
  | "tencent"
  | "aliyun"
  | "huawei"
  | "jdcloud"
  | "ocrspace"
  | "azure"
  | "aws_textract";

export type OcrCapability = "general_text" | "batch_image" | "pdf";

export type QuotaUnit = "request" | "image" | "page";

export interface QuotaPolicy {
  id: string;
  provider: ProviderCode;
  capability: OcrCapability;
  unit: QuotaUnit;
  freeDailyLimit?: number | null;
  freeMonthlyLimit?: number | null;
  freeTotalLimit?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  resetPolicy: "daily" | "monthly" | "never";
  qpsLimit?: number | null;
  rpmLimit?: number | null;
  languageSupport: string[];
  accuracyTier: "standard" | "high" | "unknown";
  costPerUnit?: number | null;
  notes?: string | null;
}

export interface SelectedProvider {
  provider: ProviderCode;
  capability: OcrCapability;
}

export interface OcrRequestOptions {
  language?: string;
  outputFormat?: "text" | "json";
  timeoutMs?: number;
}

export interface OcrTextBlock {
  text: string;
  confidence?: number | null;
  page?: number | null;
  bbox?: { x: number; y: number; w: number; h: number } | null;
}

export interface OcrResult {
  requestId: string;
  provider: ProviderCode;
  capability: OcrCapability;
  text: string;
  confidence?: number | null;
  blocks?: OcrTextBlock[];
  quotaUsed: { unit: QuotaUnit; used: number; policyId?: string };
  latencyMs: number;
  warnings?: string[];
}

export interface OcrJob {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  createdAt: string;
  updatedAt: string;
  requestId: string;
  payload: unknown;
  result?: OcrResult | null;
  error?: { code: string; message: string; provider?: string } | null;
}

