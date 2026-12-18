import type { OrderPnlDto, OrderPnlSectionKey } from "../types/api";
import { groupVN } from "./format";

// ============================================================
// Phần THUẦN của tab "Lãi lỗ đơn hàng" (components/OrderPnlPanel.tsx): chữ, màu và thanh tỉ
// trọng. Số do máy chủ dựng sẵn (OrderPnlDto) — ở đây không có phép tính tài chính nào ngoài
// phép chia để ra phần trăm. Test: lib/__tests__/order-pnl.test.ts.
// ============================================================

export type PnlShareKey = OrderPnlSectionKey | "cost" | "profit";

/**
 * Màu từng nhóm — cùng họ màu với vòng Cơ cấu chi phí của màn Tài chính (lib/finance-breakdown.ts) để
 * một loại chi phí mang một màu trên cả app: phí sàn cam, thuế đỏ, voucher hồng, vận chuyển xanh ngọc,
 * giá vốn xanh dương; lợi nhuận là màu nhấn của app.
 */
export const PNL_COLOR: Record<PnlShareKey, string> = {
  cost: "#3b82f6",
  fee: "#f97316",
  shipping: "#14b8a6",
  tax: "#ef4444",
  discount: "#ec4899",
  refund: "#f43f5e",
  other: "#94a3b8",
  subsidy: "#10b981",
  profit: "#10b981",
};

/** Tên ngắn trên chú thích của thanh tỉ trọng. */
const SHARE_LABEL: Record<PnlShareKey, string> = {
  cost: "Giá vốn",
  fee: "Phí sàn",
  shipping: "Vận chuyển",
  tax: "Thuế",
  discount: "Giảm giá",
  refund: "Hoàn tiền",
  other: "Khác",
  subsidy: "Sàn trợ giá",
  profit: "Lợi nhuận",
};

const SHARE_ORDER: PnlShareKey[] = ["cost", "fee", "shipping", "tax", "discount", "refund", "other"];

export interface PnlShare {
  key: PnlShareKey;
  label: string;
  /** Độ lớn (dương) của khoản. */
  amount: number;
  /** Phần trăm trên GIÁ TRỊ ĐƠN HÀNG; null khi đơn không có giá trị. */
  percent: number | null;
  color: string;
}

/** Phần trăm của một khoản trên giá trị đơn hàng (giữ dấu); null khi giá trị đơn ≤ 0. */
export function percentOfOrder(amount: number, orderValue: number): number | null {
  if (!(orderValue > 0)) return null;
  return (amount / orderValue) * 100;
}

/**
 * THANH "TIỀN CỦA ĐƠN ĐI ĐÂU": mỗi khoản TRỪ (nhóm có tổng âm + giá vốn) là một đoạn, lợi nhuận dương là
 * đoạn cuối. Bề rộng đoạn chia theo độ lớn giữa các đoạn với nhau — đơn lỗ không có đoạn lợi nhuận, các
 * khoản trừ lấp kín thanh (tổng phần trăm khi đó vượt 100 %, đúng nghĩa "chi nhiều hơn thu"). Nhóm ghi có
 * (sàn trợ giá) không phải khoản trừ nên không nằm trên thanh. Đơn hủy / đơn không có khoản nào → rỗng.
 */
export function pnlShares(dto: OrderPnlDto): PnlShare[] {
  if (dto.cancelled) return [];
  const amountOf = new Map<PnlShareKey, number>();
  for (const s of dto.sections) if (s.total < 0) amountOf.set(s.key, -s.total);
  if (dto.cost.total < 0) amountOf.set("cost", -dto.cost.total);
  const keys: PnlShareKey[] = SHARE_ORDER.filter((k) => (amountOf.get(k) ?? 0) >= 0.5);
  if (dto.profit >= 0.5) {
    amountOf.set("profit", dto.profit);
    keys.push("profit");
  }
  return keys.map((key) => {
    const amount = amountOf.get(key) ?? 0;
    return {
      key,
      label: SHARE_LABEL[key],
      amount,
      percent: percentOfOrder(amount, dto.orderValue),
      color: PNL_COLOR[key],
    };
  });
}

/** "32 %" / "8,5 %" / "< 0,1 %" — một chữ số thập phân, bỏ ",0". */
export function formatPercent(p: number): string {
  const abs = Math.abs(p);
  if (abs > 0 && abs < 0.05) return "< 0,1 %";
  const text = abs.toFixed(1).replace(".", ",").replace(/,0$/, "");
  return `${p < 0 ? "−" : ""}${text} %`;
}

/** Số có dấu của một dòng: "−47.559 ₫" (trừ) / "+4.000 ₫" (cộng) / "0 ₫". Dấu trừ thật U+2212 như web. */
export function signedMoney(v: number): string {
  const rounded = Math.round(v);
  if (rounded === 0) return "0 ₫";
  return `${rounded < 0 ? "−" : "+"}${groupVN(Math.abs(rounded))} ₫`;
}

