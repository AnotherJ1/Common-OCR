import { OcrError } from "./errors.js";
export async function fetchWithTimeout(input, init = {}) {
    const { timeoutMs, ...rest } = init;
    const controller = new AbortController();
    const timeout = timeoutMs
        ? setTimeout(() => controller.abort(), timeoutMs)
        : null;
    try {
        return await fetch(input, { ...rest, signal: controller.signal });
    }
    catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
            throw new OcrError({
                code: "TIMEOUT",
                message: "Request timed out",
                httpStatus: 504,
                cause: err
            });
        }
        throw err;
    }
    finally {
        if (timeout)
            clearTimeout(timeout);
    }
}
