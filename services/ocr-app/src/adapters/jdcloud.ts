import crypto from "node:crypto";
import { fetchWithTimeout, OcrError, type OcrResult, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter } from "@common-ocr/shared";

export const jdcloudAdapter: OcrAdapter = {
  provider: "jdcloud",
  authSchema() {
    return {
      type: "AK_SK",
      fields: [
        { key: "accessKey", label: "AccessKey", required: true, secret: true },
        { key: "secretKey", label: "SecretKey", required: true, secret: true },
        { key: "region", label: "Region", required: true, secret: false }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, options, context } = args;
    const { accessKey, secretKey, region } = context.credentials;

    if (!accessKey || !secretKey || !region) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing JDCloud accessKey/secretKey/region",
        httpStatus: 400,
        provider: "jdcloud"
      });
    }

    const startedAt = Date.now();
    const host = `ocr.jdcloud-api.com`;
    const path = `/v1/regions/${region}/ocrGeneral`;
    const endpoint = `https://${host}${path}`;
    const method = "POST";
    const service = "ocr";

    const payload = JSON.stringify({
      imageBase64: imageBuffer.toString("base64")
    });

    const now = new Date();
    const dateTime = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const shortDate = dateTime.slice(0, 8);
    const nonce = crypto.randomUUID();

    // JDCLOUD2-HMAC-SHA256 signing
    const credentialScope = `${shortDate}/${region}/${service}/jdcloud2_request`;
    const contentHash = crypto.createHash("sha256").update(payload).digest("hex");
    const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-jdcloud-date:${dateTime}\nx-jdcloud-nonce:${nonce}\n`;
    const signedHeaders = "content-type;host;x-jdcloud-date;x-jdcloud-nonce";

    const canonicalRequest = [
      method, path, "",
      canonicalHeaders, signedHeaders, contentHash
    ].join("\n");

    const stringToSign = [
      "JDCLOUD2-HMAC-SHA256",
      dateTime,
      credentialScope,
      crypto.createHash("sha256").update(canonicalRequest).digest("hex")
    ].join("\n");

    const kDate = hmac(shortDate, `JDCLOUD2${secretKey}`);
    const kRegion = hmac(region, kDate);
    const kService = hmac(service, kRegion);
    const kSigning = hmac("jdcloud2_request", kService);
    const signature = hmac(stringToSign, kSigning, "hex");

    const authorization = `JDCLOUD2-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Host": host,
        "X-Jdcloud-Date": dateTime,
        "X-Jdcloud-Nonce": nonce,
        "Authorization": authorization
      },
      body: payload,
      timeoutMs: options.timeoutMs ?? 10000
    });

    const json = (await res.json()) as any;

    if (!res.ok || json.error) {
      throw new OcrError({
        code: mapJdcloudError(json.error?.code),
        message: json.error?.message || `JDCloud API error ${res.status}`,
        httpStatus: 502,
        provider: "jdcloud",
        cause: json
      });
    }

    const items = json.result?.ocrResult?.items || [];
    const text = items.map((item: any) => item.text).join("\n");
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "jdcloud",
      capability: "general_text",
      text,
      confidence: null,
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

function mapJdcloudError(code: number | string | undefined): InternalErrorCode {
  if (!code) return "PROVIDER_BUG";
  const c = String(code);
  if (c === "401" || c === "403") return "AUTH_FAILED";
  if (c === "429") return "QUOTA_EXCEEDED";
  if (c === "400") return "BAD_REQUEST";
  if (c === "500" || c === "503") return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_BUG";
}
