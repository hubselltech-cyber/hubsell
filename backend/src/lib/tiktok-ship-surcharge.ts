/**
 * PHỤ PHÍ VẬN CHUYỂN TIKTOK — gọi đúng tên từng khoản (02/12/2026, docs
 * DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md mục 9).
 *
 * Cột `shipOther` của bản kê gộp 13 khóa của `shipping_cost_breakdown`; khách nhìn chip "Phụ phí vận
 * chuyển" không biết là phí gì (01/12/2026 khách hỏi thẳng anh Trung "phụ phí gì"). Từ lượt này bản kê
 * lưu thêm `shipOtherDetail` = { khóa: { charged, returned } } cho các khóa có số ròng KHÁC 0, và MỘT
 * bảng tên ở đây dùng chung cho chip, lời giải thích, Excel.
 *
 * LUẬT ĐẶT TÊN: tên phải là chữ Seller Center Việt Nam. Khóa nào chưa thấy chữ sàn thì `confirmed = false`
 * (TÊN TẠM, dịch từ mô tả tài liệu API đọc 02/12/2026) — giao diện ghi chú "tên tạm dịch" ở lời giải
 * thích. Thấy chữ thật trên Seller Center thì sửa `label` + đặt `confirmed = true`, không sửa chỗ khác.
 */

/** 13 khóa cấp 1 của shipping_cost_breakdown gom vào cột shipOther (âm = sàn trừ shop). Thứ tự = thứ tự lưu. */
export const TIKTOK_SHIP_SURCHARGE_KEYS = [
  "signature_confirmation_fee_amount",
  "shipping_insurance_fee_amount",
  "logistics_service_fee",
  "shipping_app_service_fee_amount",
  "international_leg_logistics_amount",
  "seller_self_shipping_service_fee_amount",
  "distant_shipping_fee_amount",
  "replacement_shipping_fee_amount",
  "exchange_shipping_fee_amount",
  // Docs 31/10/2026: kiện hàng nguy hiểm / quá cân / quá khổ — sàn thu thêm của shop
  "hazmat_noncompliance_fee",
  "hazmat_handling_fee",
  "non_standard_weight_fee",
  "non_standard_dimension_fee",
] as const;

export type TiktokShipSurchargeKey = (typeof TIKTOK_SHIP_SURCHARGE_KEYS)[number];

export interface TiktokShipSurchargeName {
  /** Tên hiện cho khách. */
  label: string;
  /** true = đúng chữ Seller Center VN đã thấy; false = TÊN TẠM dịch từ tài liệu API. */
  confirmed: boolean;
  /** Một câu giải thích theo mô tả tài liệu API của sàn (không kết luận đòi được hay không). */
  hint: string;
}

