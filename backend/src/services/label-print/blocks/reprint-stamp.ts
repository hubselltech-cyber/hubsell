import { vnDayTime, type PrintBlock } from "./types";

/** Tem in lại: kho thấy hai tờ cùng mã thì biết tờ nào là bản in lại, tránh gửi trùng kiện. */
export const reprintStamp: PrintBlock = {
  key: "reprint",
  build(facts, template) {
    if (!template.reprint || !facts.firstPrintedAt) return null;
    const at = vnDayTime(facts.firstPrintedAt);
    return { type: "badge", text: `IN LẠI · lần đầu ${at}`, short: `IN LẠI ${at}`, style: "outline" };
  },
};
