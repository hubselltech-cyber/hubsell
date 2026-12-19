import type { Carrier } from "@/lib/api";
import { formatNumber } from "@/lib/format";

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
  KHAC: { label: "Hãng khác / shop tự giao", short: "Khác" },
};

/** Giá trị đặc biệt của bộ lọc: nhóm HỎA TỐC mọi sàn (backend lọc theo tên hãng nguyên văn). */
const EXPRESS_FILTER_VALUE = "EXPRESS";

export const CARRIER_OPTIONS: { value: Carrier | typeof EXPRESS_FILTER_VALUE; label: string }[] = [
  // Đứng đầu vì là nhóm kho cần soi trước nhất (anh Trung 08/09): gom SPX
  // Instant, Grab, Ahamove, be… của mọi sàn, không phải chọn từng hãng.
  { value: EXPRESS_FILTER_VALUE, label: "⚡ Hỏa tốc" },
  ...(Object.keys(CARRIER_META) as Carrier[]).map((value) => ({
    value,
    label: CARRIER_META[value].label,
  })),
];

/**
 * Chữ của một dòng trong ô lọc hãng: tên hãng kèm số đơn, vd "SPX Express (100)". Chưa có số (đang tải lần
 * đầu, máy chủ cũ) thì chỉ hiện tên — không hiện "(0)" khi chưa biết.
 */
export function carrierOptionLabel(label: string, count: number | undefined): string {
  return count == null ? label : `${label} (${formatNumber(count)})`;
}

/** Nhãn an toàn cho đơn chưa được gán hãng vận chuyển. */
export function carrierLabel(carrier: Carrier | null): string {
  return carrier ? CARRIER_META[carrier].label : "Chưa gán";
}

export function carrierShort(carrier: Carrier | null): string {
  return carrier ? CARRIER_META[carrier].short : "—";
}
