"use client";

import { Select } from "@base-ui/react/select";
import { ChevronDownIcon } from "lucide-react";

import { CARRIER_OPTIONS } from "@/lib/carrier-meta";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Dòng "không lọc" — cùng chữ với khóa ALL máy chủ trả trong carrierCounts. */
const ALL = "ALL";
const ALL_LABEL = "Tất cả đơn vị vận chuyển";

/** Viên số — cùng khuôn với viên đếm trên tab (components/ui/page-tabs.tsx). */
const PILL = "rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums";

/**
 * Ô lọc hãng vận chuyển — màn Đơn hàng (19/12/2026, docs/DON-HANG-SO-DEM-THEO-HANG.md) và Đối soát đơn hoàn
 * (23/12/2026, components/warehouse/returns-filters.tsx; màn này truyền `options` riêng, không có nhóm Hỏa tốc).
 *
 * Mỗi dòng kèm số đơn bảng sẽ hiện khi chọn dòng đó — máy chủ đếm trong tab + các bộ lọc đang bật, không theo
 * chính lọc hãng (`carrierCounts` của lời trả về). Số là một viên riêng ở mép phải, cùng kiểu với viên đếm trên
 * tab: dòng đang chọn viên màu chính, hãng có đơn viên xám, hãng 0 đơn mờ cả dòng.
 *
 * Dựng trên Select của Base UI chứ không dùng thẻ <select> gốc: thẻ gốc chỉ cho một màu cho cả dòng nên không
 * tách được con số. Base UI lo bàn phím (↑ ↓ Home End Enter Esc, gõ chữ để nhảy tới hãng) và tự lật / thu
 * danh sách khi sát mép màn; danh sách cao quá chỗ trống thì cuộn bên trong, không tràn khỏi màn.
 *
 * Ô đóng chưa chọn hãng chỉ hiện chữ, không kèm viên — rộng đúng bằng ô <select> cũ nên hàng bộ lọc không
 * xuống dòng sớm hơn ở màn 1440.
 *
 * Con số không bao giờ được khuất (đo 19/12/2026 từ 320 tới 1920 px, số tới 7 chữ số): ô đóng và danh sách
 * không rộng quá chỗ chứa nó; thiếu chỗ thì TÊN HÃNG co lại bằng dấu "…", viên số và mũi tên giữ nguyên.
 * modal={false}: bản khóa cuộn trang của Base UI làm trang giật ngang 8–12 px trên màn điện thoại lúc mở.
 *
 * `prefix` (24/12/2026): Đối soát đơn hoàn có HAI ô lọc hãng đứng cạnh nhau (chiều đi / chiều hoàn) — chữ mờ
 * đầu ô nói ô này lọc chiều nào, kể cả khi đã chọn một hãng. Ô hẹp thì chữ này giữ nguyên, tên hãng co.
 */
export function CarrierFilter({
  value,
  counts,
  onChange,
  options = CARRIER_OPTIONS,
  allLabel = ALL_LABEL,
  prefix,
  ariaLabel = "Lọc theo đơn vị vận chuyển",
}: {
  /** "" = mọi hãng; còn lại là `value` của một dòng trong `options`. */
  value: string;
  /** Các dòng dưới dòng "Tất cả" — mặc định nhóm Hỏa tốc + mọi hãng (màn Đơn hàng). */
  options?: { value: string; label: string }[];
  /** Chưa có (đang tải lần đầu, máy chủ cũ) thì ô chỉ hiện tên hãng. */
  counts?: Record<string, number>;
  onChange: (value: string) => void;
  /** Chữ của dòng "không lọc". */
  allLabel?: string;
  /** Chữ mờ đứng đầu ô đóng ("Chiều hoàn") — phân biệt khi trang có hai ô lọc hãng. */
  prefix?: string;
  ariaLabel?: string;
}) {
  const ALL_ROW = { value: ALL, label: allLabel };
  const rows = [ALL_ROW, ...options];
  const current = rows.some((r) => r.value === value) ? value : ALL;
  const selected = rows.find((r) => r.value === current) ?? ALL_ROW;
  const selectedCount = current === ALL ? undefined : counts?.[current];

  return (
    <Select.Root modal={false} value={current} onValueChange={(next) => onChange(!next || next === ALL ? "" : next)}>
      <Select.Trigger
        aria-label={ariaLabel}
        className={cn(
          // Cùng khuôn với NativeSelect để đứng cạnh các ô lọc khác không lệch (cao 36, viền, bo, mũi tên).
          "flex h-9 max-w-full min-w-0 shrink-0 cursor-default items-center gap-1.5 whitespace-nowrap rounded-lg border border-input bg-background pl-3 pr-2.5 text-base shadow-xs outline-none transition-colors md:text-sm",
          "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 data-popup-open:border-ring"
        )}
      >
        {prefix && <span className="shrink-0 text-muted-foreground">{prefix}</span>}
        <span className="min-w-0 truncate">{selected.label}</span>
        {selectedCount != null && (
          <span className={cn(PILL, "shrink-0 bg-primary text-primary-foreground")}>{formatNumber(selectedCount)}</span>
        )}
        <Select.Icon className="flex shrink-0">
          <ChevronDownIcon className="size-4 text-muted-foreground" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          alignItemWithTrigger={false}
          className="isolate z-50"
        >
          <Select.Popup
            className={cn(
              "max-h-(--available-height) max-w-(--available-width) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100",
              "data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
            )}
          >
            {rows.map((row) => {
              const count = counts?.[row.value];
              const isSelected = row.value === current;
              return (
                <Select.Item
                  key={row.value}
                  value={row.value}
                  className={cn(
                    "flex cursor-default items-center justify-between gap-4 rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-muted",
                    isSelected && "font-medium",
                    count === 0 && !isSelected && "text-muted-foreground"
                  )}
                >
                  <Select.ItemText className="min-w-0 truncate">{row.label}</Select.ItemText>
                  {count != null && (
                    <span
                      className={cn(
                        PILL,
                        "shrink-0",
                        isSelected ? "bg-primary text-primary-foreground" : count > 0 && "bg-muted text-foreground"
                      )}
                    >
                      {formatNumber(count)}
                    </span>
                  )}
                </Select.Item>
              );
            })}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
