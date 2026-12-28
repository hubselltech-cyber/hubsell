// ============================================================
// MÃ SẢN PHẨM APP STORE ↔ GÓI HUBSELL (10/10/2026)
//
// Mỗi (gói, kỳ) là MỘT Non-Renewing Subscription trên App Store Connect, mã
// cố định theo khuôn `vn.hubsell.app.<code gói viết thường>.<kỳ>`:
//   vn.hubsell.app.starter.monthly · vn.hubsell.app.pro.yearly ...
// Mã là BẤT BIẾN sau khi tạo trên ASC nên không lưu DB — hàm thuần suy ra từ
// ServicePlan.code + BillingCycle, và giải ngược khi Apple trả giao dịch về.
// Gói Enterprise (bán bằng tư vấn) và kỳ có giá 0 KHÔNG có sản phẩm.
// ============================================================

import { BillingCycle } from "@prisma/client";

export const APPLE_PRODUCT_PREFIX = "vn.hubsell.app.";

const CYCLE_SUFFIX: Record<BillingCycle, string> = {
  MONTHLY: "monthly",
  QUARTERLY: "quarterly",
  SEMIANNUAL: "semiannual",
  YEARLY: "yearly",
};

const SUFFIX_CYCLE: Record<string, BillingCycle> = Object.fromEntries(
  (Object.keys(CYCLE_SUFFIX) as BillingCycle[]).map((c) => [CYCLE_SUFFIX[c], c])
) as Record<string, BillingCycle>;

/** Mã gói được phép đặt tên sản phẩm: chữ/số, không dấu, không khoảng trắng. */
export function isAppleSellablePlanCode(code: string): boolean {
  return /^[A-Za-z0-9]+$/.test(code) && code.toUpperCase() !== "ENTERPRISE";
}

export function appleProductId(planCode: string, cycle: BillingCycle): string | null {
  if (!isAppleSellablePlanCode(planCode)) return null;
  return `${APPLE_PRODUCT_PREFIX}${planCode.toLowerCase()}.${CYCLE_SUFFIX[cycle]}`;
}

export const APPLE_CYCLES = ["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"] as const;

export interface AppleCatalogEntry<P> {
  plan: P;
  cycle: BillingCycle;
  productId: string;
  /** Giá web (VND) của đúng (gói, kỳ) — cùng nguồn với bảng giá web (ServicePlan.price*). */
  webPrice: number;
}

/**
 * Danh mục (gói, kỳ) bán được trên App Store kèm GIÁ WEB từng kỳ. Hàm thuần để
 * test: kỳ giá 0 / không phải số và gói không có mã sản phẩm thì bỏ.
 *
 * Giá web là một phần HỢP ĐỒNG với app iOS (02/12/2026, docs APPLE-IAP mục 7):
 * app tách tổng StoreKit thành "giá gói" (= webPrice) + "Phí dịch vụ App Store"
 * (= giá StoreKit − webPrice). Thiếu / sai webPrice thì app tự về cách hiện cũ.
 */
export function buildAppleCatalog<P extends { code: string }>(
  plans: P[],
  priceFor: (plan: P, cycle: BillingCycle) => number
): AppleCatalogEntry<P>[] {
  const out: AppleCatalogEntry<P>[] = [];
  for (const plan of plans) {
    for (const cycle of APPLE_CYCLES) {
      const webPrice = priceFor(plan, cycle);
      if (!Number.isFinite(webPrice) || !(webPrice > 0)) continue;
      const productId = appleProductId(plan.code, cycle);
      if (!productId) continue;
      out.push({ plan, cycle, productId, webPrice });
    }
  }
  return out;
}

export interface ParsedAppleProduct {
  /** Mã gói viết THƯỜNG (so với ServicePlan.code bằng mode insensitive). */
  planCodeLower: string;
  cycle: BillingCycle;
}

/** Giải mã sản phẩm Apple → (gói, kỳ); null khi không đúng khuôn Hubsell. */
export function parseAppleProductId(productId: string | null | undefined): ParsedAppleProduct | null {
  if (!productId || !productId.startsWith(APPLE_PRODUCT_PREFIX)) return null;
  const rest = productId.slice(APPLE_PRODUCT_PREFIX.length);
  const m = /^([a-z0-9]+)\.([a-z]+)$/.exec(rest);
  if (!m) return null;
  const cycle = SUFFIX_CYCLE[m[2]];
  if (!cycle) return null;
  return { planCodeLower: m[1], cycle };
}
