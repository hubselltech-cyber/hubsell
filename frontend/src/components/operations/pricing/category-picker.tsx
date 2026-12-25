"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2, Search } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { categoryRate, searchCategories, type CategoryLeaf } from "@/lib/pricing/category-fees";
import type { ShopType } from "@/lib/pricing/fee-schedule";
import { formatPercent } from "@/lib/pricing/price-calc";
import { cn } from "@/lib/utils";

const PAGE = 50;

/**
 * Dòng phụ dưới tên ngành: HAI cấp cha gần nhất. Cây Lazada sâu tới 7 cấp, ghi cả đường dẫn thì phần phân
 * biệt hai ngành trùng tên (nằm sát lá) bị cắt mất ở cuối dòng. Đường dẫn đủ nằm ở `title` của dòng.
 */
const nearestParents = (leaf: CategoryLeaf) => (leaf.parents.length > 2 ? "… › " : "") + leaf.parents.slice(-2).join(" › ");

/**
 * Ô CHỌN NGÀNH HÀNG của một sàn. Bảng phí mỗi sàn có 1.500–2.800 ngành nên không dùng <select>:
 * khách gõ vài chữ (không cần dấu) rồi chọn, mỗi dòng ghi luôn mức phí. Chỉ hiện ngành có mức cho
 * loại shop đang chọn. Mũi tên lên / xuống + Enter để chọn bằng bàn phím.
 */
export function CategoryPicker({
  leaves,
  failed,
  onRetry,
  shopType,
  value,
  onChange,
  ariaLabel,
}: {
  /** null = bảng phí đang tải. */
  leaves: CategoryLeaf[] | null;
  failed: boolean;
  onRetry: () => void;
  shopType: ShopType;
  /** Ngành đang chọn; null = chưa chọn hoặc ngành không có mức cho loại shop này. */
  value: CategoryLeaf | null;
  onChange: (leaf: CategoryLeaf) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Không gắn với `open`: lúc hộp đang khép (hiệu ứng ~100 ms) danh sách phải giữ nguyên, không nháy thành "không thấy".
  const result = useMemo(() => (leaves ? searchCategories(leaves, query, shopType, PAGE) : { items: [], total: 0 }), [leaves, query, shopType]);

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  if (failed) {
    return (
      <button type="button" onClick={onRetry} className="flex h-11 w-full items-center rounded-lg border border-amber-300 bg-amber-50 px-3 text-left text-sm text-amber-900">
        Không tải được bảng phí. Bấm để thử lại.
      </button>
    );
  }

  const pick = (leaf: CategoryLeaf) => {
    onChange(leaf);
    setOpen(false);
  };
  const rate = value ? categoryRate(value, shopType) : null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          setActive(0);
        }
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={!leaves}
            aria-label={ariaLabel}
            title={value?.key}
            className="flex h-11 w-full items-center gap-2 rounded-lg border border-input bg-transparent px-3 text-left text-sm outline-none transition-colors hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-wait dark:bg-input/30"
          />
        }
      >
        {!leaves ? (
          <span className="flex items-center gap-2 text-slate-500">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Đang tải bảng phí
          </span>
        ) : value && rate !== null ? (
          <>
            <span className="min-w-0 flex-1 truncate text-slate-900">{value.name}</span>
            <span className="shrink-0 tabular-nums text-slate-700">{formatPercent(rate)}</span>
          </>
        ) : (
          <span className="flex-1 text-slate-500">Chọn ngành hàng</span>
        )}
        <ChevronDown className="size-4 shrink-0 text-slate-400" aria-hidden />
      </PopoverTrigger>

      <PopoverContent align="start" initialFocus={inputRef} className="w-[max(var(--anchor-width),22rem)] max-w-(--available-width) gap-0 p-0">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-slate-400" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, result.items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && result.items[active]) {
                e.preventDefault();
                pick(result.items[active]);
              }
            }}
            placeholder="Gõ tên ngành, ví dụ: tai nghe"
            aria-label="Tìm ngành hàng"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={result.items[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
            className="h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
        </div>

        <ul id={listId} role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto p-1">
          {result.items.map((leaf, i) => (
            <li
              key={leaf.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={leaf.key === value?.key}
              title={leaf.key}
              onClick={() => pick(leaf)}
              onMouseMove={() => setActive(i)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5", i === active && "bg-muted")}
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-sm text-slate-900", leaf.key === value?.key && "font-medium")}>{leaf.name}</span>
                <span className="block truncate text-xs text-slate-500">{nearestParents(leaf)}</span>
              </span>
              <span className="shrink-0 text-sm tabular-nums text-slate-700">{formatPercent(categoryRate(leaf, shopType) as number)}</span>
            </li>
          ))}
          {result.total === 0 && <li className="px-2 py-6 text-center text-sm text-slate-500">Không thấy ngành nào khớp. Thử gõ ngắn hơn.</li>}
        </ul>

        {result.total > result.items.length && (
          <p className="border-t px-3 py-2 text-xs text-slate-500">Còn {result.total - result.items.length} ngành khác. Gõ thêm để lọc.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
