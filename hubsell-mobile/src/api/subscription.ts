import { api } from "./client";
import type { MyPlanResponse } from "../types/api";

/** Gói + kỳ hạn của CHỦ SHOP (nhân viên gọi cũng nhận trạng thái của chủ). */
export function fetchMyPlan() {
  return api<MyPlanResponse>("/api/subscription/me");
}

// ---------- Đổi sản phẩm của tài khoản — Hubsell Packing lát 2 (máy chủ: services/packing/convert.ts) ----------

export interface ConversionState {
  account: "packing" | "hubsell" | "hubsell-expired";
  canOpenHubsell: boolean;
  openMode: "trial" | "restore" | null;
  trialDays: number | null;
  canSwitchToPacking: boolean;
  switchBlockedBy: "not-hubsell" | "channels" | "paid" | "staff" | "admin" | null;
  rematch: { matched: number; left: number | null; lastRunAt: string | null; until: string } | null;
}

export function fetchConversion() {
  return api<ConversionState>("/api/subscription/conversion");
}

/** Tài khoản chỉ quay video mở thêm Hubsell (chỉ chủ shop). Gọi lại khi đã mở: `changed: false`. */
export function openHubsell() {
  return api<{ ok: true; changed: boolean; state: ConversionState }>("/api/subscription/open-hubsell", { method: "POST", body: {} });
}

/** Tài khoản Hubsell chưa nối gian chuyển sang chỉ quay video. Khách đã tick câu đồng ý về video → máy chủ ghi đồng ý. */
export function switchToPackingOnly() {
  return api<{ ok: true; changed: boolean; state: ConversionState }>("/api/subscription/to-packing", {
    method: "POST",
    body: { acceptVideoTerms: true },
  });
}

