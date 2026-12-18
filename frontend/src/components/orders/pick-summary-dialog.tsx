"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, LayoutGrid, Loader2, Printer, Table2 } from "lucide-react";

import { PickProductGrid, PickThumb } from "@/components/orders/pick-product-grid";
import { PickProductTable } from "@/components/orders/pick-product-table";
import { Button } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  channelFilterToQuery,
  fetchChannels,
  fetchOrderPickSummary,
  type PickSummaryRow,
} from "@/lib/api";
import { CARRIER_OPTIONS } from "@/lib/carrier-meta";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber } from "@/lib/format";
import { lineText } from "@/lib/order-lines";
import { arrangePickGroups, groupOfRow, productGroupsOf } from "@/lib/pick-groups";
import { printPickSummary } from "@/lib/print-pick-summary";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/**
 * POPUP THỐNG KÊ BỐC HÀNG (04/11/2026): kho nhìn một bảng là biết mỗi SKU / sản
 * phẩm phải lấy bao nhiêu, theo đúng bộ lọc đang xem trên bảng đơn.
 * Mặc định hỏa tốc lên đầu (backend xếp); bấm tiêu đề cột để xếp lại.
 * 16/12/2026: thêm DẠNG LƯỚI (pick-product-grid.tsx). 17/12/2026: cả hai tab đều chọn được
 * Bảng / Lưới (anh Trung: "có tùy chọn cho khách dùng").
 */

type Mode = "sku" | "product";
type Sort = { key: "sku" | "qty"; dir: "asc" | "desc" } | null;

/** Nhớ tab kho dùng lần trước, để người quen xem lưới không phải bấm lại mỗi lần mở. */
const MODE_STORAGE_KEY = "hubsell-pick-summary-mode";

/** Cách xem nhớ RIÊNG từng tab: mặc định như trước nay, Theo SKU là bảng, Theo sản phẩm là lưới. */
type View = "table" | "grid";
type Views = Record<Mode, View>;
const VIEW_STORAGE_KEY = "hubsell-pick-summary-view";
const DEFAULT_VIEWS: Views = { sku: "table", product: "grid" };

const VIEW_OPTIONS: { key: View; label: string; Icon: typeof Table2 }[] = [
  { key: "table", label: "Bảng", Icon: Table2 },
  { key: "grid", label: "Lưới", Icon: LayoutGrid },
];

function readViews(): Views {
  const saved = JSON.parse(window.localStorage.getItem(VIEW_STORAGE_KEY) ?? "{}") as Partial<Views> | null;
  const pick = (m: Mode): View => {
    const v = saved?.[m];
    return v === "table" || v === "grid" ? v : DEFAULT_VIEWS[m];
  };
  return { sku: pick("sku"), product: pick("product") };
}

type Params = Parameters<typeof fetchOrderPickSummary>[0];

function sortRows(rows: PickSummaryRow[], sort: Sort): PickSummaryRow[] {
  if (!sort) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === "qty") return sign * (a.qty - b.qty);
    // Dòng không có mã (kể cả mã máy của sàn — không in ra) luôn xếp cuối ở cả hai chiều
    const sa = rowText(a).sellerSku;
    const sb = rowText(b).sellerSku;
    if (!sa || !sb) return Number(!sa) - Number(!sb);
    return sign * sa.localeCompare(sb, "vi", { numeric: true });
  });
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align,
  firstDir,
}: {
  label: string;
  sortKey: "sku" | "qty";
  sort: Sort;
  onSort: (s: Sort) => void;
  align?: "right";
  firstDir: "asc" | "desc";
}) {
  const active = sort?.key === sortKey;
  const nextDir = active && sort.dir === firstDir ? (firstDir === "asc" ? "desc" : "asc") : firstDir;
  return (
    <button
      type="button"
      onClick={() => onSort({ key: sortKey, dir: nextDir })}
      className={cn(
        "inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground",
        align === "right" && "ml-auto",
        active && "text-foreground"
      )}
    >
      {label}
      {active && (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
    </button>
  );
}

/** Chữ của một dòng phiếu: mã người bán (mã máy của sàn không in), tên không đuôi + phân loại (19/11/2026). */
function rowText(row: PickSummaryRow) {
  return lineText({
    productName: row.name,
    channelSku: row.sku,
    baseName: row.baseName,
    variantName: row.variantName,
    sellerSku: row.sellerSku,
  });
}

/** Tên không đuôi phân loại + dòng PHÂN LOẠI đậm, không cắt — thứ kho đọc để lấy đúng món. */
function NameText({ row }: { row: PickSummaryRow }) {
  const text = rowText(row);
  return (
    <>
      <p className="line-clamp-2 break-words" title={row.name}>
        {text.baseName}
      </p>
      {text.variantName && <p className="break-words font-semibold">{text.variantName}</p>}
    </>
  );
}

function SkuCell({ row }: { row: PickSummaryRow }) {
  const sku = rowText(row).sellerSku;
  if (sku) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 break-all font-mono text-[13px]">{sku}</span>
        <CopyIconButton value={sku} what="mã SKU" />
      </div>
    );
  }
  return <span className="text-muted-foreground">Không có SKU</span>;
}

