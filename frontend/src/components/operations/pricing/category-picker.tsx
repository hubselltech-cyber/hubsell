"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { browseCategories, categoryRate, matchedAlias, searchCategories, type BrowseRow, type CategoryLeaf } from "@/lib/pricing/category-fees";
import type { ShopType } from "@/lib/pricing/fee-schedule";
import { formatPercent } from "@/lib/pricing/price-calc";
import { cn } from "@/lib/utils";

const PAGE = 50;

/**
 * Dòng phụ dưới tên ngành: HAI cấp cha gần nhất. Cây Lazada sâu tới 7 cấp, ghi cả đường dẫn thì phần phân
 * biệt hai ngành trùng tên (nằm sát lá) bị cắt mất ở cuối dòng. Đường dẫn đủ nằm ở `title` của dòng.
 */
const nearestParents = (leaf: CategoryLeaf) => (leaf.parents.length > 2 ? "… › " : "") + leaf.parents.slice(-2).join(" › ");

/** Khoảng mức phí của một ngành cha: "15,79–16,81 %"; các ngành con cùng mức thì ghi một số. */
const rateRange = (row: BrowseRow) => (row.min === row.max ? formatPercent(row.max) : `${formatPercent(row.min).replace(" %", "")}–${formatPercent(row.max)}`);

/** Một dòng trong hộp: kết quả tìm (ngành lá kèm đường dẫn) hoặc một dòng của cấp đang mở. */
type Row = { kind: "leaf"; leaf: CategoryLeaf; sub: string | null } | { kind: "branch"; row: BrowseRow };

