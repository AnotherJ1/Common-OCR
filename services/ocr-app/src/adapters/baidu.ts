import { fetchWithTimeout, OcrError, type OcrResult, type OcrRequestOptions, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter, OcrAdapterContext } from "@common-ocr/shared";

const TOKEN_CACHE = new Map<string, { token: string; expiresAt: number }>();

async function getAccessToken(apiKey: string, secretKey: string): Promise<string> {
  const cacheKey = `${apiKey}:${secretKey}`;
  const cached = TOKEN_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60000) {
    return cached.token;
  }

  const url = `https://aip.baidubce.com/oauth/2.0/token?grant_type=client_credentials&client_id=${apiKey}&client_secret=${secretKey}`;
  const res = await fetch(url);
  const json = (await res.json()) as any;
  if (!res.ok || !json.access_token) {
    throw new OcrError({
      code: "AUTH_FAILED",
      message: json.error_description || "Baidu auth failed",
      httpStatus: 401,
      provider: "baidu"
    });
  }

  TOKEN_CACHE.set(cacheKey, {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in || 2592000) * 1000
  });
  return json.access_token;
}

export const baiduAdapter: OcrAdapter = {
  provider: "baidu",
  authSchema() {
    return {
      type: "AK_SK",
      fields: [
        { key: "apiKey", label: "API Key", required: true, secret: true },
        { key: "secretKey", label: "Secret Key", required: true, secret: true }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, mimeType, options, context } = args;
    const { apiKey, secretKey } = context.credentials;

    if (!apiKey || !secretKey) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing Baidu apiKey or secretKey",
        httpStatus: 400,
        provider: "baidu"
      });
    }

    const startedAt = Date.now();
    const token = await getAccessToken(apiKey, secretKey);

    const params = new URLSearchParams();
    params.append("image", imageBuffer.toString("base64"));
    if (options.language) {
      params.append("language_type", normalizeBaiduLanguage(options.language));
    }

    const url = `https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic?access_token=${token}`;
    const res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      timeoutMs: options.timeoutMs ?? 5000
    });

    const json = (await res.json()) as any;
    if (!res.ok || json.error_code) {
      throw new OcrError({
        code: mapBaiduError(json.error_code),
        message: json.error_msg || `Baidu API error ${json.error_code}`,
        httpStatus: 502,
        provider: "baidu",
        cause: json
      });
    }

    const text = (json.words_result || []).map((w: any) => w.words).join("\n");
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "baidu",
      capability: "general_text",
      text,
      confidence: null, // Standard version doesn't return confidence per line usually
      quotaUsed: { unit: "image", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function normalizeBaiduLanguage(lang: string): string {
  const l = lang.toLowerCase();
  if (l === "zh" || l.startsWith("zh-")) return "CHN_ENG";
  if (l === "en" || l.startsWith("en-")) return "ENG";
  if (l === "ja" || l.startsWith("ja-")) return "JAP";
  if (l === "ko" || l.startsWith("ko-")) return "KOR";
  return "CHN_ENG";
}

function mapBaiduError(code: number): InternalErrorCode {
  if (code === 1 || code === 2 || code === 3 || code === 4) return "PROVIDER_UNAVAILABLE";
  if (code === 17 || code === 18 || code === 19) return "QUOTA_EXCEEDED";
  if (code === 100 || code === 110 || code === 111) return "AUTH_FAILED";
  return "PROVIDER_BUG";
}
