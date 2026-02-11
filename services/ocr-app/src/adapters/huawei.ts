import crypto from "node:crypto";
import { fetchWithTimeout, OcrError, type OcrResult, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter } from "@common-ocr/shared";

export const huaweiAdapter: OcrAdapter = {
  provider: "huawei",
  authSchema() {
    return {
      type: "AK_SK",
      fields: [
        { key: "ak", label: "AK", required: true, secret: true },
        { key: "sk", label: "SK", required: true, secret: true },
        { key: "region", label: "Region", required: true, secret: false }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, options, context } = args;
    const { ak, sk, region } = context.credentials;

    if (!ak || !sk || !region) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing Huawei ak/sk/region",
        httpStatus: 400,
        provider: "huawei"
      });
    }

    const startedAt = Date.now();
    const host = `ocr.${region}.myhuaweicloud.com`;
    const endpoint = `https://${host}/v2/${region}/ocr/general-text`;
    const method = "POST";
    const service = "ocr";

    const payload = JSON.stringify({
      image: imageBuffer.toString("base64")
    });

    const now = new Date();
    const dateStamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const shortDate = dateStamp.slice(0, 8);

    // HWS-HMAC-SHA256 signing
    const credentialScope = `${shortDate}/${region}/${service}/sdk_request`;
    const canonicalUri = `/v2/${region}/ocr/general-text`;
    const canonicalQueryString = "";
    const contentHash = crypto.createHash("sha256").update(payload).digest("hex");
    const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-sdk-date:${dateStamp}\n`;
    const signedHeaders = "content-type;host;x-sdk-date";

    const canonicalRequest = [
      method, canonicalUri, canonicalQueryString,
      canonicalHeaders, signedHeaders, contentHash
    ].join("\n");

    const stringToSign = [
      "SDK-HMAC-SHA256",
      dateStamp,
      credentialScope,
      crypto.createHash("sha256").update(canonicalRequest).digest("hex")
    ].join("\n");

    const kDate = hmac(shortDate, `SDK${sk}`);
    const kRegion = hmac(region, kDate);
    const kService = hmac(service, kRegion);
    const kSigning = hmac("sdk_request", kService);
    const signature = hmac(stringToSign, kSigning, "hex");

    const authorization = `SDK-HMAC-SHA256 Access=${ak}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Host": host,
        "X-Sdk-Date": dateStamp,
        "Authorization": authorization
      },
      body: payload,
      timeoutMs: options.timeoutMs ?? 10000
    });

    const json = (await res.json()) as any;

    if (!res.ok || json.error_code) {
      throw new OcrError({
        code: mapHuaweiError(json.error_code),
        message: json.error_msg || `Huawei API error ${res.status}`,
        httpStatus: 502,
        provider: "huawei",
        cause: json
      });
    }

    const words = json.result?.words_block_list || [];
    const text = words.map((w: any) => w.words).join("\n");
    const confidence = words.length > 0
      ? words.reduce((sum: number, w: any) => sum + (w.confidence ?? 0), 0) / words.length
      : null;
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "huawei",
      capability: "general_text",
      text,
      confidence,
      quotaUsed: { unit: "image", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function hmac(message: string, key: string | Buffer, encoding?: "hex"): any {
  const h = crypto.createHmac("sha256", key).update(message);
  return encoding ? h.digest(encoding) : h.digest();
}

function mapHuaweiError(code: string): InternalErrorCode {
  if (!code) return "PROVIDER_BUG";
  if (code === "AIS.0101" || code === "AIS.0102") return "AUTH_FAILED";
  if (code === "AIS.0105" || code === "AIS.0110") return "QUOTA_EXCEEDED";
  if (code === "AIS.0103") return "BAD_REQUEST";
  if (code === "AIS.0500") return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_BUG";
}
