// ============================================================
// MẪU CŨ ↔ MẪU MỚI (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13)
//
// Mẫu cũ (19/11/2026, app 1.5.0 → 1.6.1): mỗi SÀN một mẫu ở User.labelTemplates, chỉ có bảng
// sản phẩm gọn + một dòng nhắn. Mẫu mới: một bộ KHỐI cho mọi sàn (schema.ts).
//
// Ba phép đổi, đều thuần:
//   legacyToPrintTemplate   mẫu cũ → mẫu mới GIỮ ĐÚNG những gì khách đang in (khối mới tắt hết,
//                           không tự bật thêm thứ khách chưa chọn) — TRỪ ghi chú của đơn: bật sẵn
//                           theo công tắc "In ghi chú của đơn" (10/12/2026).
//   printToLegacyTemplate   mẫu mới → khuôn dữ liệu của app cũ (màn cũ đọc được) và của bộ chèn
//                           cũ (sàn chưa có khuôn tem thì vẫn chèn bảng gọn như trước).
//   mergeLegacyIntoPrint    app cũ lưu → cập nhật đúng các ô app cũ biết, giữ nguyên khối mới.
// ============================================================

import { parseLabelTemplate, type LabelTemplate } from "../../label-overlay/template";
import { parsePrintTemplate, type PrintTemplate } from "./schema";

export function legacyToPrintTemplate(old: LabelTemplate): PrintTemplate {
  return parsePrintTemplate({
    enabled: old.enabled,
    pickTable: { on: true, sku: old.showSku, variant: old.showVariant, name: old.showName, location: false },
    itemCount: false,
    express: false,
    reprint: false,
    // Ghi chú của đơn: công tắc riêng, BẬT SẴN cho mọi shop (anh Trung 10/12/2026) — kể cả shop còn dùng mẫu cũ.
    orderNotes: true,
    buyerNote: true,
    sellerNote: true,
    printedAt: false,
    shopMessage: old.note,
  });
}

/**
 * `base` = mẫu cũ đang lưu của sàn đó: hai ô mẫu mới không có (mỗi đơn một tờ, chiều cao vùng
 * chèn tự đặt) lấy từ đây. Mẫu mới tắt bảng nhặt hàng thì bản cũ coi như tắt — bộ chèn cũ chỉ
 * biết vẽ bảng.
 */
export function printToLegacyTemplate(t: PrintTemplate, base?: LabelTemplate): LabelTemplate {
  return parseLabelTemplate({
    enabled: t.enabled && t.pickTable.on,
    showSku: t.pickTable.sku,
    showVariant: t.pickTable.variant,
    showName: t.pickTable.name,
    note: t.shopMessage,
    onePage: base?.onePage,
    manualZoneMm: base?.manualZoneMm ?? null,
  });
}

/**
 * Bộ chèn cũ có ĐẶT ĐƯỢC bảng lên vận đơn của shop này không. Máy chủ không tự dò (production)
 * thì phải có chiều cao vùng chèn shop đã đặt ở màn cũ; shop chưa từng đặt mà bật mẫu mới thì
 * vận đơn vẫn in nguyên phiếu sàn — màn chỉnh phải nói đúng như vậy, không hứa "in được bảng".
 */
export function legacyCanPlace(old: LabelTemplate | undefined, autoDetect: boolean): boolean {
  return autoDetect || (old?.manualZoneMm ?? null) !== null;
}

export function mergeLegacyIntoPrint(current: PrintTemplate, old: LabelTemplate): PrintTemplate {
  return parsePrintTemplate({
    ...current,
    enabled: old.enabled,
    pickTable: {
      ...current.pickTable,
      // App cũ bật mẫu = muốn có bảng; tắt mẫu thì không đụng ô bảng của mẫu mới.
      on: old.enabled ? true : current.pickTable.on,
      sku: old.showSku,
      variant: old.showVariant,
      name: old.showName,
    },
    shopMessage: old.note,
  });
}