export const TIKTOK_SHIP_SURCHARGE_NAMES: Record<TiktokShipSurchargeKey, TiktokShipSurchargeName> = {
  // Chữ sàn: "Phí dịch vụ kho vận" — màn Chi tiết quyết toán trên app Seller Center, khách chụp 02/12/2026.
  // ✅ ĐÃ ĐỐI CHIẾU bản kê thô trên prod 02/12/2026 (scripts/tiktok-fee-shape-probe.ts orders=…, 3 đơn):
  // khóa `logistics_service_fee` mang đúng số của dòng "Phí dịch vụ kho vận" (−12.000 / −30.000 / −24.000).
  // Tài liệu API: "an amount per order, based on the parcel's weight tier and shipping route".
  // Lưu ý: sàn có thể trả lại một phần ở bản kê SAU (đơn mẫu: −12.000 rồi +3.000) → Hubsell lưu số RÒNG
  // (9.000), còn màn Chi tiết quyết toán của Seller Center chỉ hiện số của bản kê đầu (12.000).
  logistics_service_fee: {
    label: "Phí dịch vụ kho vận",
    confirmed: true,
    hint: "Sàn thu theo từng đơn, mức phí theo nấc cân nặng của kiện và tuyến giao",
  },
  signature_confirmation_fee_amount: {
    label: "Phí xác nhận chữ ký",
    confirmed: false,
    hint: "Phí cho kiện cần người nhận ký xác nhận",
  },
  shipping_insurance_fee_amount: {
    label: "Phí bảo hiểm vận chuyển",
    confirmed: false,
    hint: "Phí bảo hiểm vận chuyển mua thêm của sàn",
  },
  shipping_app_service_fee_amount: {
    label: "Phí dịch vụ ứng dụng vận chuyển",
    confirmed: false,
    hint: "Phí dịch vụ khi tạo vận đơn qua ứng dụng vận chuyển",
  },
  international_leg_logistics_amount: {
    label: "Phí vận chuyển chặng quốc tế",
    confirmed: false,
    hint: "Cước chặng quốc tế của đơn xuyên biên giới",
  },
  seller_self_shipping_service_fee_amount: {
    label: "Phí dịch vụ người bán tự vận chuyển",
    confirmed: false,
    hint: "Phí dịch vụ cho đơn giao bằng đơn vị vận chuyển của riêng shop",
  },
  distant_shipping_fee_amount: {
    label: "Phí vận chuyển vùng xa",
    confirmed: false,
    hint: "Phí giao tới vùng xa",
  },
  replacement_shipping_fee_amount: {
    label: "Phí vận chuyển hàng thay thế",
    confirmed: false,
    hint: "Cước giao hàng thay thế shop chịu",
  },
  exchange_shipping_fee_amount: {
    label: "Phí vận chuyển đổi hàng",
    confirmed: false,
    hint: "Cước giao hàng đổi shop chịu",
  },
  hazmat_noncompliance_fee: {
    label: "Phí vi phạm quy định hàng nguy hiểm",
    confirmed: false,
    hint: "Kiện có hàng nguy hiểm gửi đi mà thiếu khai báo hoặc đóng gói không đúng quy định, do đơn vị vận chuyển đánh giá",
  },
  hazmat_handling_fee: {
    label: "Phí xử lý hàng nguy hiểm",
    confirmed: false,
    hint: "Phí xử lý thêm cho kiện có hàng nguy hiểm",
  },
  non_standard_weight_fee: {
    label: "Phí kiện quá cân",
    confirmed: false,
    hint: "Kiện vượt khoảng cân nặng tiêu chuẩn, mức phí do sàn quy định, thu khi kiện được giao",
  },
  non_standard_dimension_fee: {
    label: "Phí kiện quá khổ",
    confirmed: false,
    hint: "Kiện vượt khoảng kích thước tiêu chuẩn, mức phí do sàn quy định, thu khi kiện được giao",
  },
};

/** Tên chung khi bản kê không lưu chi tiết (bản kê ghi trước lượt này) hoặc gặp khóa lạ. */
export const SHIP_SURCHARGE_GENERIC_LABEL = "Phụ phí vận chuyển";

/**
 * Một khóa phụ phí của đơn, số CÓ DẤU như sàn ghi, đã cộng qua mọi dòng / mọi bản kê:
 *   charged  = tổng các lần sàn THU (≤ 0);
 *   returned = tổng các lần sàn TRẢ LẠI (≥ 0) — thường nằm ở bản kê sau.
 * Số ròng của khóa = charged + returned. Lưu tách hai chiều vì màn Chi tiết quyết toán của Seller Center
 * chỉ hiện số của bản kê đầu (prod 02/12/2026: thu 12.000 đ, bản kê sau trả lại 3.000 đ → ròng 9.000 đ);
 * chỉ lưu số ròng thì khách so với sàn sẽ thấy lệch mà không biết vì sao.
 */
// `type`, không phải `interface`: kiểu JSON đầu vào của Prisma cần chữ ký chỉ mục ngầm, interface không có.
export type ShipOtherEntry = {
  charged: number;
  returned: number;
};

/** Chi tiết lưu ở TiktokOrderSettlement.shipOtherDetail: khóa API → { charged, returned }. */
export type ShipOtherDetail = Partial<Record<TiktokShipSurchargeKey, ShipOtherEntry>>;

const cents = (n: number) => Math.round(n * 100);

/**
 * Dựng chi tiết để lưu từ giá trị TỪNG DÒNG giao dịch của mỗi khóa (số có dấu). Chỉ giữ khóa có số ròng
 * KHÁC 0 (thu rồi trả lại hết thì shop không chịu gì), theo thứ tự cố định của bảng khóa để hai lần đồng
 * bộ cùng số ra cùng một JSON. Không khóa nào → null.
 */
