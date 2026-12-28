import { api } from "./client";

/**
 * MUA GÓI TRONG APP iOS (10/10/2026) — backend phát danh mục mã sản phẩm App
 * Store + appAccountToken của chủ shop; số tiền khách bị trừ (Tổng thanh toán)
 * luôn lấy từ StoreKit, KHÔNG từ backend. Backend chỉ cho biết giá gói để tách
 * dòng phí dịch vụ App Store (docs APPLE-IAP mục 7).
 */
export type AppleCycle = "MONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "YEARLY";

export interface AppleCatalogItem {
  productId: string;
  planId: string;
  planCode: string;
  planName: string;
  tier: number;
  cycle: AppleCycle;
  /**
   * Giá gói (VND) của kỳ này — app hiện làm "giá gói" và lấy giá StoreKit trừ
   * đi để ra dòng "Phí dịch vụ App Store" (02/12/2026). Có thể thiếu / sai kiểu
   * nếu backend khác bản → lib/app-store-fee.ts tự rào, màn về cách hiện cũ.
   */
  webPrice?: number | null;
  maxOrdersPerMonth: number | null;
  maxChannels: number | null;
  maxStaff: number | null;
}

export interface AppleCatalogResponse {
  appAccountToken: string;
  items: AppleCatalogItem[];
}

export function fetchAppleCatalog() {
  return api<AppleCatalogResponse>("/api/subscription/apple-iap/catalog");
}

export interface AppleRedeemResponse {
  ok: true;
  outcome: "recorded" | "duplicate";
  planName: string;
  cycle: AppleCycle;
  periodEnd: string | null;
  sandbox: boolean;
}

/** Gửi JWS giao dịch StoreKit lên backend ghi nhận — idempotent, gửi lại an toàn. */
export function redeemApplePurchase(jws: string) {
  return api<AppleRedeemResponse>("/api/subscription/apple-iap/redeem", {
    method: "POST",
    body: { jws },
  });
}
