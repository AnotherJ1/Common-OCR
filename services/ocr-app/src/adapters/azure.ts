import { fetchWithTimeout, OcrError, type OcrResult, type OcrRequestOptions } from "@common-ocr/shared";
import type { OcrAdapter, OcrAdapterContext } from "@common-ocr/shared";

export const azureAdapter: OcrAdapter = {
  provider: "azure",
  authSchema() {
    return {
      type: "API_KEY",
      fields: [
        { key: "endpoint", label: "Endpoint", required: true, secret: false },
        { key: "apiKey", label: "API Key", required: true, secret: true }
      ]
    };
  },
  async recognizeImageSync(args): Promise<OcrResult> {
    const { requestId, imageBuffer, mimeType, options, context } = args;
    const { endpoint, apiKey } = context.credentials;

    if (!endpoint || !apiKey) {
      throw new OcrError({
        code: "AUTH_FAILED",
        message: "Missing Azure endpoint or apiKey",
        httpStatus: 400,
        provider: "azure"
      });
    }

    const startedAt = Date.now();
    const baseUrl = endpoint.replace(/\/+$/, "");
    // Using Document Intelligence v4.0 Read model
    const analyzeUrl = `${baseUrl}/documentintelligence/documents:analyze?api-version=2024-11-30&modelId=prebuilt-read`;

    // 1. Submit for analysis
    const submitRes = await fetch(analyzeUrl, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": apiKey,
        "Content-Type": mimeType || "application/octet-stream"
      },
      body: new Uint8Array(imageBuffer)
    });

    if (!submitRes.ok) {
      const errorJson = await submitRes.json().catch(() => ({}));
      throw new OcrError({
        code: "PROVIDER_UNAVAILABLE",
        message: `Azure submit failed: ${submitRes.status}`,
        httpStatus: 502,
        provider: "azure",
        cause: errorJson
      });
    }

    const operationLocation = submitRes.headers.get("Operation-Location");
    if (!operationLocation) {
      throw new OcrError({
        code: "PROVIDER_BUG",
        message: "Azure did not return Operation-Location",
        httpStatus: 502,
        provider: "azure"
      });
    }

    // 2. Poll for results
    let resultJson: any = null;
    const maxPolls = 30;
    const pollInterval = 1000;

    for (let i = 0; i < maxPolls; i++) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
      const pollRes = await fetch(operationLocation, {
        headers: { "Ocp-Apim-Subscription-Key": apiKey }
      });

      if (!pollRes.ok) {
        throw new OcrError({
          code: "PROVIDER_UNAVAILABLE",
          message: `Azure poll failed: ${pollRes.status}`,
          httpStatus: 502,
          provider: "azure"
        });
      }

      const statusJson = await pollRes.json();
      if (statusJson.status === "succeeded") {
        resultJson = statusJson;
        break;
      }
      if (statusJson.status === "failed") {
        throw new OcrError({
          code: "PROVIDER_BUG",
          message: "Azure analysis failed",
          httpStatus: 502,
          provider: "azure",
          cause: statusJson
        });
      }
    }

    if (!resultJson) {
      throw new OcrError({
        code: "TIMEOUT",
        message: "Azure polling timed out",
        httpStatus: 504,
        provider: "azure"
      });
    }

    const analyzeResult = resultJson.analyzeResult;
    const text = analyzeResult.content || "";
    const blocks = (analyzeResult.pages || []).flatMap((page: any) =>
      (page.lines || []).map((line: any) => ({
        text: line.content,
        confidence: line.confidence,
        page: page.pageNumber,
        bbox: line.polygon ? {
          x: Math.min(...line.polygon.filter((_: any, idx: number) => idx % 2 === 0)),
          y: Math.min(...line.polygon.filter((_: any, idx: number) => idx % 2 === 1)),
          w: Math.max(...line.polygon.filter((_: any, idx: number) => idx % 2 === 0)) - Math.min(...line.polygon.filter((_: any, idx: number) => idx % 2 === 0)),
          h: Math.max(...line.polygon.filter((_: any, idx: number) => idx % 2 === 1)) - Math.min(...line.polygon.filter((_: any, idx: number) => idx % 2 === 1))
        } : null
      }))
    );

    const latencyMs = Date.now() - startedAt;
    const pageCount = analyzeResult.pages?.length || 1;

    return {
      requestId,
      provider: "azure",
      capability: mimeType === "application/pdf" ? "pdf" : "general_text",
      text,
      blocks,
      quotaUsed: { unit: "page", used: pageCount },
      latencyMs,
      warnings: []
    };
  }
};
