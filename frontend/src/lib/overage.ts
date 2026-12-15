// Chữ + mốc dùng chung của PHÍ VƯỢT TRẦN ĐƠN (11/11/2026) — một nguồn cho dải nhắc, popup,
// màn khóa, khối trả tiền ở trang Gói dịch vụ và bảng phiếu ở HQ.
// 29/11/2026 (anh Trung chốt): đếm theo CHU KỲ THÁNG CỦA GÓI tính từ ngày khách mua, không
// còn tháng dương lịch; hạn trả = hết chu kỳ + 1 ngày.

/** Neo tới khối phí vượt ở trang Gói dịch vụ — MỘT chỗ trả tiền cho mọi lời nhắc. */
export const OVERAGE_PAY_HREF = "/settings/plan#phi-vuot";

/** "11/2026" từ "2026-11". */
export function overageMonthLabel(month: string): string {
  const [y, m] = month.split("-");
  return `${m}/${y}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "20/12" — ngày/tháng của một mốc thời gian. */
export function overageDayLabel(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}
const dayMonth = overageDayLabel;

/** "20/11 → 20/12" — hai đầu một chu kỳ tháng của gói. */
export function overageCycleRange(start: string, end: string): string {
  return `${dayMonth(start)} → ${dayMonth(end)}`;
}

/**
 * MỐC của kỳ đang đếm số đơn — mọi câu nhắc số đơn phải nêu mốc này (anh Trung 15/12/2026:
 * "thông báo gây hiểu nhầm vì thiếu mốc thời gian kỳ của gói đang dùng"). App có bản riêng ở
 * hubsell-mobile/src/plan/plan-ui.ts.
 *  - `label`: "chu kỳ 15/11 → 15/12" (khách đã trả tiền) / "tháng này (01/12 → 31/12)";
 *  - `reset`: lúc nào số đơn đếm lại. Chỉ hứa "đếm lại từ 0" khi khách đã có kỳ kế tiếp.
 */
export function quotaPeriodText(
  orders: { cycleStart?: string | null; cycleEnd?: string | null },
  periodEnd: string | null | undefined,
  now: Date = new Date()
): { range: string; label: string; reset: string } {
  if (orders.cycleStart && orders.cycleEnd) {
    const range = overageCycleRange(orders.cycleStart, orders.cycleEnd);
    const hasNext = !!periodEnd && new Date(periodEnd).getTime() > new Date(orders.cycleEnd).getTime();
    const at = overageDueLabel(orders.cycleEnd);
    return {
      range,
      label: `chu kỳ ${range}`,
      reset: hasNext ? `Số đơn đếm lại từ 0 lúc ${at}.` : `Chu kỳ này kết thúc lúc ${at}.`,
    };
  }
  const month = pad(now.getMonth() + 1);
  const lastDay = pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
  const range = `01/${month} → ${lastDay}/${month}`;
  return { range, label: `tháng này (${range})`, reset: "Sang tháng mới, số đơn đếm lại từ 0." };
}

/**
 * Tên kỳ của một phiếu trong câu chữ: "chu kỳ 20/11 → 20/12". Phiếu / backend đời trước
 * (chưa có hai đầu chu kỳ) thì "tháng 11/2026".
 */
export function overagePeriodLabel(c: { month: string; cycleStart?: string | null; cycleEnd?: string | null }): string {
  return c.cycleStart && c.cycleEnd
    ? `chu kỳ ${overageCycleRange(c.cycleStart, c.cycleEnd)}`
    : `tháng ${overageMonthLabel(c.month)}`;
}

/** Như overagePeriodLabel nhưng viết hoa chữ đầu — đứng đầu câu. */
export function overagePeriodTitle(c: { month: string; cycleStart?: string | null; cycleEnd?: string | null }): string {
  const s = overagePeriodLabel(c);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Mốc hạn trả của một phiếu = lúc bắt đầu khóa nếu chưa trả: "10:00 ngày 21/12".
 * `withYear` cho bảng HQ ("10:00 ngày 21/12/2026").
 */
export function overageDueLabel(dueAt: string, withYear = false): string {
  const d = new Date(dueAt);
  return `${pad(d.getHours())}:${pad(d.getMinutes())} ngày ${pad(d.getDate())}/${pad(d.getMonth() + 1)}${withYear ? `/${d.getFullYear()}` : ""}`;
}
