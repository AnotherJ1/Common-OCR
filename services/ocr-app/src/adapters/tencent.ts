import crypto from "node:crypto";
import { fetchWithTimeout, OcrError, type OcrResult, type OcrRequestOptions, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter, OcrAdapterContext } from "@common-ocr/shared";

export const tencentAdapter: OcrAdapter = {
  provider: "tencent",
  authSchema() {
    return {
      type: "AK_SK",
      fields: [
        { key: "secretId", label: "SecretId", required: true, secret: true },
        { key: "secretKey", label: "SecretKey", required: true, secret: true },
        { key: "region", label: "Region", required: true, secret: false }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, mimeType, options, context } = args;
    const { secretId, secretKey, region: credRegion } = context.credentials;
    const region = credRegion || process.env.TENCENT_REGION || "ap-guangzhou";

    if (!secretId || !secretKey) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing Tencent secretId or secretKey",
        httpStatus: 400,
        provider: "tencent"
      });
    }

    const startedAt = Date.now();
    const service = "ocr";
    const host = "ocr.tencentcloudapi.com";
    const version = "2018-11-19";
    const action = "GeneralBasicOCR";
    const timestamp = Math.floor(Date.now() / 1000);
    const date = new Date(timestamp * 1000).toISOString().split("T")[0];

    const payload = {
      ImageBase64: imageBuffer.toString("base64")
    };

    const endpoint = `https://${host}`;
    const contentType = "application/json";

    // V3 Signature implementation
    const canonicalUri = "/";
    const canonicalQueryString = "";
    const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
    const signedHeaders = "content-type;host;x-tc-action";
    const hashedPayload = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const canonicalRequest = `POST\n${canonicalUri}\n${canonicalQueryString}\n${canonicalHeaders}\n${signedHeaders}\n${hashedPayload}`;

    const algorithm = "TC3-HMAC-SHA256";
    const credentialScope = `${date}/${service}/tc3_request`;
    const hashedCanonicalRequest = crypto.createHash("sha256").update(canonicalRequest).digest("hex");
    const stringToSign = `${algorithm}\n${timestamp}\n${credentialScope}\n${hashedCanonicalRequest}`;

    const secretDate = hmac(date, "TC3" + secretKey);
    const secretService = hmac(service, secretDate);
    const secretSigning = hmac("tc3_request", secretService);
    const signature = hmac(stringToSign, secretSigning, "hex");

    const authorization = `${algorithm} Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    console.log("--------------------------------------------------");
    console.log(`[Tencent Cloud API Request]`);
    console.log(`URL: ${endpoint}`);
    console.log(`Action: ${action}`);
    console.log(`Region: ${region}`);
    console.log(`Headers: ${JSON.stringify({
      "Authorization": authorization.substring(0, 50) + "...",
      "X-TC-Action": action,
      "X-TC-Region": region,
      "X-TC-Timestamp": timestamp
    }, null, 2)}`);
    console.log(`Payload: { ImageBase64: "base64_data..." }`);
    console.log("--------------------------------------------------");

    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        "Authorization": authorization,
        "Content-Type": contentType,
        "Host": host,
        "X-TC-Action": action,
        "X-TC-Timestamp": timestamp.toString(),
        "X-TC-Version": version,
        "X-TC-Region": region
      },
      body: JSON.stringify(payload),
      timeoutMs: options.timeoutMs ?? 5000
    });

    const json = (await res.json()) as any;

    console.log("--------------------------------------------------");
    console.log(`[Tencent Cloud API Response]`);
    console.log(`Status: ${res.status}`);
    console.log(`Body: ${JSON.stringify(json, null, 2)}`);
    console.log("--------------------------------------------------");

    if (!res.ok || json.Response.Error) {
      throw new OcrError({
        code: mapTencentError(json.Response.Error?.Code),
        message: json.Response.Error?.Message || `Tencent API error ${res.status}`,
        httpStatus: 502,
        provider: "tencent",
        cause: json
      });
    }

    const text = (json.Response.TextDetections || []).map((d: any) => d.DetectedText).join("\n");
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "tencent",
      capability: "general_text",
      text,
      confidence: null,
      quotaUsed: { unit: "image", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function hmac(message: string | Buffer, key: string | Buffer, encoding?: "hex"): any {
  const h = crypto.createHmac("sha256", key).update(message);
  return encoding ? h.digest(encoding) : h.digest();
}

function mapTencentError(code: string): InternalErrorCode {
  if (!code) return "PROVIDER_BUG";
  if (code.includes("LimitExceeded")) return "QUOTA_EXCEEDED";
  if (code.includes("InvalidParameter")) return "BAD_REQUEST";
  if (code.includes("AuthFailure")) return "AUTH_FAILED";
  return "PROVIDER_BUG";
}
