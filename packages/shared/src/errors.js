export class OcrError extends Error {
    code;
    provider;
    cause;
    httpStatus;
    constructor(args) {
        super(args.message);
        this.code = args.code;
        this.provider = args.provider;
        this.cause = args.cause;
        this.httpStatus = args.httpStatus;
    }
}
export function asOcrError(err) {
    if (err instanceof OcrError)
        return err;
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
