"use client";

import * as React from "react";
import { Loader2, Search } from "lucide-react";

import { PosStock } from "@/components/pos/pos-product-grid";
import { PosThumb } from "@/components/pos/pos-thumb";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fetchPosVariants, type PosProduct } from "@/lib/api";
import { formatVND } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { normalizeText } from "@/lib/text";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/** Hộp chọn món đang mở cho: một MẪU (tải phân loại theo khóa) hoặc một danh sách có sẵn (một mã khớp nhiều món). */
export type PosPickTarget =
  | { kind: "group"; key: string; name: string }
  | { kind: "matches"; code: string; products: PosProduct[] };

/** Từ ngần này phân loại trở lên thì hiện ô lọc trong hộp. Mức tự chọn (khoảng một màn hộp không cuộn). */
const FILTER_FROM = 9;

/**
 * HỘP CHỌN PHÂN LOẠI (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15 điểm 10): bấm thẻ của mẫu nhiều phân loại →
 * danh sách phân loại kèm GIÁ + TỒN từng cái; chọn xong hộp tự đóng (màn bán đưa con trỏ về ô tìm). Cũng dùng khi
 * một mã quét khớp nhiều món (mã vạch món này trùng SKU món kia).
 */
export function PosPickDialog({
  target,
  onClose,
  onPick,
}: {
  target: PosPickTarget | null;
  onClose: () => void;
  onPick: (product: PosProduct) => void;
}) {
  const groupKey = target?.kind === "group" ? target.key : "";
  const variants = useApiQuery({
    queryKey: qk.posVariants(groupKey),
    queryFn: () => fetchPosVariants(groupKey),
    enabled: groupKey !== "",
    staleTime: 15_000,
  });
  const [filter, setFilter] = React.useState("");
  React.useEffect(() => setFilter(""), [target]);

  const fetched = variants.data?.products;
  const all = React.useMemo<PosProduct[]>(() => (target?.kind === "matches" ? target.products : (fetched ?? [])), [target, fetched]);
  const shown = React.useMemo(() => {
    const kw = normalizeText(filter.trim());
    if (!kw) return all;
    return all.filter((p) => normalizeText(`${p.variantName ?? ""} ${p.skuCode} ${p.barcode ?? ""} ${p.productName}`).includes(kw));
  }, [all, filter]);

  const loading = target?.kind === "group" && variants.loading;
  const title = target?.kind === "matches" ? "Mã này khớp nhiều món" : (target?.name ?? "");

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="line-clamp-2 pr-8 leading-6" title={title}>
            {title}
          </DialogTitle>
          <DialogDescription>
            {target?.kind === "matches" ? `Mã “${target.code}” có ở ${target.products.length} món — chọn món cần bán.` : "Chọn phân loại cần bán."}
          </DialogDescription>
        </DialogHeader>

        {all.length >= FILTER_FROM && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Lọc theo phân loại hoặc mã…"
              aria-label="Lọc phân loại"
              className="pl-8"
              autoFocus
            />
          </div>
        )}

        <div className="-mx-4 max-h-[min(26rem,60dvh)] overflow-y-auto border-y">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Đang tải phân loại…
            </div>
          ) : variants.error && target?.kind === "group" ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{variants.error}</p>
          ) : shown.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {all.length === 0 ? "Mẫu này không còn phân loại nào đang bán." : "Không có phân loại nào khớp ô lọc."}
            </p>
          ) : (
            <ul>
              {shown.map((p) => (
                <li key={p.id} className="border-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onPick(p)}
                    className="flex w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-muted focus-visible:bg-muted"
                  >
                    <PosThumb src={p.imageUrl} alt="" className="size-10" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-900" title={p.variantName ?? p.productName}>
                        {p.variantName ?? p.productName}
                      </span>
                      <span className={cn(TEXT_SUB, "block truncate font-mono")} title={p.skuCode}>
                        {p.skuCode}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-semibold tabular-nums text-slate-900">{formatVND(p.price)}</span>
                      <PosStock available={p.available} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {target?.kind === "group" && variants.data?.truncated && (
          <p className={TEXT_SUB}>Mẫu này có quá nhiều phân loại — chưa hiện hết. Quét mã vạch hoặc gõ mã SKU ở ô tìm để ra đúng món.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
