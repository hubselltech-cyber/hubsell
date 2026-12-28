/**
 * TÁCH TỔNG APP STORE = GIÁ GÓI + PHÍ DỊCH VỤ APP STORE (02/12/2026, anh Trung
 * chốt 30/11 — docs/APPLE-IAP-MUA-GOI-TRONG-APP.md mục 7).
 *
 * Tổng thanh toán LUÔN là giá StoreKit (đúng số bảng Apple sẽ hiện). Giá gói là
 * giá web backend trả trong catalog. Phí = tổng − giá gói, ghi bằng SỐ TIỀN —
 * ⛔ không bao giờ đổi ra phần trăm (chênh thực 17,6–20 % vì ÷ 0,85 rồi làm tròn
 * lên mức giá Apple; ghi "15 %" là sai).
 *
 * Trả null = KHÔNG tách được → màn hiện y như trước (chỉ displayPrice, mua thẳng).
 * Các ca trả null:
 *  - backend cũ / lỗi: không có giá web, giá web không phải số nguyên dương;
 *  - StoreKit không trả giá dạng số, hoặc số lẻ (VND không có số lẻ);
 *  - tiền không phải VND (storefront khác Việt Nam — giá web là VND, không trừ được);
 *  - phí ≤ 0 (giá App Store bằng / thấp hơn giá web);
 *  - phí vượt trần: tổng > giá web ÷ 0,7. Căn cứ: hoa hồng Apple cao nhất 30 %,
 *    nên giá "web ÷ (1 − hoa hồng)" không thể quá mức này; vượt = giá web vừa bị
 *    đổi trên HQ (khuyến mãi…) mà giá App Store chưa đổi → gọi phần chênh là
 *    "phí dịch vụ App Store" sẽ là nói sai, nên thôi không tách.
 */
export interface AppStoreSplit {
  /** Giá gói (= giá web), VND. */
  planPrice: number;
  /** Phí dịch vụ App Store = tổng − giá gói, VND, luôn > 0. */
  fee: number;
  /** Tổng thanh toán = giá StoreKit, VND. */
  total: number;
}

/** Hoa hồng App Store cao nhất (30 %) — trần của phần chênh được gọi là "phí dịch vụ". */
export const APP_STORE_MAX_COMMISSION = 0.3;

export function splitAppStorePrice(input: {
  webPrice: unknown;
  storePrice: unknown;
  currency: unknown;
}): AppStoreSplit | null {
  const { webPrice, storePrice, currency } = input;
  if (typeof currency !== "string" || currency.toUpperCase() !== "VND") return null;
  if (typeof webPrice !== "number" || !Number.isInteger(webPrice) || webPrice <= 0) return null;
  if (typeof storePrice !== "number" || !Number.isInteger(storePrice) || storePrice <= 0) return null;
  const fee = storePrice - webPrice;
  if (fee <= 0) return null;
  if (storePrice * (1 - APP_STORE_MAX_COMMISSION) > webPrice) return null;
  return { planPrice: webPrice, fee, total: storePrice };
}

/**
 * Bản dựng đầu tiên được phép tách dòng phí. Phần này PHẢI đi qua duyệt của
 * Apple trong một bản dựng kho riêng (anh Trung 30/11/2026: bản iOS riêng sau
 * 1.6.0, ⛔ không OTA). Mã nằm chung cây với mọi bản OTA sửa lỗi, nên rào ngay
 * trong mã: runtimeVersion (= version của bản dựng gốc, policy appVersion) thấp
 * hơn mốc này thì KHÔNG tách — một bản OTA đẩy cho 1.6.2 trở về trước vẫn hiện y như cũ.
 *
 * 28/12/2026: mốc cũ "1.6.1" đã lỗi thời — bản kho 1.6.1 (03/12) và 1.6.2 (15/12)
 * ra mà KHÔNG có dòng phí, nên nâng lên bản kho kế tiếp. Bản dựng kho mang dòng phí
 * mà có số khác 1.6.3 thì sửa mốc này cho khớp TRƯỚC khi dựng (và test đi kèm).
 */
export const FEE_SPLIT_MIN_RUNTIME = "1.6.3";

/** So "a.b.c" ≥ mốc; thiếu / không đọc được phiên bản → false (về cách hiện cũ). */
export function feeSplitAllowedOnRuntime(
  runtimeVersion: string | null | undefined,
  min: string = FEE_SPLIT_MIN_RUNTIME
): boolean {
  const parse = (v: string) => (/^\d+(\.\d+){0,2}$/.test(v) ? v.split(".").map(Number) : null);
  const a = typeof runtimeVersion === "string" ? parse(runtimeVersion.trim()) : null;
  const b = parse(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}
