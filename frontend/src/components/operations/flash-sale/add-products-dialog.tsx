"use client";

import { useEffect, useState } from "react";
import { ImageIcon, Loader2, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { apiErrorMessage, fetchFlashSaleCandidates, type FlashSaleCandidate } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

export function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className="size-10 shrink-0 rounded-lg object-cover" />
  ) : (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
      <ImageIcon className="size-4" />
    </div>
  );
}

/**
 * HỘP CHỌN SẢN PHẨM cho một chiến dịch — sản phẩm TRÊN SÀN của gian (không phải sản phẩm Tổng kho), tìm
 * theo trang, không tải cả danh mục. Chỉ trả về danh sách mã sản phẩm đã tích; việc lưu là của form.
 */
export function AddProductsDialog({
  channelId,
  chosen,
  room,
  onClose,
  onPick,
}: {
  channelId: string;
  /** Mã sản phẩm đã có trong chiến dịch (hiện mờ, không tích lại được). */
  chosen: Set<string>;
  /** Còn thêm được bao nhiêu sản phẩm (sàn giới hạn số sản phẩm mỗi khung giờ). */
  room: number;
  onClose: () => void;
  onPick: (itemIds: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<FlashSaleCandidate[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // Gõ xong 300 ms mới tìm — không gọi máy chủ theo từng phím.
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchFlashSaleCandidates(channelId, { search: query, page: 1 })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setPage(1);
        setHasMore(r.hasMore);
      })
      .catch((err) => alive && toast.error(apiErrorMessage(err, "Không tải được sản phẩm của gian")))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [channelId, query]);

  async function more() {
    setLoading(true);
    try {
      const r = await fetchFlashSaleCandidates(channelId, { search: query, page: page + 1 });
      setItems((prev) => [...prev, ...r.items.filter((x) => !prev.some((p) => p.itemId === x.itemId))]);
      setPage(page + 1);
      setHasMore(r.hasMore);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Không tải được trang tiếp"));
    } finally {
      setLoading(false);
    }
  }

  const full = picked.size >= room;
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < room) next.add(id);
      return next;
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[min(42rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Thêm sản phẩm chạy Flash Sale</DialogTitle>
          <DialogDescription>
            Đây là sản phẩm TRÊN SÀN của gian này (không phải sản phẩm Tổng kho). Chọn theo sản phẩm; mọi phân loại còn hàng cùng vào đợt. Còn
            thêm được {formatNumber(room)} sản phẩm.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên, mã SKU hoặc mã sản phẩm" className="pl-8" autoFocus />
        </div>
        <ul className="max-h-[50vh] min-h-40 divide-y overflow-y-auto rounded-lg border">
          {items.map((c) => {
            const added = chosen.has(c.itemId);
            const on = picked.has(c.itemId);
            const locked = added || (full && !on);
            return (
              <li key={c.itemId}>
                <label className={cn("flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50", locked && "cursor-default opacity-60 hover:bg-transparent")}>
                  <input type="checkbox" className="size-4 shrink-0 accent-slate-900" checked={added || on} disabled={locked} onChange={() => toggle(c.itemId)} />
                  <Thumb src={c.imageUrl} alt={c.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-slate-900" title={c.name}>
                      {c.name}
                    </span>
                    <span className={cn(TEXT_SUB, "block")}>
                      <span className="font-mono" title="Mã sản phẩm trên sàn">
                        {c.itemId}
                      </span>{" "}
                      · {formatNumber(c.leaves)} phân loại ·{" "}
                      <span title="Tồn trên sàn còn bán thường được (đã trừ phần sàn đang giữ cho khuyến mãi)">tồn sàn {formatNumber(c.stock)}</span>
                      {added ? " · đã có trong chiến dịch" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-sm tabular-nums text-slate-700">
                    {c.minPrice === c.maxPrice ? (
                      <Money value={c.minPrice} />
                    ) : (
                      <>
                        {formatNumber(c.minPrice)} – <Money value={c.maxPrice} />
                      </>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
          {!loading && items.length === 0 && <li className="px-3 py-10 text-center text-sm text-muted-foreground">Không thấy sản phẩm nào đang bán khớp từ khóa.</li>}
          {loading && (
            <li className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Đang tải…
            </li>
          )}
          {!loading && hasMore && (
            <li className="px-3 py-2 text-center">
              <button type="button" className="text-sm text-muted-foreground underline hover:text-foreground" onClick={more}>
                Xem thêm
              </button>
            </li>
          )}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Hủy
          </Button>
          <Button
            disabled={picked.size === 0}
            onClick={() => {
              onPick([...picked]);
              onClose();
            }}
          >
            Thêm {picked.size > 0 ? `${formatNumber(picked.size)} sản phẩm` : "sản phẩm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
