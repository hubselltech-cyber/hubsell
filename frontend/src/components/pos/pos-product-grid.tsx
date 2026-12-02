"use client";

import * as React from "react";
import { Loader2, PackageSearch, RefreshCw } from "lucide-react";

import { PosThumb } from "@/components/pos/pos-thumb";
import type { PosGroupsView } from "@/components/pos/use-pos-groups";
import { Button } from "@/components/ui/button";
import { apiErrorMessage, type PosGroup } from "@/lib/api";
import { formatNumber, formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Khoảng giá đầy đủ của một mẫu ("289.000 – 389.000 ₫") — cho tooltip và nơi đủ rộng. */
export function posGroupPrice(g: Pick<PosGroup, "minPrice" | "maxPrice">): string {
  return g.minPrice === g.maxPrice ? formatVND(g.minPrice) : `${formatNumber(g.minPrice)} – ${formatVND(g.maxPrice)}`;
}

/**
 * Giá in trên THẺ lưới: thẻ hẹp (≈ 9 rem) không đủ chỗ cho cả khoảng giá — cắt "…" giữa con số thì đọc sai giá.
 * Mẫu có nhiều giá in "Từ <giá thấp nhất>"; giá đúng của từng phân loại nằm trong hộp chọn.
 */
export function posGroupCardPrice(g: Pick<PosGroup, "minPrice" | "maxPrice">): string {
  return g.minPrice === g.maxPrice ? formatVND(g.minPrice) : `Từ ${formatVND(g.minPrice)}`;
}

/** Dòng tồn của một thẻ / một món: "Còn 12" hoặc chữ đỏ khi sổ hết (vẫn bán được — máy chủ hỏi lại lúc thanh toán). */
export function PosStock({ available, className }: { available: number; className?: string }) {
  return available > 0 ? (
    <span className={cn(TEXT_SUB, "tabular-nums", className)}>Còn {formatNumber(available)}</span>
  ) : (
    <span className={cn("text-xs font-medium tabular-nums text-red-500", className)}>Sổ còn {formatNumber(available)}</span>
  );
}

function GroupCard({ group, onPick }: { group: PosGroup; onPick: (g: PosGroup) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(group)}
      className="group flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-left outline-none transition-[border-color,box-shadow] hover:border-foreground/30 hover:shadow-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.99]"
    >
      <PosThumb src={group.imageUrl} alt="" className="aspect-square w-full rounded-none" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
        {/* Tên 2 dòng, giữ chỗ đủ 2 dòng để giá các thẻ cùng hàng thẳng nhau. */}
        <span className="line-clamp-2 min-h-10 break-words text-sm leading-5 text-slate-900" title={group.name}>
          {group.name}
        </span>
        <span className="truncate text-sm font-semibold tabular-nums text-slate-900" title={posGroupPrice(group)}>
          {posGroupCardPrice(group)}
        </span>
        <span className="flex min-w-0 items-center justify-between gap-2">
          <PosStock available={group.available} className="shrink-0" />
          {group.variantCount > 1 && (
            <span className={cn(TEXT_SUB, "truncate")}>{formatNumber(group.variantCount)} phân loại</span>
          )}
        </span>
      </div>
    </button>
  );
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(9.25rem,1fr))] gap-3";

function GridSkeleton() {
  return (
    <div className={GRID} aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border bg-card">
          <div className="aspect-square w-full animate-pulse bg-muted motion-reduce:animate-none" />
          <div className="space-y-2 p-2.5">
            <div className="h-4 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * LƯỚI THẺ HÀNG của màn Bán tại quầy (chế độ Lưới ảnh). Mỗi MẪU hàng một thẻ. Lưới CỐ Ý ÍT THẺ (anh Trung
 * 03/12/2026: "Để giới hạn nhanh thôi em đừng để nhiều quá" → "Bớt số thẻ hàng"): mỗi lượt 20 thẻ, KHÔNG tự tải
 * thêm khi cuộn — thu ngân bấm "Xem thêm" mới có lượt kế, tối đa 100 thẻ; xa hơn thì gõ tìm / quét mã. Bấm thẻ:
 * mẫu một phân loại vào giỏ ngay, mẫu nhiều phân loại mở hộp chọn — việc đó do `onPick` của màn bán lo.
 */
export function PosProductGrid({ view, term, onPick }: { view: PosGroupsView; term: string; onPick: (g: PosGroup) => void }) {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const { hasMore, fetchingMore, loadMore } = view;

  // Đổi từ khóa → về đầu lưới.
  React.useEffect(() => {
    scrollerRef.current?.scrollTo({ top: 0 });
  }, [term]);

  let body: React.ReactNode;
  if (view.loading) {
    body = <GridSkeleton />;
  } else if (view.error && view.groups.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <p className="max-w-sm text-sm text-muted-foreground">{apiErrorMessage(view.error, "Chưa tải được danh sách hàng.")}</p>
        <Button variant="outline" onClick={() => void view.refetch()}>
          <RefreshCw className="size-4" />
          Tải lại
        </Button>
      </div>
    );
  } else if (view.groups.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <PackageSearch className="size-10 text-muted-foreground" />
        <p className="text-sm font-medium text-slate-900">Không thấy món nào khớp “{term}”</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Gõ một phần tên, mã SKU hoặc mã vạch — có dấu như tên sản phẩm (gõ “áo thun”, chưa tìm được bằng “ao thun”).
        </p>
      </div>
    );
  } else {
    body = (
      <>
        <div className={cn(GRID, view.stale && "opacity-60 transition-opacity")}>
          {view.groups.map((g) => (
            <GroupCard key={g.key} group={g} onPick={onPick} />
          ))}
        </div>
        <div className="flex min-h-12 flex-col items-center justify-center gap-1.5 py-3 text-center">
          {fetchingMore ? (
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          ) : hasMore ? (
            <>
              <Button variant="outline" size="sm" onClick={() => void loadMore()}>
                Xem thêm
              </Button>
              <p className={TEXT_SUB}>Đang hiện {formatNumber(view.groups.length)} mẫu — tìm món khác thì gõ tên / mã hoặc quét mã vạch.</p>
            </>
          ) : view.capped ? (
            <p className={TEXT_SUB}>Danh mục còn nhiều món nữa — gõ tên hoặc mã vào ô tìm để ra đúng món.</p>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-4">
      {body}
    </div>
  );
}
