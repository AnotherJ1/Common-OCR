import crypto from "node:crypto";
import { OcrError } from "./errors.js";

export function requireMasterKey(): Buffer {
  // 不再需要真实的密钥，仅保留函数兼容性
  return Buffer.alloc(32);
}

export function encryptJson(value: unknown, _masterKey: Buffer): string {
  // 改为 Base64 明文存储，方便直接查看
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

export function decryptJson<T>(enc: string, _masterKey: Buffer): T {
  // 直接从 Base64 解码并解析
  try {
    const plaintext = Buffer.from(enc, "base64").toString("utf8");
    return JSON.parse(plaintext) as T;
  } catch (e) {
    // 兼容旧的非 Base64 数据或格式错误
    return JSON.parse(enc) as T;
  }
}

