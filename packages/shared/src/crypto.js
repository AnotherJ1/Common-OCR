import crypto from "node:crypto";
import { OcrError } from "./errors.js";
export function requireMasterKey() {
    const raw = process.env.MASTER_KEY;
    if (!raw) {
        throw new OcrError({
            code: "BAD_REQUEST",
            message: "MASTER_KEY is required",
            httpStatus: 500
        });
    }
    const buf = Buffer.from(raw, "base64");
    if (buf.length !== 32) {
        throw new OcrError({
            code: "BAD_REQUEST",
            message: "MASTER_KEY must be base64(32 bytes)",
            httpStatus: 500
        });
    }
    return buf;
}
export function encryptJson(value, masterKey) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
    const plaintext = Buffer.from(JSON.stringify(value), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, ciphertext]).toString("base64");
}
export function decryptJson(enc, masterKey) {
    const raw = Buffer.from(enc, "base64");
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8"));
}