export type PnlVerdict = "profit" | "loss" | "even";

/** Đơn lỗ = lãi < 0, bằng 0 không phải lỗ (định nghĩa chung, backend lib/finance-definitions.ts). */
export function pnlVerdict(profit: number): PnlVerdict {
  const rounded = Math.round(profit);
  return rounded > 0 ? "profit" : rounded < 0 ? "loss" : "even";
}

export interface PnlStatusMeta {
  label: string;
  tone: "settled" | "estimated" | "neutral";
  /** Câu giải thích dưới bảng; rỗng = không cần nói thêm. */
  hint: string;
}

/** Nhãn độ chắc của số: đã đối soát / sàn ước tính / tạm tính / đã hủy. */
export function pnlStatus(dto: Pick<OrderPnlDto, "status" | "cancelled">): PnlStatusMeta {
  if (dto.cancelled) return { label: "Đơn đã hủy", tone: "neutral", hint: "" };
  if (dto.status === "settled") return { label: "Đã đối soát", tone: "settled", hint: "" };
  if (dto.status === "estimated") {
    return {
      label: "Sàn ước tính",
      tone: "estimated",
      hint: "Phí và tiền sàn trả về là số ước tính của sàn, có thể đổi khi sàn quyết toán.",
    };
  }
  return {
    label: "Tạm tính",
    tone: "neutral",
    hint: "Sàn chưa báo phí của đơn này nên lợi nhuận đang tạm tính, chưa trừ phí sàn.",
  };
}

/** Nhãn loại hoàn / trả — cùng chữ với nhãn trên bảng Lãi/Lỗ thực hiện của web. */
export const RETURN_TYPE_LABEL: Record<NonNullable<OrderPnlDto["returnType"]>, string> = {
  REFUND_ONLY: "Hoàn tiền 100%",
  PARTIAL_REFUND: "Hoàn 1 phần",
  PARTIAL_RETURN: "Trả 1 phần SP",
  FULL_RETURN: "Hoàn toàn bộ",
};

/**
 * Chữ trên nhãn hoàn / trả có DẤU HOÀN MỘT PHẦN của sàn (18/12/2026) — bản chép tay của
 * frontend/src/lib/return-label.ts, sửa luật phải sửa cả hai. Shopee báo tiền hoàn ít hơn mức tối đa
 * (`returnRefundAdjusted = true`): "Hoàn tiền 100%" → "Hoàn 1 phần", "Hoàn toàn bộ" → "Trả hàng · hoàn
 * 1 phần". Sàn báo false / chưa trả dấu → chữ như trước. Chỉ đổi chữ, không đổi con số nào.
 */
export function returnTypeLabel(
  type: NonNullable<OrderPnlDto["returnType"]>,
  adjusted?: boolean | null
): string {
  if (adjusted === true && type === "FULL_RETURN") return "Trả hàng · hoàn 1 phần";
  if (adjusted === true && type === "REFUND_ONLY") return RETURN_TYPE_LABEL.PARTIAL_REFUND;
  return RETURN_TYPE_LABEL[type];
}

/** Dòng tiền sàn trả về: hóa đơn quầy không có sàn nên gọi là Doanh thu. */
export function payoutLabel(dto: Pick<OrderPnlDto, "channelName" | "status" | "cancelled">): string {
  if (dto.channelName === "OFFLINE") return "Doanh thu";
  return dto.status === "estimated" && !dto.cancelled ? "Tiền sàn trả về (ước tính)" : "Tiền sàn trả về";
}

/**
 * Dòng phụ của nhóm GIÁ VỐN, đứng sau các dòng hàng: phần giá vốn đã thu hồi nhờ hàng hoàn về kho (cộng
 * lại), và — chỉ khi các dòng không khép về tổng (đơn cũ chưa có dòng hàng) — một dòng chốt. Nhờ vậy
 * Σ dòng hàng + Σ dòng phụ luôn = cost.total, người xem tự cộng được.
 */
export function pnlCostExtras(cost: OrderPnlDto["cost"]): { label: string; amount: number }[] {
  const extras: { label: string; amount: number }[] = [];
  if (cost.recovered >= 0.5) extras.push({ label: "Thu hồi giá vốn (hàng hoàn về kho)", amount: cost.recovered });
  if (cost.lines.length > 0) {
    const listed = cost.lines.reduce((sum, l) => sum + l.amount, 0) + cost.recovered;
    const gap = cost.total - listed;
    if (Math.abs(gap) >= 1) extras.push({ label: "Điều chỉnh giá vốn khác", amount: gap });
  }
  return extras;
}

/** Số chốt trên thẻ đầu tab: "45.591 ₫" / "−12.000 ₫" — lãi không kèm dấu cộng, lỗ dấu trừ thật. */
export function profitMoney(v: number): string {
  const rounded = Math.round(v);
  return `${rounded < 0 ? "−" : ""}${groupVN(Math.abs(rounded))} ₫`;
}
