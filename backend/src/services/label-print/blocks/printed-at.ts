import { vnDayTime, type PrintBlock } from "./types";

export const printedAt: PrintBlock = {
  key: "printedAt",
  build(facts, template) {
    if (!template.printedAt) return null;
    return { type: "aside", text: `In ${vnDayTime(facts.printedAt)}` };
  },
};
