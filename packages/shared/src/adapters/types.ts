import type { OcrRequestOptions, OcrResult, ProviderCode } from "../types.js";

export type AdapterAuthType = "API_KEY" | "AK_SK" | "TOKEN" | "AWS_SIGV4";

export interface AdapterAuthSchemaField {
  key: string;
  label: string;
  required: boolean;
  secret: boolean;
}

export interface AdapterAuthSchema {
  type: AdapterAuthType;
  fields: AdapterAuthSchemaField[];
}

export interface OcrAdapterContext {
  provider: ProviderCode;
  credentials: Record<string, string>;
}

export interface OcrAdapter {
  provider: ProviderCode;
  authSchema(): AdapterAuthSchema;
  recognizeImageSync(args: {
    requestId: string;
    imageBuffer: Buffer;
    mimeType: string;
    options: OcrRequestOptions;
    context: OcrAdapterContext;
  }): Promise<OcrResult>;
}

