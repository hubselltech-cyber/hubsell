import type { Carrier } from "@/lib/api";

/**
 * Nhãn hiển thị của các đơn vị vận chuyển.
 * Giữ đúng thứ tự này trong dropdown lọc: các hãng shop hay dùng nhất lên
 * trước, "Hãng khác" luôn nằm cuối.
 */
export const CARRIER_META: Record<Carrier, { label: string; short: string }> = {
  SPX: { label: "SPX Express", short: "SPX" },
  GHTK: { label: "Giao Hàng Tiết Kiệm", short: "GHTK" },
  GHN: { label: "Giao Hàng Nhanh", short: "GHN" },
  JT: { label: "J&T Express", short: "J&T" },
  VIETTEL_POST: { label: "Viettel Post", short: "VTPost" },
  NINJA_VAN: { label: "Ninja Van", short: "Ninja" },
  BEST: { label: "BEST Express", short: "BEST" },
  // 24/12/2026 — bốn hãng tách khỏi "Hãng khác" (docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 23).
  VNPOST: { label: "VNPost (Bưu điện Việt Nam)", short: "VNPost" },
  AHAMOVE: { label: "Ahamove", short: "Ahamove" },
  BE: { label: "beDelivery", short: "be" },
  XANH_SM: { label: "Xanh SM", short: "Xanh SM" },
  KHAC: { label: "Hãng khác / shop tự giao", short: "Khác" },
};

/** Giá trị đặc biệt của bộ lọc: nhóm HỎA TỐC mọi sàn (backend lọc theo tên hãng nguyên văn). */
const EXPRESS_FILTER_VALUE = "EXPRESS";

/** Từng hãng một, theo thứ tự của CARRIER_META — không kèm nhóm Hỏa tốc. */
export const CARRIER_ONLY_OPTIONS: { value: Carrier; label: string }[] = (
  Object.keys(CARRIER_META) as Carrier[]
).map((value) => ({ value, label: CARRIER_META[value].label }));

export const CARRIER_OPTIONS: { value: Carrier | typeof EXPRESS_FILTER_VALUE; label: string }[] = [
  // Đứng đầu vì là nhóm kho cần soi trước nhất (anh Trung 08/09): gom SPX
  // Instant, Grab, Ahamove, be… của mọi sàn, không phải chọn từng hãng.
  { value: EXPRESS_FILTER_VALUE, label: "⚡ Hỏa tốc" },
  ...CARRIER_ONLY_OPTIONS,
];

/**
 * Dòng "Chưa rõ hãng" của ô lọc ở Đối soát đơn hoàn — đơn sàn chưa gán hãng (cột Vận chuyển hiện "—").
 * Giá trị khớp RETURN_CARRIER_NONE ở backend (lib/return-carrier.ts).
 */
export const CARRIER_NONE_OPTION = { value: "NONE", label: "Chưa rõ hãng" } as const;

/**
 * Nhãn an toàn cho đơn chưa được gán hãng vận chuyển. Mã hãng trang này chưa biết (máy chủ thêm hãng trong lúc
 * tab còn mở bản cũ) thì hiện nguyên mã — không được làm sập cả bảng.
 */
export function carrierLabel(carrier: Carrier | null): string {
  return carrier ? (CARRIER_META[carrier]?.label ?? carrier) : "Chưa gán";
}

export function carrierShort(carrier: Carrier | null): string {
  return carrier ? (CARRIER_META[carrier]?.short ?? carrier) : "—";
}