export function buildShipOtherDetail(
  lineValuesOfKey: (key: TiktokShipSurchargeKey) => readonly number[]
): ShipOtherDetail | null {
  const out: ShipOtherDetail = {};
  let any = false;
  for (const key of TIKTOK_SHIP_SURCHARGE_KEYS) {
    let charged = 0;
    let returned = 0;
    for (const v of lineValuesOfKey(key)) {
      const c = cents(v);
      if (c < 0) charged += c;
      else returned += c;
    }
    if (charged + returned === 0) continue;
    out[key] = { charged: charged / 100, returned: returned / 100 };
    any = true;
  }
  return any ? out : null;
}

/** Một khoản phụ phí của đơn để hiện cho khách. Mọi số theo góc shop. */
export interface ShipSurchargeItem {
  key: string;
  label: string;
  /** true = tên tạm dịch (chưa thấy chữ Seller Center). */
  provisional: boolean;
  hint: string;
  /** Số RÒNG shop chịu = charged − returned (dương = shop chịu; âm = sàn trả lại nhiều hơn đã thu). */
  amount: number;
  /** Sàn đã thu (dương) — số khách thấy ở bản kê đầu trên Seller Center. */
  charged: number;
  /** Sàn đã trả lại (dương; 0 = không trả lại). */
  returned: number;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Đọc cột JSON đã lưu thành danh sách khoản phụ phí, khoản lớn trước (cùng tiền thì theo thứ tự bảng khóa).
 * Phòng thủ: cột null / không phải object, mục không đúng dạng { charged, returned } hoặc số ròng bằng 0
 * → bỏ; khóa không có trong bảng tên (bản kê ghi bằng bản mã mới hơn) → tên chung, đánh dấu tạm.
 * Trả [] khi không có gì để gọi tên — nơi gọi giữ nhãn chung "Phụ phí vận chuyển".
 */
export function shipSurchargeItems(detail: unknown): ShipSurchargeItem[] {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return [];
  const order = new Map<string, number>(TIKTOK_SHIP_SURCHARGE_KEYS.map((k, i) => [k, i]));
  const items: ShipSurchargeItem[] = [];
  for (const [key, raw] of Object.entries(detail as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const charged = finite((raw as Partial<ShipOtherEntry>).charged);
    const returned = finite((raw as Partial<ShipOtherEntry>).returned);
    if (charged === null || returned === null) continue;
    const net = cents(charged) + cents(returned);
    if (net === 0) continue;
    const name = (TIKTOK_SHIP_SURCHARGE_NAMES as Record<string, TiktokShipSurchargeName | undefined>)[key];
    items.push({
      key,
      label: name?.label ?? SHIP_SURCHARGE_GENERIC_LABEL,
      provisional: name ? !name.confirmed : true,
      hint: name?.hint ?? "Khoản vận chuyển sàn thu thêm, Hubsell chưa có tên riêng",
      amount: (0 - net) / 100,
      charged: (0 - cents(charged)) / 100,
      returned: cents(returned) / 100,
    });
  }
  return items.sort(
    (a, b) => b.amount - a.amount || (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99)
  );
}

/**
 * Danh sách khoản phụ phí CHỈ KHI khớp với cột tổng `shipOther` (từng xu). Chi tiết và tổng ghi cùng một
 * lượt nên luôn khớp; lệch nghĩa là dòng bị sửa tay / ghi dở → không gọi tên, để nhãn chung còn hơn gọi sai.
 */
export function shipSurchargeItemsMatching(detail: unknown, shipOther: number): ShipSurchargeItem[] {
  const items = shipSurchargeItems(detail);
  if (items.length === 0) return items;
  const sum = items.reduce((s, it) => s + cents(it.amount), 0);
  return sum === 0 - cents(shipOther) ? items : [];
}

/**
 * NHÃN CHIP của đơn có phụ phí: một khoản → tên khoản đó; nhiều khoản → tên khoản LỚN NHẤT + "+N khoản";
 * không gọi được tên → null (nơi gọi dùng nhãn chung). Số tiền trên chip là TỔNG các khoản.
 */
export function shipSurchargeChip(items: ShipSurchargeItem[]): { label: string; amount: number } | null {
  if (items.length === 0) return null;
  const amount = items.reduce((s, it) => s + cents(it.amount), 0) / 100;
  const label = items.length === 1 ? items[0].label : `${items[0].label} +${items.length - 1} khoản`;
  return { label, amount };
}