/** Trang chỉ gắn hộp này lúc mở, nên mỗi lần mở đều gọi API và quay về thứ tự hỏa tốc trước. */
export function PickSummaryDialog({
  onClose,
  params,
  scopeLabel,
}: {
  onClose: () => void;
  params: Params;
  /** Tên chip đang lọc, để kho biết bảng này đang tính cho nhóm đơn nào. */
  scopeLabel: string;
}) {
  const [mode, setMode] = useState<Mode>("sku");
  const [views, setViews] = useState<Views>(DEFAULT_VIEWS);
  const [sort, setSort] = useState<Sort>(null);
  const view = views[mode];

  useEffect(() => {
    try {
      if (window.localStorage.getItem(MODE_STORAGE_KEY) === "product") setMode("product");
      setViews(readViews());
    } catch {
      // Trình duyệt chặn localStorage (ẩn danh): dùng tab mặc định.
    }
  }, []);

  function pickMode(next: Mode) {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      // Không nhớ được thì lần sau về tab mặc định, không ảnh hưởng số liệu.
    }
  }

  function pickView(next: View) {
    const all = { ...views, [mode]: next };
    setViews(all);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Như trên: chỉ mất phần nhớ lựa chọn.
    }
  }

  const query = useApiQuery({
    queryKey: qk.ordersPickSummary({ ...params, channel: channelFilterToQuery(params.channel) }),
    queryFn: () => fetchOrderPickSummary(params),
    // Kho vừa in thêm đơn là số đổi: mở popup lúc nào cũng tính lại
    staleTime: 0,
  });

  // Cùng khóa cache với ô chọn gian, thường đã có sẵn nên không tốn thêm lượt gọi
  const channelsQ = useApiQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000,
  });

  const data = query.data;
  const rows = sortRows(data?.bySku ?? [], sort);
  const groups = productGroupsOf(data);
  // Bảng theo sản phẩm chỉ xếp theo số lượng: một sản phẩm có nhiều mã nên không xếp theo mã được.
  const arranged = arrangePickGroups(groups);
  const tableGroups =
    sort?.key === "qty"
      ? [...groups].sort((a, b) => (sort.dir === "asc" ? a.qty - b.qty : b.qty - a.qty))
      : [...arranged.express, ...arranged.rest];

  // Tên nhóm đơn + các bộ lọc đang bật: tờ in không có thanh lọc nên phải ghi rõ.
  const scope = [
    scopeLabel,
    params.channel?.channelId
      ? channelsQ.data?.find((c) => c.id === params.channel?.channelId)?.shopName
      : params.channel?.channelName && CHANNEL_META[params.channel.channelName]?.label,
    CARRIER_OPTIONS.find((o) => o.value === params.carrier)?.label.replace("⚡ ", ""),
    params.orderType === "single" && "Đơn 1 sản phẩm",
    params.orderType === "multi" && "Đơn nhiều sản phẩm",
    params.preOrder === "yes" && "Hàng đặt trước",
    params.preOrder === "no" && "Hàng thường",
    params.cancelRequested && "Khách xin hủy",
    params.search?.trim() && `Từ khóa "${params.search.trim()}"`,
  ]
    .filter(Boolean)
    .join(" · ");

  // Bản in luôn theo SKU, không phụ thuộc tab đang xem; giữ thứ tự seller đang xếp.
  function handleExport() {
    if (!data) return;
    printPickSummary({
      scope,
      orders: data.totals.orders,
      totalQty: data.totals.qty,
      expressQty: data.totals.expressQty,
      rows: sortRows(data.bySku, sort),
    });
  }

  const tabs: { key: Mode; label: string; count?: number }[] = [
    { key: "sku", label: "Theo SKU", count: data?.totals.skuCount },
    { key: "product", label: "Theo sản phẩm", count: data && groups.length },
  ];

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-4rem)] flex-col sm:max-w-[min(80rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Phiếu nhặt hàng</DialogTitle>
          <DialogDescription>
            {scope}
            {data && (
              <>
                {" · "}
                <b className="text-foreground">{formatNumber(data.totals.orders)} đơn</b>
                {" · cần lấy "}
                <b className="text-foreground">{formatNumber(data.totals.qty)} sản phẩm</b>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {data && data.totals.expressQty > 0 && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 dark:bg-rose-50/40 px-3 py-2 font-medium text-rose-700">
            ⚡ Có {formatNumber(data.totals.expressQty)} sản phẩm thuộc đơn hỏa tốc, lấy trước.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {tabs.map((t) => {
            const active = mode === t.key;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={active}
                onClick={() => pickMode(t.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className="tabular-nums opacity-70">{formatNumber(t.count)}</span>
                )}
              </button>
            );
          })}
          <div className="ml-auto flex items-center gap-2">
            <div className="flex rounded-lg bg-muted p-0.5" role="group" aria-label="Cách xem">
              {VIEW_OPTIONS.map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => pickView(key)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                    view === key
                      ? "bg-background text-foreground ring-1 ring-foreground/10"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="size-4" />
                  {/* Điện thoại chỉ còn biểu tượng, để nút Xuất đứng cùng hàng */}
                  <span className="max-sm:sr-only">{label}</span>
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!data || data.bySku.length === 0}
              onClick={handleExport}
              title="In bảng theo SKU gồm 3 cột: mã SKU, tên sản phẩm, số lượng"
            >
              <Printer className="size-4" />
              Xuất phiếu nhặt hàng
            </Button>
          </div>
        </div>

        {query.loading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Đang cộng số lượng…
          </p>
        ) : query.error ? (
          <p className="py-12 text-center text-rose-600">{query.error}</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground">
            Không có sản phẩm nào cần lấy trong nhóm đơn này.
          </p>
        ) : view === "grid" ? (
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">
            <PickProductGrid groups={mode === "sku" ? data!.bySku.map(groupOfRow) : groups} />
          </div>
        ) : mode === "product" ? (
          <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
            <PickProductTable
              groups={tableGroups}
              qtyHeader={
                <SortHeader
                  label="Số lượng"
                  sortKey="qty"
                  sort={sort}
                  onSort={setSort}
                  align="right"
                  firstDir="desc"
                />
              }
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
            {/* Điện thoại: mã SKU xuống dưới tên để cột Số lượng luôn thấy, không phải cuộn ngang */}
            <table className="w-full table-fixed border-collapse">
              <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Sản phẩm</th>
                  <th className="hidden w-[34%] px-3 py-2 sm:table-cell">
                    <SortHeader label="Mã SKU" sortKey="sku" sort={sort} onSort={setSort} firstDir="asc" />
                  </th>
                  <th className="w-24 px-3 py-2 text-right">
                    <SortHeader
                      label="Số lượng"
                      sortKey="qty"
                      sort={sort}
                      onSort={setSort}
                      align="right"
                      firstDir="desc"
                    />
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.sku ?? ""}|${r.name}`} className="border-t align-middle">
                    <td className="px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <PickThumb url={r.imageUrl} className="size-10" />
                        <div className="min-w-0">
                          <NameText row={r} />
                          <div className="mt-0.5 sm:hidden">
                            <SkuCell row={r} />
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-3 py-2 sm:table-cell">
                      <SkuCell row={r} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <p className="text-base font-semibold tabular-nums">{formatNumber(r.qty)}</p>
                      {r.expressQty > 0 && (
                        <p
                          className={cn(TEXT_SUB, "font-medium text-rose-600")}
                          title={`${formatNumber(r.expressQty)} sản phẩm thuộc đơn hỏa tốc`}
                        >
                          ⚡ {formatNumber(r.expressQty)}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
