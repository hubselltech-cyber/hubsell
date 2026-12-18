// ============================================================
// MẪU CHÚ THÍCH TRÊN VẬN ĐƠN — "in những gì" (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10).
// MỘT bộ cho mọi sàn; chỗ in do sổ khuôn tem quyết (config/label-molds.ts), khách không chọn.
// Thuần hàm: kiểu + mặc định + làm sạch dữ liệu lạ.
// ============================================================

import { cleanShopMessage } from "./content-rules";

export interface PickTableOptions {
  on: boolean;
  /** SKU của PHÂN LOẠI (Shopee model_sku, TikTok / Lazada seller sku) — ô "SKU phân loại". */
  sku: boolean;
  /**
   * SKU cấp SẢN PHẨM, nguyên như sàn trả (Shopee item_sku, ô "SKU sản phẩm" trên Seller Center) — thêm 18/12/2026.
   * Sàn không có mã cấp này (TikTok, Lazada) hoặc shop chưa điền thì dòng đó không có gì để in.
   */
  itemSku: boolean;
  variant: boolean;
  name: boolean;
  /** Cột vị trí kệ — chỉ có chữ khi shop dùng Vị trí chứa hàng. */
  location: boolean;
}

/**
 * KIỂU MẪU — chú thích nằm ở đâu trên tờ vận đơn (anh Trung 10/12/2026):
 *   "inside"  Chuẩn: viết vào ô hàng hóa của sàn, phần còn lại của tem giữ nguyên;
 *   "tail"    Chèn đuôi phiếu: cắt hẳn phần đuôi tờ vận đơn (ô chữ ký…) để in chú thích;
 *   "compact" Rút gọn: chỉ giữ mã vạch, mã phân tuyến, mã QR của sàn — phần còn lại dành cho hàng.
 *   "trim1" / "trim2" MẪU KHUYẾT (anh Trung 10/12/2026: "vài mẫu khuyết thiếu kèm khoảng không gian
 *             ghi chú rộng hơn"): bỏ bớt một phần tem của sàn để có KHUNG GHI CHÚ riêng (lời nhắn
 *             người mua, ghi chú shop, dòng nhắn); bảng sản phẩm vẫn ở ô hàng hóa. trim2 bỏ nhiều
 *             hơn trim1. Đơn không có ghi chú nào thì phần tem đó giữ nguyên.
 * Tem nào chưa đo được chỗ cho kiểu đã chọn thì in theo "inside".
 */
export const PRINT_LAYOUTS = ["inside", "tail", "compact", "trim1", "trim2"] as const;
export type PrintLayout = (typeof PRINT_LAYOUTS)[number];

export interface PrintTemplate {
  /** Công tắc tổng. Tắt = in nguyên phiếu sàn. */
  enabled: boolean;
  layout: PrintLayout;
  pickTable: PickTableOptions;
  /** Dấu "N MÓN" — chỉ in khi đơn từ 2 món. */
  itemCount: boolean;
  /** Dấu "HỎA TỐC" — chỉ in khi đơn hỏa tốc. */
  express: boolean;
  /**
   * CÔNG TẮC "In ghi chú của đơn" (10/12/2026) — độc lập với `enabled`. Bật: lời nhắn người mua + ghi chú của shop
   * được in (chỉ khi đơn có). Shop không bật `enabled` thì đây là MẪU CỐ ĐỊNH: chỉ ghi chú, ở chân tem, tem của sàn
   * giữ nguyên (sàn ở NOTES_ONLY_PLATFORMS, khuôn có chân tem). Bật `enabled` thì ghi chú in cùng các khối khác.
   * Mặc định BẬT cho mọi shop (anh Trung chốt 10/12).
   */
  orderNotes: boolean;
  /** Ghi chú của người mua — chỉ in khi đơn có VÀ `orderNotes` bật. Web không còn ô riêng (luôn gửi true); app bản cũ còn. */
  buyerNote: boolean;
  /** Ghi chú của shop — chỉ in khi đơn có VÀ `orderNotes` bật. */
  sellerNote: boolean;
  /** Giờ in, chữ nhỏ canh phải. */
  printedAt: boolean;
  /** Dòng nhắn in trên mọi đơn; rỗng = không in. */
  shopMessage: string;
}

