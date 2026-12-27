// ============================================================
// QUYỀN DÙNG SẢN PHẨM (27/12/2026, lát S6 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md mục 5).
//
// Trước lát này "tài khoản Hubsell Packing" = chủ shop có mã gói PACKING, và câu hỏi đó nằm rải ở nhiều chỗ. Cách đó đủ
// cho hai sản phẩm nhưng không trả lời được: tài khoản này đang được dùng NHỮNG sản phẩm nào, sản phẩm nào đã hết hạn.
// Tệp này là MỘT nguồn cho câu hỏi đó. Mọi chỗ cần biết "có được dùng sản phẩm X không" / "có phải tài khoản chỉ dùng
// một sản phẩm con không" hỏi ở đây, không tự so mã gói.
//
// Hôm nay quyền dùng SUY RA từ dữ liệu đang có (trạng thái gói — services/plan-enforcement.ts), không thêm bảng:
//   · gói PACKING                 → Hubsell: không có · Packing: đang dùng
//   · gói Hubsell còn dùng được    → Hubsell: đang dùng · Packing: đang dùng (quay video là một phần của Hubsell)
//     (dùng thử, đang ân hạn, tài khoản cũ chưa có thuê bao đều tính là còn)
//   · gói Hubsell hết hạn quá ân hạn → Hubsell: hết hạn · Packing: tùy luật bên dưới
// Thêm bảng `account_products` khi có sản phẩm thứ ba, hoặc một tài khoản cần hai sản phẩm với hai cách tính tiền mà
// gói không diễn đạt được. Khi đó chỉ đổi nguồn đọc trong tệp này; chữ ký các hàm giữ nguyên.
//
// LUẬT "HẾT HẠN HUBSELL THÌ CÒN PACKING" — CHƯA BẬT, chờ anh Trung chốt (mục 15 điều 5 của bản thiết kế):
//   công tắc HUBSELL_EXPIRED_KEEPS_PACKING=1 (đổi được lúc đang chạy) → tài khoản Hubsell hết hạn trở thành tài khoản
//   chỉ dùng Packing: video và giờ quay đã mua vẫn dùng được, giao diện gọn như tài khoản Packing.
//   Không bật (mặc định) → giữ đúng như trước lát này: gói hết hạn quá ân hạn thì quay video cũng khóa.
//   Sản phẩm này hết hạn không được khóa sản phẩm kia là luật 6 của bản thiết kế; nhưng bật nó là đổi điều khách Hubsell
//   đang gặp, nên không tự bật.
//
// Tệp này thuộc LÕI: không nhập gì của một sản phẩm cụ thể ngoài hằng mã gói.
// ============================================================

import { isPackingPlanCode } from "../config/packing";
import type { ProductKey } from "../config/products";
import { readSwitch } from "../lib/runtime-switches";
import { getOwnerPlanState, type OwnerPlanState } from "./plan-enforcement";

/** active = đang dùng được · expired = từng có, nay hết hạn · none = tài khoản không có sản phẩm này. */
export type ProductState = "active" | "expired" | "none";

export interface Entitlements {
  products: Record<ProductKey, ProductState>;
  /** Tài khoản chỉ dùng được Hubsell Packing: web / app vẽ giao diện gọn, không màn nối gian. */
  packingOnly: boolean;
}

export function expiredKeepsPacking(env: NodeJS.ProcessEnv = process.env): boolean {
  return readSwitch("HUBSELL_EXPIRED_KEEPS_PACKING", env).trim() === "1";
}

/** Quyền dùng suy từ trạng thái gói. Thuần, để test. */
export function entitlementsFromPlan(
  plan: Pick<OwnerPlanState, "plan" | "expiry">,
  opts: { expiredKeepsPacking?: boolean } = {}
): Entitlements {
  if (isPackingPlanCode(plan.plan?.code)) {
    return { products: { hubsell: "none", packing: "active" }, packingOnly: true };
  }
  if (!plan.expiry.locked) {
    return { products: { hubsell: "active", packing: "active" }, packingOnly: false };
  }
  const keep = opts.expiredKeepsPacking ?? expiredKeepsPacking();
  return { products: { hubsell: "expired", packing: keep ? "active" : "expired" }, packingOnly: keep };
}

/** Quyền dùng của một chủ shop. Một lượt đọc trạng thái gói (đệm 60 giây trong tiến trình). */
export async function productsOf(ownerId: string): Promise<Entitlements> {
  return entitlementsFromPlan(await getOwnerPlanState(ownerId));
}

/** true = chủ shop này đang dùng được sản phẩm `product`. */
export async function canUseProduct(ownerId: string, product: ProductKey): Promise<boolean> {
  return (await productsOf(ownerId)).products[product] === "active";
}
