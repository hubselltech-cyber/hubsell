import type { PrintBlock } from "./types";

export const sellerNote: PrintBlock = {
  key: "sellerNote",
  build(facts, template) {
    if (!template.orderNotes || !template.sellerNote || !facts.sellerNote) return null;
    return { type: "note", label: "Shop ghi:", text: facts.sellerNote };
  },
};
