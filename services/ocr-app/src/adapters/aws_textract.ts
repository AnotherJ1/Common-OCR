import crypto from "node:crypto";
import { fetchWithTimeout, OcrError, type OcrResult, type InternalErrorCode } from "@common-ocr/shared";
import type { OcrAdapter } from "@common-ocr/shared";

export const awsTextractAdapter: OcrAdapter = {
  provider: "aws_textract",
  authSchema() {
    return {
      type: "AWS_SIGV4",
      fields: [
        { key: "accessKeyId", label: "AccessKeyId", required: true, secret: true },
        { key: "secretAccessKey", label: "SecretAccessKey", required: true, secret: true },
        { key: "region", label: "Region", required: true, secret: false },
        { key: "sessionToken", label: "SessionToken", required: false, secret: true }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, options, context } = args;
    const { accessKeyId, secretAccessKey, region, sessionToken } = context.credentials;

    if (!accessKeyId || !secretAccessKey || !region) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing AWS accessKeyId/secretAccessKey/region",
        httpStatus: 400,
        provider: "aws_textract"
      });
    }

    const startedAt = Date.now();
    const service = "textract";
    const host = `textract.${region}.amazonaws.com`;
    const endpoint = `https://${host}`;
    const method = "POST";
    const target = "Textract.DetectDocumentText";

    const payload = JSON.stringify({
      Document: {
        Bytes: imageBuffer.toString("base64")
      }
    });

    const now = new Date();
    const dateTime = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const shortDate = dateTime.slice(0, 8);

    // AWS SigV4 signing
    const credentialScope = `${shortDate}/${region}/${service}/aws4_request`;
    const contentHash = crypto.createHash("sha256").update(payload).digest("hex");

    let canonicalHeaders = `content-type:application/x-amz-json-1.1\nhost:${host}\nx-amz-date:${dateTime}\nx-amz-target:${target}\n`;
    let signedHeaders = "content-type;host;x-amz-date;x-amz-target";

    if (sessionToken) {
      canonicalHeaders = `content-type:application/x-amz-json-1.1\nhost:${host}\nx-amz-date:${dateTime}\nx-amz-security-token:${sessionToken}\nx-amz-target:${target}\n`;
      signedHeaders = "content-type;host;x-amz-date;x-amz-security-token;x-amz-target";
    }

    const canonicalRequest = [
      method, "/", "",
      canonicalHeaders, signedHeaders, contentHash
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      dateTime,
      credentialScope,
      crypto.createHash("sha256").update(canonicalRequest).digest("hex")
    ].join("\n");

    const kDate = hmac(shortDate, `AWS4${secretAccessKey}`);
    const kRegion = hmac(region, kDate);
    const kService = hmac(service, kRegion);
    const kSigning = hmac("aws4_request", kService);
    const signature = hmac(stringToSign, kSigning, "hex");

    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/x-amz-json-1.1",
      "Host": host,
      "X-Amz-Date": dateTime,
      "X-Amz-Target": target,
      "Authorization": authorization
    };
    if (sessionToken) {
      headers["X-Amz-Security-Token"] = sessionToken;
    }

    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers,
      body: payload,
      timeoutMs: options.timeoutMs ?? 10000
    });

    const json = (await res.json()) as any;

    if (!res.ok || json.__type) {
      throw new OcrError({
        code: mapAwsError(json.__type),
        message: json.Message || json.message || `AWS Textract error ${res.status}`,
        httpStatus: 502,
        provider: "aws_textract",
        cause: json
      });
    }

    const blocks = json.Blocks || [];
    const lines = blocks.filter((b: any) => b.BlockType === "LINE");
    const text = lines.map((b: any) => b.Text).join("\n");
    const avgConfidence = lines.length > 0
      ? lines.reduce((sum: number, b: any) => sum + (b.Confidence ?? 0), 0) / lines.length / 100
      : null;
    const latencyMs = Date.now() - startedAt;

    return {
      requestId,
      provider: "aws_textract",
      capability: "general_text",
      text,
      confidence: avgConfidence,
      quotaUsed: { unit: "page", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function hmac(message: string, key: string | Buffer, encoding?: "hex"): any {
  const h = crypto.createHmac("sha256", key).update(message);
  return encoding ? h.digest(encoding) : h.digest();
}

function mapAwsError(type: string | undefined): InternalErrorCode {
  if (!type) return "PROVIDER_BUG";
  if (type.includes("AccessDenied") || type.includes("UnrecognizedClient")) return "AUTH_FAILED";
  if (type.includes("Throttling") || type.includes("ProvisionedThroughputExceeded") || type.includes("LimitExceeded")) return "QUOTA_EXCEEDED";
  if (type.includes("InvalidParameter") || type.includes("InvalidDocument") || type.includes("UnsupportedDocument")) return "BAD_REQUEST";
  if (type.includes("InternalServerError") || type.includes("ServiceUnavailable")) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_BUG";
}
