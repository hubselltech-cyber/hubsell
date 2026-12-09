import type { PrintBlock } from "./types";

export const expressBadge: PrintBlock = {
  key: "express",
  build(facts, template) {
    if (!template.express || !facts.isExpress) return null;
    return { type: "badge", text: "HỎA TỐC", style: "solid" };
  },
};
