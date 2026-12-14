import { isAbsolute } from "node:path";
import { existsSync } from "node:fs";
import { model, models, Schema, type Model } from "mongoose";
import {
  defaults,
  names,
  policySchema,
  type Policy,
  type Tool,
} from "./catalog";

interface RecordType {
  _id: string;
  policy: Policy;
}
export const McpSettings =
  (models.McpSettings as Model<RecordType> | undefined) ??
  model<RecordType>(
    "McpSettings",
    new Schema<RecordType>(
      {
        _id: String,
        policy: { type: Schema.Types.Mixed, required: true },
      },
      { timestamps: true, strict: "throw" },
    ),
  );
export async function loadPolicy(): Promise<Policy> {
  const doc = await McpSettings.findById("glm").lean();
  return doc ? (policySchema.parse(doc.policy) as Policy) : defaults;
}
export function ready(name: Tool) {
  if (name === "web_search" && process.env.BIGMODEL_API_KEY?.trim())
    return true;
  const entry = process.env.GLM_VISION_MCP_ENTRY;
  return (
    !!process.env.GLM_MCP_API_KEY?.trim() &&
    (name !== "analyze_image" ||
      (!!entry && isAbsolute(entry) && existsSync(entry)))
  );
}
export async function availableTools() {
  if (!names.some(ready)) return [];
  const policy = await loadPolicy();
  return names
    .filter((n) => policy.enabled && policy.rates[n].enabled && ready(n))
    .map((name) => ({ name, priceMicros: policy.rates[name].priceMicros }));
}