/**
 * Mặc định khi khách bật công tắc tổng (em tự chọn, anh chưa nhận xét): những thứ CHỈ hiện
 * khi có chuyện (N MÓN, hỏa tốc, ghi chú) bật sẵn; thứ luôn chiếm chỗ (tên dài, giờ
 * in, dòng nhắn) tắt sẵn.
 */
export const DEFAULT_PRINT_TEMPLATE: PrintTemplate = {
  enabled: false,
  layout: "inside",
  pickTable: { on: true, sku: true, itemSku: false, variant: true, name: false, location: false },
  itemCount: true,
  express: true,
  orderNotes: true,
  buyerNote: true,
  sellerNote: true,
  printedAt: false,
  shopMessage: "",
};

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

/** Đọc mẫu từ dữ liệu lạ (database, body request) — thiếu / sai kiểu thì lấy mặc định. */
export function parsePrintTemplate(raw: unknown): PrintTemplate {
  const d = DEFAULT_PRINT_TEMPLATE;
  if (!raw || typeof raw !== "object") return { ...d, pickTable: { ...d.pickTable } };
  const r = raw as Record<string, unknown>;
  const t = (r.pickTable && typeof r.pickTable === "object" ? r.pickTable : {}) as Record<string, unknown>;
  return {
    enabled: bool(r.enabled, d.enabled),
    layout: PRINT_LAYOUTS.includes(r.layout as PrintLayout) ? (r.layout as PrintLayout) : d.layout,
    pickTable: {
      on: bool(t.on, d.pickTable.on),
      sku: bool(t.sku, d.pickTable.sku),
      itemSku: bool(t.itemSku, d.pickTable.itemSku),
      variant: bool(t.variant, d.pickTable.variant),
      name: bool(t.name, d.pickTable.name),
      location: bool(t.location, d.pickTable.location),
    },
    itemCount: bool(r.itemCount, d.itemCount),
    express: bool(r.express, d.express),
    orderNotes: bool(r.orderNotes, d.orderNotes),
    buyerNote: bool(r.buyerNote, d.buyerNote),
    sellerNote: bool(r.sellerNote, d.sellerNote),
    printedAt: bool(r.printedAt, d.printedAt),
    shopMessage: typeof r.shopMessage === "string" ? cleanShopMessage(r.shopMessage) : d.shopMessage,
  };
}

/**
 * Đọc mẫu khách vừa gửi lên để LƯU. App điện thoại bản chưa biết `layout` / `orderNotes` / `pickTable.itemSku` không
 * gửi các trường này — khi đó giữ giá trị đang lưu (`previous`), không lặng lẽ trả về mặc định (vd shop đã tắt in ghi
 * chú trên web rồi lưu mẫu từ app thì công tắc vẫn tắt).
 */
export function parsePrintTemplateForSave(raw: unknown, previous: unknown): PrintTemplate {
  const next = parsePrintTemplate(raw);
  const sent = (key: string) => Boolean(raw && typeof raw === "object" && key in (raw as Record<string, unknown>));
  const old = parsePrintTemplate(previous);
  const table = raw && typeof raw === "object" ? (raw as Record<string, unknown>).pickTable : null;
  const sentItemSku = Boolean(table && typeof table === "object" && "itemSku" in (table as Record<string, unknown>));
  return {
    ...next,
    layout: sent("layout") ? next.layout : old.layout,
    orderNotes: sent("orderNotes") ? next.orderNotes : old.orderNotes,
    pickTable: { ...next.pickTable, itemSku: sentItemSku ? next.pickTable.itemSku : old.pickTable.itemSku },
  };
}

/** Mẫu này có in ghi chú của đơn không (công tắc bật và còn ít nhất một loại ghi chú). */
export function notesOn(t: PrintTemplate): boolean {
  return t.orderNotes && (t.buyerNote || t.sellerNote);
}

/**
 * MẪU "CHỈ IN GHI CHÚ" suy từ mẫu của shop: mọi khối khác tắt, không dòng nhắn, kiểu Chuẩn — chỉ còn lời nhắn
 * người mua / ghi chú của shop. Cố định, khách không chỉnh được.
 */
export function notesOnlyTemplate(t: PrintTemplate): PrintTemplate {
  return {
    enabled: true,
    layout: "inside",
    pickTable: { on: false, sku: false, itemSku: false, variant: false, name: false, location: false },
    itemCount: false,
    express: false,
    orderNotes: true,
    buyerNote: t.buyerNote,
    sellerNote: t.sellerNote,
    printedAt: false,
    shopMessage: "",
  };
}
