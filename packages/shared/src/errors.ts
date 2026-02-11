export type InternalErrorCode =
  | "AUTH_FAILED"
  | "QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "BAD_REQUEST"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_BUG"
  | "UNKNOWN";

export class OcrError extends Error {
  public readonly code: InternalErrorCode;
  public readonly provider?: string;
  public readonly cause?: unknown;
  public readonly httpStatus: number;

  constructor(args: {
    code: InternalErrorCode;
    message: string;
    httpStatus: number;
    provider?: string;
    cause?: unknown;
  }) {
    super(args.message);
    this.code = args.code;
    this.provider = args.provider;
    this.cause = args.cause;
    this.httpStatus = args.httpStatus;
  }
}

export function asOcrError(err: unknown): OcrError {
  if (err instanceof OcrError) return err;
  if (err instanceof Error) {
    return new OcrError({
      code: "UNKNOWN",
      message: err.message,
      httpStatus: 500,
      cause: err
    });
  }
  return new OcrError({
    code: "UNKNOWN",
    message: "Unknown error",
    httpStatus: 500,
    cause: err
  });
}

