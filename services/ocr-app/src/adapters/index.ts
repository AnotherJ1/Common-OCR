import type { OcrAdapter, ProviderCode } from "@common-ocr/shared";
import { ocrSpaceAdapter } from "./ocrspace.js";
import { baiduAdapter } from "./baidu.js";
import { azureAdapter } from "./azure.js";
import { tencentAdapter } from "./tencent.js";
import { aliyunAdapter } from "./aliyun.js";
import { huaweiAdapter } from "./huawei.js";
import { jdcloudAdapter } from "./jdcloud.js";
import { awsTextractAdapter } from "./aws_textract.js";

const adapters: Record<ProviderCode, OcrAdapter> = {
  baidu: baiduAdapter,
  tencent: tencentAdapter,
  aliyun: aliyunAdapter,
  huawei: huaweiAdapter,
  jdcloud: jdcloudAdapter,
  ocrspace: ocrSpaceAdapter,
  azure: azureAdapter,
  aws_textract: awsTextractAdapter
};

export function getAdapter(provider: ProviderCode): OcrAdapter {
  return adapters[provider];
}
