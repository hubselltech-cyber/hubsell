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
// LUẬT "HẾT HẠN HUBSELL THÌ VẪN QUAY VIDEO" — BẬT MẶC ĐỊNH từ lát 2 (anh Trung chốt 27/12/2026):
//   gói Hubsell hết hạn quá ân hạn thì phần quay video VẪN dùng được bằng số giờ còn lại (products.packing = "active").
//   GIAO DIỆN KHÔNG ĐỔI: tài khoản vẫn là tài khoản Hubsell, đủ menu, các tính năng nâng cao bị khóa và hiện hộp nâng gói
//   như từ trước tới nay (packingOnly = false). Anh Trung 27/12/2026: "Với tính năng quay video thì để họ dùng, còn các
//   tính năng khác thì làm mờ và hiện popup, chúng ta vẫn làm thế mà" — bản đầu của lát 2 đưa tài khoản hết hạn về giao
//   diện gọn là SAI ý và đã gỡ. Giao diện gọn CHỈ dành cho tài khoản ở gói PACKING.
//   ĐƯỜNG LUI: công tắc HUBSELL_EXPIRED_KEEPS_PACKING = 0 (đổi được lúc đang chạy, HQ › Sức khỏe) → về luật cũ: gói hết
//   hạn quá ân hạn thì quay video cũng khóa.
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
  /** Tài khoản ở gói PACKING (chỉ quay video): web / app vẽ giao diện gọn, không màn nối gian. Hết hạn Hubsell KHÔNG tính. */
  packingOnly: boolean;
}

export function expiredKeepsPacking(env: NodeJS.ProcessEnv = process.env): boolean {
  // Chỉ đúng chữ "0" mới tắt: giá trị lạ / để trống đều là mặc định (bật).
  return readSwitch("HUBSELL_EXPIRED_KEEPS_PACKING", env).trim() !== "0";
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
  // Hết hạn KHÔNG làm tài khoản thành "chỉ Packing": giao diện Hubsell và màn khóa sẵn có giữ nguyên, chỉ quay video là còn.
  return { products: { hubsell: "expired", packing: keep ? "active" : "expired" }, packingOnly: false };
}

/**
 * Quyền dùng của một chủ shop. Một lượt đọc trạng thái gói (đệm 60 giây trong tiến trình).
 * `allowStale` (28/12/2026): chỉ cho nơi HIỂN THỊ (cờ tính năng trong /api/auth/me) — trả số vừa hết hạn và tính lại ở
 * nền, xem STALE_OK_MS ở services/plan-enforcement.ts. Chốt chặn thật (`canUseProduct`, `gateForUser`) KHÔNG bật.
 */
export async function productsOf(ownerId: string, opts: { allowStale?: boolean } = {}): Promise<Entitlements> {
  return entitlementsFromPlan(await getOwnerPlanState(ownerId, opts));
}

/** true = chủ shop này đang dùng được sản phẩm `product`. */
export async function canUseProduct(ownerId: string, product: ProductKey): Promise<boolean> {
  return (await productsOf(ownerId)).products[product] === "active";
}
