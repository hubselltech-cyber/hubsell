"use client";

import { useState } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * ĐẶT GIỜ CHẠY — cho sàn để shop tự đặt giờ Flash Sale (TikTok). Sàn tự định khung (Shopee) thì dùng
 * slot-picker.tsx. Giờ tính theo giờ Việt Nam, trong MỘT ngày: bắt đầu 00:00–23:55, kết thúc tới 24:00.
 *
 * Bốn ô chọn (giờ, phút) thay cho ô nhập giờ của trình duyệt: ô của trình duyệt hiện 12 giờ sáng / chiều
 * trên máy cài tiếng Anh và không nhập được 24:00.
 */

export interface TimeRange {
  startMin: number;
  endMin: number;
}

/** Bước phút của ô chọn. SỐ TỰ CHỌN: đủ mịn cho Flash Sale, danh sách chỉ 12 mục. */
const MINUTE_STEP = 5;
/** Sàn nhận đợt dài ít nhất 10 phút (tài liệu Create Promotion Activity của TikTok). */
export const MIN_RANGE_MINUTES = 10;
/** Giờ điền sẵn khi mở form mới (số tự chọn, khách đổi được ngay). */
export const DEFAULT_TIME_RANGE: TimeRange = { startMin: 9 * 60, endMin: 11 * 60 };
const DEFAULT_CANDIDATES: TimeRange[] = [DEFAULT_TIME_RANGE, { startMin: 12 * 60, endMin: 14 * 60 }, { startMin: 20 * 60, endMin: 22 * 60 }, { startMin: 15 * 60, endMin: 17 * 60 }];

/** Giờ điền sẵn cho form mới: khoảng đầu tiên chưa có chiến dịch nào đúng giờ đó — để form vừa mở không hiện ngay lỗi "trùng giờ". */
export function defaultTimeRange(isTaken: (r: TimeRange) => boolean): TimeRange {
  return DEFAULT_CANDIDATES.find((r) => !isTaken(r)) ?? DEFAULT_TIME_RANGE;
}

const two = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);

/** Khoảng giờ hợp lệ: trọn trong một ngày, dài ít nhất 10 phút. */
export function validTimeRange(r: TimeRange): boolean {
  return r.startMin >= 0 && r.endMin <= 1440 && r.endMin - r.startMin >= MIN_RANGE_MINUTES;
}

function TimeSelect({ label, value, onChange, allow24 }: { label: string; value: number; onChange: (min: number) => void; allow24?: boolean }) {
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  // Phút lẻ ngoài bước 5 (chiến dịch tạo từ nơi khác) vẫn hiện đúng, không bị làm tròn ngầm.
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);
  return (
    <span className="inline-flex items-center gap-1">
      <NativeSelect className="w-[4.5rem]" value={String(hour)} onChange={(e) => onChange(Number(e.target.value) === 24 ? 1440 : Number(e.target.value) * 60 + minute)} aria-label={`${label}, giờ`}>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {two(h)}
          </option>
        ))}
        {allow24 && <option value={24}>24</option>}
      </NativeSelect>
      <span aria-hidden>:</span>
      <NativeSelect className="w-[4.5rem]" value={String(minute)} disabled={hour === 24} onChange={(e) => onChange(hour * 60 + Number(e.target.value))} aria-label={`${label}, phút`}>
        {minutes.map((m) => (
          <option key={m} value={m}>
            {two(m)}
          </option>
        ))}
      </NativeSelect>
    </span>
  );
}

export function TimeRangePicker({
  value,
  onChange,
}: {
  /** null = chưa đặt giờ nào hợp lệ. */
  value: TimeRange | null;
  /** Gọi mỗi lần đổi: khoảng giờ hợp lệ, hoặc null khi đang đặt dở chưa hợp lệ. */
  onChange: (range: TimeRange | null) => void;
}) {
  // Giữ riêng hai đầu mút đang chọn để lúc khoảng giờ chưa hợp lệ ô chọn không nhảy về số cũ.
  const [range, setRange] = useState<TimeRange>(value ?? DEFAULT_TIME_RANGE);
  const ok = validTimeRange(range);
  const update = (next: TimeRange) => {
    setRange(next);
    onChange(validTimeRange(next) ? next : null);
  };
  const allDay = range.startMin === 0 && range.endMin === 1440;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-900">
        <span className="font-medium">Chạy từ</span>
        <TimeSelect label="Giờ bắt đầu" value={range.startMin} onChange={(m) => update({ ...range, startMin: m })} />
        <span className="font-medium">đến</span>
        <TimeSelect label="Giờ kết thúc" value={range.endMin} onChange={(m) => update({ ...range, endMin: m })} allow24 />
        <button
          type="button"
          aria-pressed={allDay}
          onClick={() => update({ startMin: 0, endMin: 1440 })}
          className={cn(
            "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
            allDay ? "border-primary bg-primary text-primary-foreground" : "border-slate-200 bg-card text-slate-900 hover:bg-slate-50"
          )}
        >
          Cả ngày
        </button>
      </div>
      {ok ? (
        <p className={cn(TEXT_SUB, "mt-1.5")}>Giờ Việt Nam. Bạn tự đặt giờ, sàn không quy định khung.</p>
      ) : (
        <p className="mt-1.5 text-xs text-red-600">Giờ kết thúc phải sau giờ bắt đầu ít nhất {MIN_RANGE_MINUTES} phút, trong cùng một ngày.</p>
      )}
    </div>
  );
}
