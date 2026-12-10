import type { PrintBlock } from "./types";

export const buyerNote: PrintBlock = {
  key: "buyerNote",
  build(facts, template) {
    if (!template.orderNotes || !template.buyerNote || !facts.buyerNote) return null;
    return { type: "note", label: "Khách nhắn:", text: facts.buyerNote };
  },
};
