import crypto from "node:crypto";
import { fetchWithTimeout, OcrError, type OcrResult, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter } from "@common-ocr/shared";

export const aliyunAdapter: OcrAdapter = {
  provider: "aliyun",
  authSchema() {
    return {
      type: "AK_SK",
      fields: [
        { key: "accessKeyId", label: "AccessKeyId", required: true, secret: true },
        { key: "accessKeySecret", label: "AccessKeySecret", required: true, secret: true },
        { key: "region", label: "Region", required: false, secret: false }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, options, context } = args;
    const { accessKeyId, accessKeySecret, region: credRegion } = context.credentials;

    if (!accessKeyId || !accessKeySecret) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing Aliyun accessKeyId or accessKeySecret",
        httpStatus: 400,
        provider: "aliyun"
      });
    }

    const startedAt = Date.now();
    const regionId = credRegion || "cn-shanghai";
    const endpoint = `https://ocr-api.${regionId}.aliyuncs.com`;
    const apiVersion = "2021-07-07";
    const action = "RecognizeGeneral";

    const body = imageBuffer.toString("base64");

    const date = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const nonce = crypto.randomUUID();

    // Build canonical query parameters (sorted)
    const queryParams: Record<string, string> = {
      Action: action,
      Format: "JSON",
      Version: apiVersion,
      AccessKeyId: accessKeyId,
      SignatureMethod: "HMAC-SHA1",
      Timestamp: date,
      SignatureVersion: "1.0",
      SignatureNonce: nonce
    };

    const sortedKeys = Object.keys(queryParams).sort();
    const canonicalQuery = sortedKeys
      .map((k) => `${percentEncode(k)}=${percentEncode(queryParams[k])}`)
      .join("&");

    const stringToSign = `POST&${percentEncode("/")}&${percentEncode(canonicalQuery)}`;
    const signature = crypto
      .createHmac("sha1", accessKeySecret + "&")
      .update(stringToSign)
      .digest("base64");

    const finalQuery = `${canonicalQuery}&Signature=${percentEncode(signature)}`;
    const url = `${endpoint}/?${finalQuery}`;

    const res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Uint8Array(imageBuffer),
      timeoutMs: options.timeoutMs ?? 10000
    });

    const json = (await res.json()) as any;

    if (!res.ok || json.Code) {
      throw new OcrError({
        code: mapAliyunError(json.Code),
        message: json.Message || `Aliyun API error ${res.status}`,
        httpStatus: 502,
        provider: "aliyun",
        cause: json
      });
    }

    const data = typeof json.Data === "string" ? JSON.parse(json.Data) : json.Data;
    const text = (data?.content || "").trim();
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "aliyun",
      capability: "general_text",
      text,
      confidence: null,
      quotaUsed: { unit: "image", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function percentEncode(str: string): string {
  return encodeURIComponent(str)
    .replace(/\+/g, "%20")
    .replace(/\*/g, "%2A")
    .replace(/~/g, "%7E");
}

function mapAliyunError(code: string): InternalErrorCode {
  if (!code) return "PROVIDER_BUG";
  if (code.includes("Throttling") || code.includes("LimitExceeded")) return "QUOTA_EXCEEDED";
  if (code.includes("InvalidAccessKey") || code.includes("SignatureDoesNotMatch")) return "AUTH_FAILED";
  if (code.includes("InvalidParameter") || code.includes("MissingParameter")) return "BAD_REQUEST";
  if (code.includes("ServiceUnavailable") || code.includes("InternalError")) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_BUG";
}
