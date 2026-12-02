// ============================================================
// CÂU GIẢI THÍCH BẰNG SỐ CỦA CHÍNH ĐƠN lệch phí vận chuyển (02/12/2026, docs
// DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md mục 9).
//
// Khách nhìn viên nhãn "Phụ phí vận chuyển" rồi hỏi "phụ phí gì"; có đơn nhãn phụ phí che mất khoản chính
// là CƯỚC vượt mức sàn trợ. Tệp này ghép số đã có của đơn thành ba phần cho ô Nguyên nhân:
//   · facts       — dữ kiện, mỗi ý một dòng (cước, khách trả, sàn trợ, từng khoản phụ phí… , shop chịu);
//   · conclusion  — một câu: "Cước 121.800 đ, sàn trợ 47.600 đ, shop chịu 74.200 đ + Phí dịch vụ kho vận 9.000 đ.";
//   · notes       — khoản phí là gì + việc nên kiểm tra (chỉ ghi "nên kiểm tra", không ghi "đòi được").
// Thuần, không gọi API. Tên phụ phí và luật chọn nhãn chip do backend quyết (lib/tiktok-ship-surcharge.ts);
// ở đây chỉ ghép chữ. Import tương đối để test chạy được bằng node:test (xem __tests__).
// ============================================================

import { formatNumber } from "./format";
import {
  SHIPPING_DIFF_REASON_META,
  type ShipDiffParts,
  type ShipOutboundDetail,
  type ShippingDiffReason,
  type ShipSurchargeItem,
} from "./shipping-diff-reason";

export interface ShipDiffExplainInput {
  reason: ShippingDiffReason;
  parts?: ShipDiffParts | null;
  outbound?: ShipOutboundDetail | null;
  surcharges?: ShipSurchargeItem[];
}

export interface ShipDiffFact {
  label: string;
  /** Có dấu theo góc shop: dương = shop chịu, âm = được trả. */
  amount: number;
  /** Dòng tổng "Shop chịu". */
  total?: boolean;
}

export interface ShipDiffExplain {
  facts: ShipDiffFact[];
  /** null = đơn có chiều về / sàn bù / khoản khác (đã có nhãn riêng, đọc ở các dòng dữ kiện). */
  conclusion: string | null;
  /** Bản rất ngắn của kết luận để in dưới viên nhãn; chỉ có ở đơn nhãn Phụ phí vận chuyển. */
  summary: string | null;
  /** Mỗi ý một đoạn. */
  notes: string[];
}

const SELLER_CENTER_DETAIL = "Chi tiết quyết toán của đơn trên Seller Center";

const vnd = (n: number) => `${formatNumber(n)} đ`;

function explainFacts(p: ShipDiffParts, ob: ShipOutboundDetail | null, items: ShipSurchargeItem[]): ShipDiffFact[] {
  const facts: ShipDiffFact[] = [];
  if (ob) {
    facts.push({ label: "Cước giao đi", amount: ob.freight });
    if (ob.customerPaid !== 0) facts.push({ label: "Khách trả", amount: -ob.customerPaid });
    if (ob.platformSupport !== 0) facts.push({ label: "Sàn trợ", amount: -ob.platformSupport });
    if (ob.shopVoucher !== 0) facts.push({ label: "Shop tự giảm ship cho khách", amount: ob.shopVoucher });
  } else if (p.outbound !== 0) {
    facts.push({ label: "Cước chiều đi shop chịu", amount: p.outbound });
  }
  if (p.returnLeg !== 0) facts.push({ label: "Cước chiều về", amount: p.returnLeg });
  if (items.length > 0) for (const it of items) facts.push({ label: it.label, amount: it.amount });
  else if (p.surcharge !== 0) facts.push({ label: "Phụ phí vận chuyển", amount: p.surcharge });
  if (p.reimbursed !== 0) facts.push({ label: "Sàn bù lại", amount: -p.reimbursed });
  if (p.other !== 0) facts.push({ label: "Khoản khác", amount: p.other });
  // Làm tròn về xu để dòng tổng không dính sai số dấu phẩy động.
  const total = Math.round((p.outbound + p.returnLeg + p.surcharge - p.reimbursed + p.other) * 100) / 100;
  facts.push({ label: "Shop chịu", amount: total, total: true });
  return facts;
}

