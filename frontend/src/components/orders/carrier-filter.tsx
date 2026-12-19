import { NativeSelect } from "@/components/ui/native-select";
import { CARRIER_OPTIONS, carrierOptionLabel } from "@/lib/carrier-meta";

/** Dòng "không lọc" — cũng là chữ định bề rộng ô khi chưa chọn hãng nào. */
const ALL_CARRIERS_LABEL = "Tất cả đơn vị vận chuyển";

/**
 * Ô lọc hãng vận chuyển của màn Đơn hàng (19/12/2026). Mỗi hãng kèm số đơn bảng sẽ hiện khi chọn hãng đó —
 * máy chủ đếm trong tab + các bộ lọc đang bật, không theo chính lọc hãng (OrderListResponse.carrierCounts).
 *
 * Bề rộng do trình duyệt tự đo, hết đoán theo font (w-52 rồi w-56 vẫn cắt "Tất cả đơn vị vận chuyển" trên
 * máy anh Trung 08/09 vì font thật rộng hơn font headless em đo) — và đo theo lựa chọn ĐANG CHỌN
 * (sizeToText): option nay kèm số đơn, đo theo option dài nhất thì ô nở thêm ~36 px, đẩy cụm Sắp xếp xuống
 * dòng ở màn 1440.
 */
export function CarrierFilter({
  value,
  counts,
  onChange,
}: {
  /** "" = mọi hãng; "EXPRESS" = nhóm hỏa tốc; còn lại là mã Carrier. */
  value: string;
  /** Chưa có (đang tải lần đầu, máy chủ cũ) thì ô chỉ hiện tên hãng. */
  counts?: Record<string, number>;
  onChange: (value: string) => void;
}) {
  const options = CARRIER_OPTIONS.map((o) => ({
    value: o.value as string,
    label: carrierOptionLabel(o.label, counts?.[o.value]),
  }));
  return (
    <NativeSelect
      className="w-auto shrink-0"
      sizeToText={options.find((o) => o.value === value)?.label ?? ALL_CARRIERS_LABEL}
      aria-label="Lọc theo đơn vị vận chuyển"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{ALL_CARRIERS_LABEL}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}
