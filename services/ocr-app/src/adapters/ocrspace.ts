import { fetchWithTimeout, OcrError, type OcrResult, type OcrRequestOptions } from "@common-ocr/shared";
import type { OcrAdapter, OcrAdapterContext } from "@common-ocr/shared";

export const ocrSpaceAdapter: OcrAdapter = {
  provider: "ocrspace",
  authSchema() {
    return {
      type: "API_KEY",
      fields: [{ key: "apiKey", label: "OCR.space API Key", required: true, secret: true }]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, mimeType, options, context } = args;
    const apiKey = context.credentials.apiKey;
    if (!apiKey) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing OCR.space apiKey",
        httpStatus: 400,
        provider: "ocrspace"
      });
    }

    const startedAt = Date.now();
    const form = new FormData();
    form.append("apikey", apiKey);
    if (options.language) form.append("language", normalizeOcrSpaceLanguage(options.language));
    form.append("isOverlayRequired", "false");
    form.append("OCREngine", "1");
    form.append(
      "file",
      new Blob([new Uint8Array(imageBuffer)], { type: mimeType || "application/octet-stream" }),
      guessFilename(mimeType)
    );

    const res = await fetchWithTimeout("https://api.ocr.space/parse/image", {
      method: "POST",
      body: form,
      timeoutMs: options.timeoutMs ?? 5000
    });
    const json = (await res.json()) as any;

    if (!res.ok) {
      throw new OcrError({
        code: "PROVIDER_UNAVAILABLE",
        message: `OCR.space HTTP ${res.status}`,
        httpStatus: 502,
        provider: "ocrspace",
        cause: json
      });
    }
    if (json?.IsErroredOnProcessing) {
      const msg = json?.ErrorMessage?.[0] ?? json?.ErrorMessage ?? "OCR.space processing error";
      throw new OcrError({
        code: "PROVIDER_BUG",
        message: String(msg),
        httpStatus: 502,
        provider: "ocrspace",
        cause: json
      });
    }

    const parsedText = json?.ParsedResults?.[0]?.ParsedText ?? "";
    const latencyMs = Date.now() - startedAt;
    return {
      requestId,
      provider: "ocrspace",
      capability: "general_text",
      text: String(parsedText),
      confidence: null,
      quotaUsed: { unit: "request", used: 1 },
      latencyMs,
      warnings: []
    };
  }
};

function normalizeOcrSpaceLanguage(language: string): string {
  const l = language.toLowerCase();
  if (l === "zh" || l.startsWith("zh-")) return "chs";
  if (l === "en" || l.startsWith("en-")) return "eng";
  if (l === "ja" || l.startsWith("ja-")) return "jpn";
  if (l === "ko" || l.startsWith("ko-")) return "kor";
  return "eng";
}

function guessFilename(mimeType: string): string {
  const m = (mimeType || "").toLowerCase();
  if (m === "image/png") return "upload.png";
  if (m === "image/jpeg" || m === "image/jpg") return "upload.jpg";
  if (m === "image/bmp") return "upload.bmp";
  if (m === "image/tiff" || m === "image/tif") return "upload.tif";
  return "upload.bin";
}