/** Kết luận + bản ngắn. Chỉ viết cho đơn GIAO ĐI BÌNH THƯỜNG có bóc được cước; ca khác trả null. */
function explainConclusion(
  p: ShipDiffParts,
  ob: ShipOutboundDetail | null,
  items: ShipSurchargeItem[]
): { conclusion: string; summary: string } | null {
  if (!ob || p.returnLeg !== 0 || p.reimbursed !== 0 || p.other !== 0) return null;
  const surchargeName = items.length === 1 ? items[0].label : "phụ phí";
  const covered: string[] = [];
  if (ob.customerPaid > 0) covered.push(`khách trả ${vnd(ob.customerPaid)}`);
  if (ob.platformSupport > 0) covered.push(`sàn trợ ${vnd(ob.platformSupport)}`);
  if (ob.shopVoucher > 0) covered.push(`shop tự giảm ship cho khách ${vnd(ob.shopVoucher)}`);

  if (p.outbound <= 0) {
    const onlyPlatform = ob.customerPaid === 0 && ob.platformSupport > 0;
    const freight = onlyPlatform
      ? `Cước ${vnd(ob.freight)} sàn trợ hết.`
      : `Cước ${vnd(ob.freight)} đã được trả đủ (${covered.join(", ")}).`;
    return {
      conclusion: p.surcharge > 0 ? `${freight} Shop chỉ chịu ${surchargeName} ${vnd(p.surcharge)}.` : freight,
      summary: onlyPlatform ? "Cước sàn trợ hết" : "Cước đã được trả đủ",
    };
  }
  const freight =
    covered.length > 0
      ? `Cước ${vnd(ob.freight)}, ${covered.join(", ")}, shop chịu ${vnd(p.outbound)}`
      : `Cước ${vnd(ob.freight)} không có khoản khách trả hay sàn trợ, shop chịu trọn`;
  return {
    conclusion: p.surcharge > 0 ? `${freight} + ${surchargeName} ${vnd(p.surcharge)}.` : `${freight}.`,
    summary: `Cước shop chịu ${formatNumber(p.outbound)}`,
  };
}

/** Lời giải thích của đơn nhãn Phụ phí vận chuyển ĐÃ gọi được tên từng khoản. */
function namedSurchargeNotes(p: ShipDiffParts, items: ShipSurchargeItem[]): string[] {
  const notes: string[] = [];
  for (const it of items) {
    notes.push(`${it.label}: ${it.hint}.`);
    // Sàn thu rồi trả lại một phần ở bản kê sau: Seller Center chỉ hiện số của bản kê đầu nên khách sẽ thấy lệch.
    if (it.returned > 0) {
      notes.push(
        `${it.label}: sàn thu ${vnd(it.charged)}, sau đó trả lại ${vnd(it.returned)} ở bản kê sau. ${SELLER_CENTER_DETAIL} có thể chỉ hiện ${vnd(it.charged)}.`
      );
    }
  }
  // Ghi chú "tên tạm" MỘT lần cho mọi khoản chưa thấy chữ Seller Center (không lặp ở từng dòng).
  const provisional = items.filter((it) => it.provisional).map((it) => `“${it.label}”`);
  if (provisional.length > 0) {
    notes.push(`Tên ${provisional.join(", ")} do Hubsell tạm dịch, trên Seller Center có thể ghi khác.`);
  }
  notes.push(
    p.outbound > 0
      ? `Cước giao đi sàn tính theo cân nặng, kích thước đơn vị vận chuyển đo được. Nếu cước hoặc phụ phí cao bất thường so với kiện hàng thật, nên kiểm tra trọng lượng kiện hàng được tính phí ở ${SELLER_CENTER_DETAIL}.`
      : `Nếu phụ phí cao bất thường so với kiện hàng thật, nên kiểm tra ${SELLER_CENTER_DETAIL}.`
  );
  return notes;
}

function explainNotes(reason: ShippingDiffReason, p: ShipDiffParts, items: ShipSurchargeItem[]): string[] {
  const generic = SHIPPING_DIFF_REASON_META[reason].hint;
  if (reason !== "LOGISTICS_SURCHARGE") return [generic];
  if (items.length > 0) return namedSurchargeNotes(p, items);
  // Bản kê cũ chưa lưu tên từng khoản: giữ lời giải thích chung, thêm lời nhắc khi shop còn chịu cả cước.
  return p.outbound > 0
    ? [
        generic,
        `Đơn này shop còn chịu cả một phần cước: sàn tính cước theo cân nặng, kích thước đơn vị vận chuyển đo được. Nên kiểm tra trọng lượng kiện hàng được tính phí ở ${SELLER_CENTER_DETAIL}.`,
      ]
    : [generic];
}

/** null = chưa tách được tiền (Shopee, Lazada, đơn TikTok chưa có bản kê, backend cũ) → nơi gọi chỉ hiện lời giải thích chung. */
export function shipDiffExplain(o: ShipDiffExplainInput): ShipDiffExplain | null {
  const p = o.parts;
  if (!p) return null;
  const ob = o.outbound ?? null;
  const items = o.surcharges ?? [];
  const concluded = explainConclusion(p, ob, items);
  return {
    facts: explainFacts(p, ob, items),
    conclusion: concluded?.conclusion ?? null,
    summary: o.reason === "LOGISTICS_SURCHARGE" ? (concluded?.summary ?? null) : null,
    notes: explainNotes(o.reason, p, items),
  };
}

/** Ô Excel "Tên phụ phí": "Phí dịch vụ kho vận 12.000; Phí kiện quá cân 21.000" (số ròng); rỗng = chưa gọi được tên. */
export function shipSurchargeNamesText(items: ShipSurchargeItem[] | undefined): string {
  return (items ?? []).map((it) => `${it.label} ${formatNumber(it.amount)}`).join("; ");
}
