import { cleanShopMessage } from "../template/content-rules";
import type { PrintBlock } from "./types";

export const shopMessage: PrintBlock = {
  key: "shopMessage",
  build(_facts, template) {
    const text = cleanShopMessage(template.shopMessage);
    return text ? { type: "line", text } : null;
  },
};
