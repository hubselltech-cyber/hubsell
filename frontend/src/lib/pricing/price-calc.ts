// ============================================================
// HÀM TÍNH GIÁ BÁN — phần lõi của màn "Tính giá bán" (docs/TINH-GIA-BAN.md).
//
// Thuần số học, không biết sàn nào, không đọc bảng phí: nơi gọi đưa vào danh sách khoản trừ đang
// áp dụng. Nhờ vậy lát sau (lấy phí thật của gian, chọn sản phẩm có sẵn) dùng lại nguyên hàm này.
//
// Quy ước: mọi số tiền là ĐỒNG NGUYÊN. Từng khoản phí làm tròn tới đồng rồi mới cộng, nên các
// dòng trên màn cộng lại đúng bằng tổng. Tính cho đơn MỘT sản phẩm.
// ============================================================

export type DeductionGroup = "category" | "required" | "program" | "tax" | "marketing";

/** Một khoản trừ vào giá bán: phần % (có thể có trần) cộng phần cố định mỗi đơn. */
export interface Deduction {
  id: string;
  label: string;
  group: DeductionGroup;
  /** % trên giá bán. */
  percent: number;
  /** Trần của phần % (đ); null = không trần. */
  cap: number | null;
  /** Số tiền cố định mỗi đơn (đ). */
  perOrder: number;
}

export interface PriceInput {
  /** Giá vốn sản phẩm (đ). */
  cost: number;
  /** Đóng gói và chi phí khác mỗi đơn (đ). */
  extraCost: number;
  deductions: Deduction[];
}

export interface PriceBreakdown {
  price: number;
  /** Giá vốn + đóng gói. */
  baseCost: number;
  lines: { deduction: Deduction; amount: number }[];
  /** Tổng theo nhóm, để vẽ thanh chia tiền. */
  byGroup: Record<DeductionGroup, number>;
  /** Tổng mọi khoản trừ (không gồm giá vốn). */
  deducted: number;
  /** Lãi mỗi đơn; âm = lỗ. */
  profit: number;
  /** Lãi ÷ giá bán, tính bằng %; giá bán 0 → 0. */
  marginPercent: number;
}

/** Bước làm tròn giá gợi ý: lên tròn nghìn. */
export const PRICE_STEP = 1000;

/** Số tiền của một khoản trừ ở mức giá `price`. */
export function deductionAmount(d: Deduction, price: number): number {
  const byPercent = (price * d.percent) / 100;
  return Math.round(d.cap === null ? byPercent : Math.min(byPercent, d.cap)) + d.perOrder;
}

/** Chia tiền của một đơn ở mức giá `price`: từng khoản trừ, tổng theo nhóm, lãi. */
export function breakdownAt(input: PriceInput, price: number): PriceBreakdown {
  const byGroup: Record<DeductionGroup, number> = { category: 0, required: 0, program: 0, tax: 0, marketing: 0 };
  const lines = input.deductions.map((deduction) => {
    const amount = deductionAmount(deduction, price);
    byGroup[deduction.group] += amount;
    return { deduction, amount };
  });
  const baseCost = input.cost + input.extraCost;
  const deducted = lines.reduce((sum, l) => sum + l.amount, 0);
  const profit = price - deducted - baseCost;
  return { price, baseCost, lines, byGroup, deducted, profit, marginPercent: price > 0 ? (profit / price) * 100 : 0 };
}

/**
 * Giá bán thấp nhất để lãi đạt `marginPercent` % giá bán (0 = hòa vốn), CHƯA làm tròn.
 *
 * Không có trần: giá = (vốn + phí cố định) ÷ (1 − tổng % − % lãi). Khoản có trần (Voucher Xtra
 * 5,6 %, tối đa 50.000 đ) làm công thức gãy khúc: qua ngưỡng trần ÷ %, khoản đó thành số tiền cố
 * định. Xét từng khúc giữa các ngưỡng, khúc nào cho nghiệm nằm đúng trong khúc thì lấy. Lãi theo
 * giá là đường lồi (qua mỗi ngưỡng độ dốc chỉ tăng) và âm ở giá 0 nên nghiệm nếu có là duy nhất.
 *
 * Trả null khi không giá nào đạt: tổng % phí + % lãi từ 100 % trở lên.
 */
export function priceForMargin(input: PriceInput, marginPercent: number): number | null {
  const fixed = input.cost + input.extraCost + input.deductions.reduce((s, d) => s + d.perOrder, 0);
  const capped = input.deductions
    .filter((d) => d.cap !== null && d.percent > 0)
    .map((d) => ({ d, threshold: ((d.cap as number) * 100) / d.percent }))
    .sort((a, b) => a.threshold - b.threshold);
  const uncappedPercent = input.deductions.filter((d) => d.cap === null).reduce((s, d) => s + d.percent, 0);

  // Khúc k: k khoản có ngưỡng thấp nhất đã chạm trần, các khoản còn lại vẫn tính theo %.
  for (let k = 0; k <= capped.length; k++) {
    const from = k === 0 ? 0 : capped[k - 1].threshold;
    const to = k === capped.length ? Infinity : capped[k].threshold;
    const capsHit = capped.slice(0, k).reduce((s, c) => s + (c.d.cap as number), 0);
    const percentLeft = uncappedPercent + capped.slice(k).reduce((s, c) => s + c.d.percent, 0);
    const keep = 1 - (percentLeft + marginPercent) / 100;
    if (keep <= 0) continue;
    const price = (fixed + capsHit) / keep;
    if (price >= from && price <= to) return price;
  }
  return null;
}

/**
 * Giá gợi ý để lãi đạt `marginPercent` %: nghiệm của priceForMargin làm tròn LÊN bước nghìn, rồi
 * soát lại bằng đúng phép chia tiền đang hiện trên màn (từng khoản đã làm tròn đồng). Vì làm tròn
 * từng khoản có thể lệch vài đồng, chưa đạt thì nhích thêm một bước: giá gợi ý không bao giờ lỗ
 * hơn mức khách đặt.
 */
export function suggestPrice(input: PriceInput, marginPercent: number): number | null {
  const exact = priceForMargin(input, marginPercent);
  if (exact === null || !Number.isFinite(exact)) return null;
  let price = Math.max(PRICE_STEP, Math.ceil(exact / PRICE_STEP) * PRICE_STEP);
  for (let i = 0; i < 3; i++) {
    const b = breakdownAt(input, price);
    if (b.profit >= (price * marginPercent) / 100) return price;
    price += PRICE_STEP;
  }
  return price;
}

/** Ô nhập % kiểu Việt Nam ("5,6" hoặc "5.6") → số; rỗng hoặc sai → null. Chặn ngoài 0–100. */
export function parsePercent(text: string | null | undefined): number | null {
  // Nhận cả null / undefined: dữ liệu lưu trên máy khách từ bản cũ có thể thiếu trường mới thêm.
  const cleaned = (text ?? "").trim().replace(",", ".");
  if (!cleaned || !/^\d+(\.\d*)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

/** 16.81 → "16,81 %", 6 → "6 %" (tối đa hai số lẻ, dấu phẩy thập phân). */
export function formatPercent(value: number): string {
  return `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(value)} %`;
}
