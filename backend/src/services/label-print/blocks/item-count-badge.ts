import type { PrintBlock } from "./types";

/** Dấu "N MÓN" đảo màu — người đóng hàng liếc là biết đơn lấy nhiều hơn một món. */
export const itemCountBadge: PrintBlock = {
  key: "itemCount",
  build(facts, template) {
    if (!template.itemCount || facts.totalQuantity < 2) return null;
    return {
      type: "badge",
      text: `${facts.totalQuantity} MÓN`,
      style: "solid",
      big: { value: String(facts.totalQuantity), unit: "MÓN" },
    };
  },
};