/**
 * Ô CHỌN NGÀNH HÀNG của một sàn. Bảng phí mỗi sàn có 1.500–2.800 ngành nên không dùng <select>. Hai cách chọn
 * trong cùng một hộp:
 *   - CHƯA GÕ GÌ: bấm theo từng cấp như ô chọn ngành lúc đăng sản phẩm trên sàn (cấp 1 → cấp 2 → cấp 3), thứ tự
 *     và tên theo cây của sàn. Ngành cha ghi khoảng mức phí của các ngành bên trong.
 *   - GÕ CHỮ (không cần dấu): danh sách ngành khớp, mỗi dòng ghi mức phí; khớp nhờ tên một ngành con thì ghi "gồm …".
 * Chỉ hiện ngành có mức cho loại shop đang chọn. Bàn phím: lên / xuống, Enter chọn hoặc vào cấp dưới,
 * mũi tên trái (ô tìm trống) lùi một cấp.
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
  /** Cấp đang mở khi bấm theo từng cấp; rỗng = danh sách ngành cấp 1. */
  const [path, setPath] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  // Không gắn với `open`: lúc hộp đang khép (hiệu ứng ~100 ms) danh sách phải giữ nguyên, không nháy thành "không thấy".
  const searching = query.trim() !== "";
  const { rows, total } = useMemo((): { rows: Row[]; total: number } => {
    if (!leaves) return { rows: [], total: 0 };
    if (searching) {
      const found = searchCategories(leaves, query, shopType, PAGE);
      const rows = found.items.map((leaf): Row => {
        const alias = matchedAlias(leaf, query);
        return { kind: "leaf", leaf, sub: nearestParents(leaf) + (alias ? ` · gồm ${alias}` : "") };
      });
      return { rows, total: found.total };
    }
    const level = browseCategories(leaves, path, shopType);
    const rows = level.map((row): Row => (row.leaf ? { kind: "leaf", leaf: row.leaf, sub: row.path.length === path.length ? "Mức chung của ngành này" : null } : { kind: "branch", row }));
    return { rows, total: rows.length };
  }, [leaves, query, searching, path, shopType]);

  // Giữ dòng đang trỏ trong khung nhìn của DANH SÁCH. Không dùng scrollIntoView: nó cuộn luôn cả trang khi hộp nằm sát mép màn.
  // Chạy lại khi đổi cấp / đổi chữ tìm để danh sách mới bắt đầu từ đúng dòng đang trỏ, không giữ vị trí cuộn của cấp trước.
  useEffect(() => {
    const list = listRef.current;
    const item = document.getElementById(`${listId}-${active}`);
    if (!list || !item) return;
    const top = item.offsetTop - 4;
    const bottom = item.offsetTop + item.offsetHeight + 4;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active, listId, path, query, open]);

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
  const enter = (row: Row) => {
    if (row.kind === "leaf") return pick(row.leaf);
    setPath(row.row.path);
    setQuery("");
    setActive(0);
    inputRef.current?.focus();
  };
  const goUp = () => {
    // Lùi một cấp, đặt con trỏ vào đúng ngành vừa rời để khách không mất chỗ.
    const parent = path.slice(0, -1);
    const left = path[path.length - 1];
    const index = leaves ? browseCategories(leaves, parent, shopType).findIndex((r) => r.name === left) : 0;
    setPath(parent);
    setActive(Math.max(index, 0));
    inputRef.current?.focus();
  };
  const rate = value ? categoryRate(value, shopType) : null;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          // Mở lại thì đứng ở cấp chứa ngành đang chọn, con trỏ ở đúng ngành đó.
          const at = value?.parents ?? [];
          setQuery("");
          setPath(at);
          setActive(Math.max(value && leaves ? browseCategories(leaves, at, shopType).findIndex((r) => r.leaf?.key === value.key) : 0, 0));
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
              const row = rows[active];
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, rows.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && row) {
                e.preventDefault();
                enter(row);
              } else if (e.key === "ArrowRight" && !searching && row?.kind === "branch") {
                e.preventDefault();
                enter(row);
              } else if (e.key === "ArrowLeft" && !searching && path.length > 0) {
                e.preventDefault();
                goUp();
              }
            }}
            placeholder="Gõ tên ngành hoặc chọn bên dưới"
            aria-label="Tìm ngành hàng"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
            className="h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
        </div>

        {/*
          Lúc bấm từng cấp, khối này cao CỐ ĐỊNH: cấp nhiều dòng hay ít dòng hộp vẫn một cỡ, nên không nhảy từ dưới
          lên trên ô chọn giữa hai lần bấm (hộp tự lật khi chiều cao đổi mà bên dưới không đủ chỗ). Lúc gõ tìm thì co theo số kết quả.
        */}
        <div className={cn("flex flex-col", searching ? "max-h-80" : "h-80")}>
          {!searching && path.length > 0 && (
            <button
              type="button"
              onClick={goUp}
              title={path.join(" › ")}
              className="flex min-h-10 w-full shrink-0 items-center gap-1.5 border-b bg-muted/40 px-2 py-1.5 text-left text-sm font-medium text-slate-900 hover:bg-muted"
            >
              <ChevronLeft className="size-4 shrink-0 text-slate-500" aria-hidden />
              <span className="min-w-0 flex-1 break-words">
                {path.length > 1 && <span className="font-normal text-slate-500">{path.slice(0, -1).join(" › ")} › </span>}
                {path[path.length - 1]}
              </span>
              <span className="sr-only">Quay lại cấp trên</span>
            </button>
          )}

          <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="relative min-h-0 flex-1 overflow-y-auto p-1">
            {rows.map((row, i) => {
              const leaf = row.kind === "leaf" ? row.leaf : null;
              const name = row.kind === "leaf" ? row.leaf.name : row.row.name;
              const selected = leaf !== null && leaf.key === value?.key;
              // Ngành cha đang chứa ngành đã chọn: in đậm để khách thấy đường về.
              const onPath = !leaf && value !== null && [...value.parents, value.name].slice(0, path.length + 1).join("\n") === [...path, name].join("\n");
              return (
                <li
                  key={leaf ? leaf.key : `>${name}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={selected}
                  title={leaf ? leaf.key : undefined}
                  onClick={() => enter(row)}
                  onMouseMove={() => setActive(i)}
                  className={cn("flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5", i === active && "bg-muted")}
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block break-words text-sm text-slate-900", (selected || onPath) && "font-medium")}>{name}</span>
                    {row.kind === "leaf" && row.sub && <span className="block truncate text-xs text-slate-500">{row.sub}</span>}
                  </span>
                  {row.kind === "leaf" ? (
                    <span className="shrink-0 text-sm tabular-nums text-slate-700">{formatPercent(categoryRate(row.leaf, shopType) as number)}</span>
                  ) : (
                    <>
                      <span className="shrink-0 text-xs tabular-nums text-slate-500">{rateRange(row.row)}</span>
                      <ChevronRight className="size-4 shrink-0 text-slate-400" aria-label="mở ngành con" />
                    </>
                  )}
                </li>
              );
            })}
            {total === 0 && <li className="px-2 py-6 text-center text-sm text-slate-500">Không thấy ngành nào khớp. Thử gõ ngắn hơn, hoặc xóa chữ để chọn theo từng cấp.</li>}
          </ul>

          {searching && total > rows.length && <p className="shrink-0 border-t px-3 py-2 text-xs text-slate-500">Còn {total - rows.length} ngành khác. Gõ thêm để lọc.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
