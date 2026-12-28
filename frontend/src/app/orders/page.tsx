"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Loader2,
  PackageOpen,
  Pencil,
  Printer,
  PackageCheck,
  ScanLine,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";

import { AppShell } from "@/components/shell/app-shell";
import { DataTable } from "@/components/data-table/data-table";
import { InvoiceStatusPanel } from "@/components/invoicing/invoice-status-panel";
import { Money } from "@/components/ui/money";
import { flushPendingPrintMarks, PENDING_MARK_RETRY_MS } from "@/components/orders/arrange-shipment-dialog";
import { BulkActionBar } from "@/components/orders/bulk-action-bar";
import { OrderNotes } from "@/components/orders/order-notes";
import { OrderProductsCell } from "@/components/orders/order-products-cell";
import { LinkDrawer } from "@/components/products/channel-products/link-drawer";
import { groupChannelProducts, type ChannelGroup } from "@/components/products/channel-products/shared";
import { canManageShop } from "@/lib/permissions";
import { AutoArrangeButton } from "@/components/orders/auto-arrange-dialog";
import { LabelArchiveButton, ReprintSavedLabelButton } from "@/components/orders/label-archive-dialog";
import { OrderVideoFlag, OrderVideoFlagsProvider } from "@/components/orders/videos/order-video-flag";
import { PickSummaryDialog } from "@/components/orders/pick-summary-dialog";
import { LoadError } from "@/components/shared/load-error";
import { Refreshing } from "@/components/shared/refreshing";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import {
  ApiError,
  channelFilterToQuery,
  decideCancelRequest,
  fetchOrders,
  fetchHandoverSheetsPdf,
  getStoredUser,
  getToken,
  lookupChannelProductGroup,
  updateOrderStatus,
  type Order,
  type OrderItemLine,
  type ReturnStatus,
} from "@/lib/api";
import { qk } from "@/lib/query-keys";
import { useApiQuery, useInvalidate } from "@/lib/use-api-query";
import { useStockSettings } from "@/lib/stock-model";
import { exportAllOrders } from "@/lib/excel";
import { openPdfBlob } from "@/lib/print-labels";
import { carrierShort } from "@/lib/carrier-meta";
import { CarrierFilter } from "@/components/shared/carrier-filter";
import { isExpressShipping, isSameDayShipping } from "@/lib/shipping";
import { ORDER_KIND_OPTIONS, isOrderKindFilter, orderKindParams, type OrderKindFilter } from "@/lib/pre-order";
import { PreOrderLine } from "@/components/orders/pre-order-badge";
import { SampleOrderLine } from "@/components/orders/sample-order-badge";
import { CHANNEL_META } from "@/lib/channel-meta";
import {
  ALL_CHANNELS,
  ChannelFilter,
  shopOnlyName,
  type ChannelFilterValue,
} from "@/components/shared/channel-filter";
import { formatNumber, formatDateTime } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Các mức số đơn hiển thị mỗi trang. Backend chặn trần ở 100. */
// 200 / 300 (27/11/2026): kho lớn tích cả trang để chuẩn bị + in 300 đơn một lần; trần máy chủ = 300.
const PAGE_SIZE_OPTIONS = [20, 50, 100, 200, 300];

const STATUS_META: Record<string, { label: string; className: string }> = {
  PENDING: { label: "Chờ xử lý", className: "bg-zinc-50 text-zinc-600 border-zinc-200" },
  PROCESSED: {
    label: "Đã xử lý",
    className: "bg-violet-50 text-violet-700 border-violet-200",
  },
  SHIPPING: { label: "Đang giao", className: "bg-sky-50 text-sky-700 border-sky-200" },
  DELIVERED: { label: "Đã giao", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  CANCELLED: { label: "Đã hủy", className: "bg-rose-50 text-rose-700 border-rose-200" },
};

/** Nhãn tình trạng hàng hoàn — chỉ hiện với đơn thực sự có hoàn (khác NONE) */
// Câu chữ trạng thái hoàn THỐNG NHẤT với /warehouse/returns và app mobile
// (hubsell-mobile lib/labels.ts RETURN_STATUS) từ 26/10/2026 — trước mỗi nơi
// một kiểu và trang này thiếu WRITTEN_OFF (đơn xóa sổ không có huy hiệu).
const RETURN_META: Record<string, { label: string; className: string }> = {
  AWAITING: {
    label: "Chờ hàng về",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
  RECEIVED: {
    label: "Đã nhận · chờ nhập kho",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  RECEIVED_INTACT: {
    label: "Đã nhập kho",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  DAMAGED: {
    label: "Hàng hỏng · chờ khiếu nại sàn",
    className: "bg-rose-50 text-rose-700 border-rose-200",
  },
  CLAIM_SETTLED: {
    label: "Đã được đền bù",
    className: "bg-sky-50 text-sky-700 border-sky-200",
  },
  WRITTEN_OFF: {
    label: "Hao hụt / xóa sổ",
    className: "bg-zinc-200 text-zinc-700 border-zinc-300",
  },
};

const PAYMENT_META: Record<string, { label: string; className: string }> = {
  PAID: { label: "Đã thanh toán", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  UNPAID: { label: "Chưa thanh toán", className: "bg-amber-50 text-amber-700 border-amber-200" },
  REFUNDED: { label: "Đã hoàn tiền", className: "bg-rose-50 text-rose-700 border-rose-200" },
};

function MetaBadge({
  meta,
  fallback,
}: {
  meta?: { label: string; className: string };
  fallback: string;
}) {
  if (!meta) return <Badge variant="outline">{fallback}</Badge>;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

// ---------- Dialog cập nhật trạng thái ----------

function UpdateStatusDialog({
  order,
  open,
  onOpenChange,
  onDone,
}: {
  order: Order;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [newStatus, setNewStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Shop "cộng tồn khi kho nhận kiện" (kho chuẩn quốc tế lát 2): hủy đơn đã giao thì chưa cộng tồn.
  const { restockOnReturn } = useStockSettings();

  // Các trạng thái có thể chuyển tới (trừ trạng thái hiện tại)
  const options = [
    "PENDING",
    "PROCESSED",
    "SHIPPING",
    "DELIVERED",
    "CANCELLED",
  ].filter(
    (s) => s !== order.shippingStatus
  );

  useEffect(() => {
    if (open) setNewStatus(options[0] ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order.id]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newStatus) return;
    setSubmitting(true);
    try {
      const res = await updateOrderStatus(order.id, newStatus);
      if (newStatus === "CANCELLED" && res.restored.length > 0) {
        toast.success(
          `Đã hủy đơn ${order.orderCode}. Hoàn kho: ${res.restored
            .map((r) => `${r.productName} +${r.restoredQuantity} (còn ${r.newQuantity})`)
            .join("; ")}`,
          { duration: 7000 }
        );
      } else if (newStatus === "CANCELLED" && res.awaitingReturn) {
        toast.success(
          `Đã hủy đơn ${order.orderCode}. Hàng đã giao cho vận chuyển nên tồn kho chưa cộng lại — cộng khi kho nhận kiện ở trang Đối soát đơn hoàn.`,
          { duration: 9000 }
        );
      } else if (newStatus === "CANCELLED") {
        toast.success(
          `Đã hủy đơn ${order.orderCode}. (Đơn này không có log trừ kho nên không cần hoàn kho.)`,
          { duration: 6000 }
        );
      } else {
        toast.success(
          `Đơn ${order.orderCode} → ${STATUS_META[newStatus]?.label ?? newStatus}`
        );
      }
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cập nhật trạng thái đơn {order.orderCode}</DialogTitle>
          <DialogDescription>
            Trạng thái hiện tại:{" "}
            {STATUS_META[order.shippingStatus]?.label ?? order.shippingStatus} ·
            Khách: {order.customerName}
          </DialogDescription>
        </DialogHeader>

        {/* Khu vực hóa đơn điện tử (giữ chỗ) — tách khỏi luồng đổi trạng thái
            giao vận và khỏi phiếu đóng gói của kho. */}
        <InvoiceStatusPanel reference={order.orderCode} />

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="new-status">Chuyển sang trạng thái</Label>
            <NativeSelect
              id="new-status"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value)}
            >
              {options.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s]?.label ?? s}
                </option>
              ))}
            </NativeSelect>
          </div>

          {newStatus === "CANCELLED" && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <p>
                Hủy đơn sẽ <b>tự động cộng hoàn lại tồn kho</b> cho các sản phẩm
                gốc mà đơn này đã trừ, và ghi vào lịch sử kho.
                {restockOnReturn === "ON_RECEIVE" &&
                  " Riêng đơn đã giao cho vận chuyển thì chỉ cộng lại khi kho nhận kiện (trang Đối soát đơn hoàn)."}{" "}
                Đơn đã hủy không thể đổi trạng thái nữa.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Đóng
            </Button>
            <Button
              type="submit"
              disabled={submitting || !newStatus}
              className={
                newStatus === "CANCELLED" ? "bg-rose-600 hover:bg-rose-700" : ""
              }
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              Xác nhận
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Khách xin hủy: nhãn + hộp quyết định (23/10/2026) ----------

/**
 * "còn 25 phút" / "còn 31 giờ" / "còn 3 ngày" / "quá hạn 2 giờ" / null khi sàn
 * không nêu hạn. Cùng nấc với app mobile (CancelRequestBar). Trước 26/10/2026
 * dùng Math.round giờ: quá hạn 1–29 phút ra −0 → "còn dưới 1 giờ" dù đã quá.
 */
function cancelDueText(dueAt: string | null | undefined): string | null {
  if (!dueAt) return null;
  const ms = new Date(dueAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  const h = Math.abs(ms) / 36e5;
  if (ms <= 0) return h < 1 ? "quá hạn, sàn có thể tự hủy" : `quá hạn ${Math.round(h)} giờ`;
  if (h < 1) return `còn ${Math.max(1, Math.round(h * 60))} phút`;
  if (h < 48) return `còn ${Math.round(h)} giờ`;
  return `còn ${Math.round(h / 24)} ngày`;
}

/**
 * Nhãn trong cột Trạng thái: một viên "Khách xin hủy" + dòng phụ hạn trả lời.
 * Chi tiết (giờ xin, lý do, hạn) nằm ở tooltip, mỗi ý một dòng (khẩu vị bảng điểm 11).
 */
function CancelRequestLabel({ order }: { order: Order }) {
  if (!order.cancelRequestedAt) return null;
  const due = cancelDueText(order.cancelRequestDueAt);
  const overdue = due?.startsWith("quá hạn");
  const tip = [
    `• Khách xin hủy lúc ${formatDateTime(order.cancelRequestedAt)}`,
    order.cancelRequestReason ? `• Lý do: ${order.cancelRequestReason}` : "• Khách không nêu lý do",
    due ? `• Hạn trả lời: ${due}` : "• Sàn không nêu hạn",
    "Không trả lời thì sàn tự hủy đơn.",
  ].join("\n");
  return (
    <span className="mt-1 flex flex-col items-center" title={tip}>
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
        <AlertTriangle className="size-3 shrink-0" />
        Khách xin hủy
      </span>
      {due && (
        <span className={cn(TEXT_SUB, "mt-0.5", overdue ? "font-semibold text-rose-600" : "text-rose-600/80")}>
          {due} để trả lời
        </span>
      )}
    </span>
  );
}

/** Hộp trả lời sàn: dữ kiện mỗi ý một dòng, hai lựa chọn đứng cạnh nhau. */
function CancelDecideDialog({
  order,
  onOpenChange,
  onDone,
}: {
  order: Order | null;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [submitting, setSubmitting] = useState<"accept" | "reject" | null>(null);
  const { restockOnReturn } = useStockSettings();
  // Đơn đang giao = hàng đã rời kho: shop "cộng tồn khi kho nhận kiện" thì chưa cộng lúc sàn hủy.
  const waitsForParcel = restockOnReturn === "ON_RECEIVE" && order?.shippingStatus === "SHIPPING";
  const packed = order?.shippingStatus === "PROCESSED" || order?.shippingStatus === "SHIPPING";
  const due = cancelDueText(order?.cancelRequestDueAt);

  async function decide(accept: boolean) {
    if (!order) return;
    setSubmitting(accept ? "accept" : "reject");
    try {
      const r = await decideCancelRequest(order.id, accept);
      toast.success(
        accept
          ? `Đã chấp nhận hủy đơn ${r.orderCode}${r.shippingStatus === "CANCELLED" ? (waitsForParcel ? " — sàn đã hủy, tồn kho cộng lại khi kho nhận kiện" : " — sàn đã hủy, tồn kho đã cộng lại") : " — chờ sàn chốt"}`
          : `Đã từ chối yêu cầu hủy đơn ${r.orderCode} — tiếp tục giao`,
        { duration: 6000 }
      );
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ", { duration: 8000 });
    } finally {
      setSubmitting(null);
    }
  }

  const facts: { label: string; value: string; strong?: boolean }[] = order
    ? [
        { label: "Khách", value: order.customerName },
        { label: "Lý do", value: order.cancelRequestReason ?? "khách không nêu" },
        {
          label: "Đơn đang",
          value: `${STATUS_META[order.shippingStatus]?.label ?? order.shippingStatus}${
            order.labelPrintedAt ? " · đã in phiếu" : ""
          }${order.trackingCode ? ` · vận đơn ${order.trackingCode}` : ""}`,
          strong: packed,
        },
        { label: "Hạn trả lời", value: due ?? "sàn không nêu — không trả lời thì sàn tự hủy" },
      ]
    : [];

  return (
    <Dialog open={order !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Khách xin hủy đơn {order?.orderCode}</DialogTitle>
          <DialogDescription>
            Sàn đang chờ shop trả lời. Chọn một trong hai bên dưới — lệnh gửi thẳng lên sàn.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className={cn(f.strong && "font-semibold text-rose-700")}>{f.value}</dd>
            </div>
          ))}
        </dl>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-semibold">Từ chối · tiếp tục giao</p>
            <p className="flex-1">
              Đơn đi tiếp như bình thường. Khách vẫn có thể từ chối nhận khi shipper tới (thành giao thất bại).
            </p>
            <Button
              type="button"
              variant="outline"
              className="w-full border-amber-300 bg-background"
              disabled={submitting !== null}
              onClick={() => decide(false)}
            >
              {submitting === "reject" ? <Loader2 className="size-4 animate-spin" /> : <Ban className="size-4" />}
              Từ chối
            </Button>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            <p className="font-semibold">Chấp nhận hủy</p>
            <p className="flex-1">
              {packed
                ? waitsForParcel
                  ? "Sàn hủy đơn + hoàn tiền. Kiện đã bàn giao sẽ quay đầu; tồn kho cộng lại khi kho nhận kiện."
                  : "Sàn hủy đơn + hoàn tiền. Kiện đã bàn giao sẽ quay đầu; tồn kho cộng lại khi sàn báo hủy xong."
                : "Sàn hủy đơn + hoàn tiền. Tồn kho của đơn được cộng lại ngay."}
            </p>
            <Button
              type="button"
              className="w-full bg-rose-600 hover:bg-rose-700"
              disabled={submitting !== null}
              onClick={() => decide(true)}
            >
              {submitting === "accept" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              Chấp nhận hủy
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Trang chính ----------

/** Các tab theo vòng đời đơn hàng TMĐT. `status` rỗng = tab Tất cả. */
const TABS: { key: string; label: string; status: string; countKey: string }[] = [
  { key: "all", label: "Tất cả", status: "", countKey: "ALL" },
  { key: "pending", label: "Chờ xử lý", status: "PENDING", countKey: "PENDING" },
  {
    key: "processed",
    label: "Đã xử lý",
    status: "PROCESSED",
    countKey: "PROCESSED",
  },
  { key: "shipping", label: "Đang giao", status: "SHIPPING", countKey: "SHIPPING" },
  {
    key: "delivered",
    label: "Đã giao thành công",
    status: "DELIVERED",
    countKey: "DELIVERED",
  },
  {
    key: "cancelled",
    label: "Đơn hủy / Hoàn trả",
    status: "CANCELLED",
    countKey: "CANCELLED",
  },
];

/**
 * Bộ lọc con của tab Đã xử lý: nhãn chip + khóa số đếm (printed=yes là đã in, chưa gói).
 * 03/12/2026 anh Trung đổi tên nhóm printed=yes: "Chờ đóng gói" → "Đang đóng gói" (web + app cùng lúc; chỉ đổi CHỮ,
 * khóa lọc `yes` / `PROCESSED_PRINTED` giữ nguyên).
 */
const PRINTED_FILTERS = [
  { key: "", label: "Tất cả đã xử lý", countKey: null },
  { key: "no", label: "Chưa in phiếu", countKey: "PROCESSED_NOT_PRINTED" },
  { key: "yes", label: "Đang đóng gói", countKey: "PROCESSED_PRINTED" },
  { key: "packed", label: "Đã đóng gói", countKey: "PROCESSED_PACKED" },
] as const;

/**
 * Ô "Sắp xếp" (01/12/2026, docs/CHUAN-BI-HANG-THEO-ME.md mục 9): thứ tự bảng cũng là thứ tự phiếu in ra.
 * Chỉ có ở hai tab còn trong tay shop — máy chủ bỏ qua ?sort= ở các tab khác (SORTABLE_STATUSES).
 */
type OrderSort = "newest" | "oldest" | "sku";
const SORT_OPTIONS: { value: OrderSort; label: string }[] = [
  { value: "newest", label: "Mới nhất trước" },
  { value: "oldest", label: "Cũ nhất trước" },
  // Nhãn ngắn để ô chọn không đẩy thanh lọc xuống dòng ở màn 1440; lời giải thích nằm ở title của ô.
  { value: "sku", label: "Theo SKU" },
];
const SORTABLE_TABS = ["pending", "processed"];
/** Nhớ kiểu sắp xếp theo trình duyệt: kho chọn một lần, hôm sau mở lại vẫn vậy. */
const SORT_STORAGE_KEY = "hubsell.orders.sort";

function isOrderSort(v: unknown): v is OrderSort {
  return SORT_OPTIONS.some((o) => o.value === v);
}

const PRINTED_FILTER_LABEL = Object.fromEntries(
  PRINTED_FILTERS.map((f) => [f.key, f.label])
) as Record<(typeof PRINTED_FILTERS)[number]["key"], string>;

/** Mở lại PDF biên bản bàn giao của một đơn (nhãn "Đã bàn giao" trong bảng). */
async function openHandoverSheet(sheetId: string) {
  try {
    const blob = await fetchHandoverSheetsPdf([sheetId]);
    if (!openPdfBlob(blob)) toast.warning("Trình duyệt chặn tab mới — cho phép pop-up rồi bấm lại");
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : "Không mở được biên bản");
  }
}

export default function OrdersPage() {
  const router = useRouter();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [tab, setTab] = useState("all");
  // Bộ lọc con chỉ dùng trong tab "Đã xử lý": "" = tất cả, "no" = chưa in phiếu
  const [printedFilter, setPrintedFilter] = useState<"" | "no" | "yes" | "packed">("");
  const [channelFilter, setChannelFilter] =
    useState<ChannelFilterValue>(ALL_CHANNELS);
  const [carrierFilter, setCarrierFilter] = useState("");
  // Lọc theo độ khó đóng gói: kho ưu tiên gói đơn 1 sản phẩm trước cho nhanh
  // 18/12/2026: cùng ô này có thêm "Hàng đặt trước" / "Hàng thường" (lib/pre-order.ts) — shop lọc riêng nhóm
  // đơn chờ hàng về, hoặc gạt chúng khỏi mẻ đang làm.
  const [orderTypeFilter, setOrderTypeFilter] = useState<OrderKindFilter>("");
  // Thứ tự bảng ở tab Chờ xử lý / Đã xử lý. Đọc localStorage trong effect (không phải initializer)
  // để HTML server và client khớp nhau.
  const [sort, setSort] = useState<OrderSort>("newest");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SORT_STORAGE_KEY);
      if (isOrderSort(saved)) setSort(saved);
    } catch {
      // Trình duyệt chặn localStorage (ẩn danh) — dùng mặc định.
    }
  }, []);
  const changeSort = (next: OrderSort) => {
    setSort(next);
    setPage(1);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      // Không lưu được thì thôi, lượt này vẫn xếp đúng.
    }
  };
  // Bộ lọc con của tab "Hủy / Hoàn" + đơn vừa quét ra để xử lý
  const [returnFilter, setReturnFilter] = useState<ReturnStatus | "">("");
  // Chỉ đơn KHÁCH ĐANG XIN HỦY chờ shop quyết — áp trên mọi tab; deep-link
  // /orders?cancelRequested=1 từ chuông thông báo (23/10/2026).
  const [cancelReqFilter, setCancelReqFilter] = useState(false);
  const [deciding, setDeciding] = useState<Order | null>(null);
  const [pickSummaryOpen, setPickSummaryOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Từ khoá đã "chốt" sau khi ngừng gõ — tách khỏi `search` để mỗi phím bấm
  // không bắn một request lên máy chủ.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  // Deep-link /orders?q=<mã đơn> từ chip mã đơn ở Trung tâm điều hành (09/10/2026):
  // điền sẵn ô tìm kiếm ở tab Tất cả. Đọc trong effect (không phải initializer)
  // để HTML server và client khớp nhau; xóa tham số ngay để F5 không giữ lọc cũ.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q")?.trim();
    const cr = params.get("cancelRequested");
    if (cr === "1" || cr === "true") {
      setCancelReqFilter(true);
      params.delete("cancelRequested");
    }
    // /orders?tab=processed — nút "Về Đơn hàng" từ trang Đóng gói (01/11/2026)
    const tabParam = params.get("tab");
    if (tabParam && TABS.some((t) => t.key === tabParam)) {
      setTab(tabParam);
      params.delete("tab");
    }
    // /orders?tab=…&channelName=…&channelId=… — ô trạng thái ở Tổng quan mang
    // theo sàn / gian đang lọc bên đó (22/11/2026)
    const chName = params.get("channelName");
    const chId = params.get("channelId");
    const hasChannel = chName !== null || chId !== null;
    if (hasChannel) {
      // Tên sàn lạ (link gõ tay) thì bỏ cả cặp — không lọc theo gian mồ côi
      if (chName && chName in CHANNEL_META) {
        setChannelFilter({
          channelName: chName as keyof typeof CHANNEL_META,
          channelId: chId ?? "",
        });
      }
      params.delete("channelName");
      params.delete("channelId");
    }
    if (!q) {
      if (cr === null && tabParam === null && !hasChannel) return;
      const rest0 = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest0 ? `?${rest0}` : ""}`);
      return;
    }
    setSearch(q);
    setDebouncedSearch(q);
    params.delete("q");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  }, []);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState<Order | null>(null);
  // Id các đơn đang tích chọn. Dùng Set để tích/bỏ tích không phải quét mảng.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const statusFilter = TABS.find((t) => t.key === tab)?.status ?? "";

  // Chờ 350ms sau phím cuối mới gọi API
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  // Toàn bộ tham số lọc gom một chỗ — vừa là queryFn vừa sinh queryKey: mỗi tổ
  // hợp tab/bộ lọc/trang là một ô cache riêng, quay lại là hiện ngay bảng cũ.
  const queryParams = {
    page,
    pageSize,
    shippingStatus: statusFilter || undefined,
    channel: channelFilter,
    carrier: carrierFilter || undefined,
    search: debouncedSearch || undefined,
    // Chỉ gửi bộ lọc in khi đang ở tab Đã xử lý — các tab khác không có
    // khái niệm "chưa in / đã in"
    printed: tab === "processed" && printedFilter ? printedFilter : undefined,
    ...orderKindParams(orderTypeFilter),
    returnStatus:
      tab === "cancelled" && returnFilter ? returnFilter : undefined,
    cancelRequested: cancelReqFilter || undefined,
    // Chỉ gửi ở tab cho sắp xếp và khi khác mặc định — các tab khác giữ nguyên khóa cache cũ.
    sort: SORTABLE_TABS.includes(tab) && sort !== "newest" ? sort : undefined,
  };
  const ordersQ = useApiQuery({
    queryKey: qk.orders({
      ...queryParams,
      channel: channelFilterToQuery(channelFilter),
    }),
    queryFn: () => fetchOrders(queryParams),
  });
  const invalidate = useInvalidate();

  const items = ordersQ.data?.items ?? [];
  // Id các đơn đang hiện — khóa của lượt hỏi "đơn nào có video" (components/orders/videos/order-video-flag.tsx).
  const orderIdsOnPage = useMemo(() => (ordersQ.data?.items ?? []).map((o) => o.id), [ordersQ.data]);
  const counts = ordersQ.data?.counts ?? {};
  const total = ordersQ.data?.total ?? 0;
  const pageCount = ordersQ.data?.pageCount ?? 0;
  const loading = ordersQ.refreshing;
  // Sau thao tác ghi (bulk confirm/handover, đổi trạng thái) làm tươi MỌI biến
  // thể bộ lọc của trang đơn — badge đếm trên các tab khác cũng đổi theo.
  const load = () => invalidate(["orders"]);

  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  // Ghi bù dấu "đã in" của lượt in chưa ghi được (lệnh rớt giữa đường, đóng tab, F5): lúc mở trang và TỰ
  // ĐỘNG mỗi PENDING_MARK_RETRY_MS khi trang còn mở — khách không phải bấm gì. Không có gì chờ thì không gọi
  // máy chủ (13/12/2026, lib/mark-printed).
  useEffect(() => {
    if (!getToken()) return;
    let alive = true;
    const run = () =>
      void flushPendingPrintMarks().then((r) => {
        if (!alive || r.pending === 0 || r.failed > 0) return;
        if (r.marked > 0) toast.success(`Đã tự ghi dấu ĐÃ IN cho ${formatNumber(r.marked)} đơn của lượt in trước`);
        void invalidate(["orders"]);
      });
    run();
    const timer = window.setInterval(run, PENDING_MARK_RETRY_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [invalidate]);

  // 401 hook tự xử; 409 (chưa có kênh) overlay của AppShell lo; lỗi còn lại
  // báo toast như trước.
  useEffect(() => {
    if (ordersQ.error) toast.error("Không tải được danh sách đơn hàng");
  }, [ordersQ.error]);

  // Chỉ coi là "đang chọn" những đơn CÒN NHÌN THẤY trên bảng. Nhờ vậy đổi tab
  // hay đổi bộ lọc là các lựa chọn cũ tự rơi ra, không thể lỡ tay bấm "xác nhận
  // hàng loạt" lên đơn không còn hiện — mà không cần effect xoá thủ công.
  const selectedOrders = items.filter((o) => selectedIds.has(o.id));

  // NỐI NGAY TRÊN ĐƠN (05/11/2026, docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 6.5): dòng đơn chưa nối
  // SKU kho → nút "Nối kho" mở đúng ngăn kéo của trang Sản phẩm trên sàn. Chỉ chủ shop (API mappings
  // là adminOnly). Handler ổn định (useCallback []) nên cột bảng vẫn chỉ dựng một lần.
  const [linkGroup, setLinkGroup] = useState<ChannelGroup | null>(null);
  const [isShopOwner] = useState(() => canManageShop(getStoredUser()));
  // Chỉ hiện nút khi shop CÓ DÙNG Tổng kho: trang đơn đang xem có ít nhất một dòng đã nối. Shop không nối
  // gì (đa số khách chỉ dùng tài chính / quảng cáo) thì mọi dòng đều "chưa nối" — hiện nút ở đó là nhắc
  // việc khách không làm, trái nguyên tắc "nối là việc của khách" (docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 0).
  const pageHasLinkedLine = items.some((o) => (o.items ?? []).some((l) => Boolean(l.productId)));
  const canLinkOrders = isShopOwner && pageHasLinkedLine;
  const openLinkForLine = useCallback((order: Order, line: OrderItemLine) => {
    lookupChannelProductGroup(order.channelId, line.channelSku)
      .then((r) => {
        const g = groupChannelProducts(r.items)[0];
        if (g) setLinkGroup(g);
        else toast.info("Chưa thấy sản phẩm này trong danh mục của gian — vào Sản phẩm trên sàn bấm Lấy sản phẩm mới từ sàn rồi nối.");
      })
      .catch((err) => toast.error(err instanceof ApiError ? err.message : "Không mở được hộp nối"));
  }, []);

  // ===== ĐỊNH NGHĨA CỘT cho DataTable (Tầng 2) =====
  // `size` chỉ có tác dụng khi cột được GHIM (ép bề rộng để offset sticky
  // khớp); bình thường bảng vẫn tự co giãn. `meta.label` là tên trong menu Cột.
  const orderColumns = useMemo<ColumnDef<Order>[]>(
    () => [
      {
        id: "orderCode",
        size: 250,
        meta: { label: "Mã đơn" },
        header: "Mã đơn",
        cell: ({ row }) => {
          const o = row.original;
          const shop = shopOnlyName(o.channel.channelName, o.channel.shopName);
          return (
            <>
              <div className="flex items-center gap-2">
                <MetaBadge
                  meta={CHANNEL_META[o.channel.channelName]}
                  fallback={o.channel.channelName}
                />
                {/* Mã đơn + nút chép đi liền nhau (gap-1), tách khỏi nhãn sàn (gap-2 của hàng). */}
                <span className="inline-flex items-center gap-1">
                  <span className="font-semibold tracking-tight">
                    {o.orderCode}
                  </span>
                  <CopyIconButton value={o.orderCode} what="mã đơn hàng" />
                </span>
              </div>
              <p className={cn(TEXT_SUB, "mt-1")}>
                {formatDateTime(o.createdAt)}
                {shop && <> · {shop}</>}
              </p>
              <PreOrderLine order={o} />
              <SampleOrderLine order={o} />
            </>
          );
        },
      },
      {
        id: "customer",
        size: 170,
        meta: { label: "Khách hàng" },
        header: "Khách hàng",
        cell: ({ row }) => (
          <>
            <p>{row.original.customerName}</p>
            <p className={cn(TEXT_SUB, "font-mono")}>
              {row.original.customerPhone ?? "—"}
            </p>
          </>
        ),
      },
      {
        id: "products",
        size: 300,
        meta: {
          label: "Sản phẩm",
          cellClassName: "w-72 max-w-72 whitespace-normal",
        },
        header: "Sản phẩm",
        cell: ({ row }) => (
          <>
            <OrderProductsCell
              lines={row.original.items ?? []}
              onLink={canLinkOrders ? (line) => openLinkForLine(row.original, line) : undefined}
            />
            <OrderNotes buyerNote={row.original.buyerNote} sellerNote={row.original.sellerNote} />
          </>
        ),
      },
      {
        id: "shipping",
        size: 170,
        meta: { label: "Vận chuyển" },
        header: "Vận chuyển",
        cell: ({ row }) => {
          const o = row.original;
          return (
            <>
              {/* HỎA TỐC đỏ rực — cùng dấu hiệu với app mobile (chốt 13/08) */}
              {isExpressShipping(o.shippingCarrierName) ? (
                <>
                  <span className="mb-0.5 inline-flex items-center rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">
                    ⚡ Hỏa tốc
                  </span>
                  <p className="font-semibold text-red-600">
                    {o.shippingCarrierName ?? "Hỏa tốc"}
                  </p>
                </>
              ) : (
                <>
                  <p>{carrierShort(o.carrier)}</p>
                  {/* GIAO TRONG NGÀY ≠ hỏa tốc (anh Trung 08/09): không badge đỏ,
                      chỉ nhắc nhỏ để kho biết phải bàn giao trong buổi. */}
                  {isSameDayShipping(o.shippingCarrierName) ? (
                    <p className="text-[11px] font-medium text-amber-700">Giao trong ngày</p>
                  ) : null}
                </>
              )}
              <p className={cn(TEXT_SUB, "font-mono")}>
                {o.trackingCode ?? "—"}
              </p>
            </>
          );
        },
      },
      {
        id: "total",
        size: 140,
        meta: { label: "Tổng tiền", align: "right" },
        header: "Tổng tiền",
        cell: ({ row }) => (
          <>
            <Money
              value={row.original.totalAmount}
              className="text-slate-900"
            />
            {/* Chưa thanh toán tô đỏ nhẹ để nhìn bảng là biết đơn đang chờ khách trả
                tiền, chưa chuẩn bị được (anh Trung chốt 09/09: không tách chip/tab). */}
            <span
              className={cn(
                TEXT_SUB,
                "block",
                row.original.paymentStatus === "UNPAID" && "text-rose-500 dark:text-rose-400"
              )}
            >
              {PAYMENT_META[row.original.paymentStatus]?.label ??
                row.original.paymentStatus}
            </span>
          </>
        ),
      },
      {
        id: "status",
        size: 180,
        meta: { label: "Trạng thái", align: "center" },
        header: "Trạng thái",
        cell: ({ row }) => {
          const o = row.original;
          return (
            <>
              <MetaBadge
                meta={STATUS_META[o.shippingStatus]}
                fallback={o.shippingStatus}
              />
              {/* Đã đóng gói (quét sau in, 01/11/2026) — thay nhãn Đã in vì là bước sau */}
              {o.packingDoneAt && o.shippingStatus !== "CANCELLED" && (
                o.handoverSheetId ? (
                  // Đã lên biên bản → bấm là mở lại đúng tờ PDF đó (in lại khi kẹt giấy)
                  <button
                    type="button"
                    className={cn(
                      TEXT_SUB,
                      "mt-1 flex w-full items-center justify-center gap-1 text-emerald-700 underline-offset-2 hover:underline"
                    )}
                    title={`Đã đóng gói lúc ${formatDateTime(o.packingDoneAt)} · bấm để mở biên bản bàn giao`}
                    onClick={() => openHandoverSheet(o.handoverSheetId!)}
                  >
                    <PackageCheck className="size-3 shrink-0" />
                    Đã bàn giao
                  </button>
                ) : (
                  <span
                    className={cn(
                      TEXT_SUB,
                      "mt-1 flex items-center justify-center gap-1 text-emerald-700"
                    )}
                    title={`Đã đóng gói lúc ${formatDateTime(o.packingDoneAt)} · chưa lập biên bản bàn giao`}
                  >
                    <PackageCheck className="size-3 shrink-0" />
                    Đã đóng gói
                  </span>
                )
              )}
              {/* Gói rồi mà sàn hủy sau đó → kiện đang nằm trong chồng hàng giao, phải lấy ra */}
              {o.packingDoneAt && o.shippingStatus === "CANCELLED" && !o.handoverSheetId && (
                <span
                  className={cn(TEXT_SUB, "mt-1 flex items-center justify-center gap-1 font-medium text-rose-600")}
                  title={`Đã đóng gói lúc ${formatDateTime(o.packingDoneAt)} rồi sàn mới hủy — lấy kiện ra khỏi chồng hàng giao`}
                >
                  <PackageCheck className="size-3 shrink-0" />
                  Đã gói — lấy kiện ra
                </span>
              )}
              {/* Nhãn đã in phiếu — nhìn là biết đơn nào người khác đang gói.
                  Đơn còn ở Đã xử lý đọc là "Đang đóng gói" cho khớp chip (04/11/2026);
                  đơn đã đi giao thì việc gói đã qua nên vẫn ghi đúng dữ kiện "Đã in phiếu". */}
              {o.labelPrintedAt && !o.packingDoneAt && (
                <span
                  className={cn(
                    TEXT_SUB,
                    "mt-1 flex items-center justify-center gap-1 text-emerald-700"
                  )}
                  title={`Đã in phiếu lúc ${formatDateTime(o.labelPrintedAt)}`}
                >
                  <Printer className="size-3 shrink-0" />
                  {o.shippingStatus === "PROCESSED" ? "Đang đóng gói" : "Đã in phiếu"}
                </span>
              )}
              {/* Lưu vận đơn đã in (06/11/2026): hãng đã lấy kiện thì sàn không trả phiếu nữa —
                  đơn có bản lưu (gian bật công tắc, in chưa quá 60 ngày) in lại từ bản Hubsell giữ. */}
              <ReprintSavedLabelButton order={o} />
              {/* Video đóng hàng (16/11/2026): đơn đã có video → dòng nhỏ mở hồ sơ video. Chỉ hiện khi
                  tài khoản được mở tính năng; cờ đọc từ OrderVideoFlagsProvider bọc quanh bảng. */}
              <OrderVideoFlag orderId={o.id} />
              {/* Đơn đã sắp xếp vận chuyển mà chưa in — kho nhìn là biết còn
                  việc, khỏi phải mở bộ lọc con (anh Trung 04/09). Đơn đã quét đóng gói thì thôi
                  nhắc in (02/12/2026): kiện đã gói xong, nhãn Đã đóng gói ở trên là đủ. */}
              {!o.labelPrintedAt && !o.packingDoneAt && o.shippingStatus === "PROCESSED" && (
                <span
                  className={cn(
                    TEXT_SUB,
                    "mt-1 flex items-center justify-center gap-1 text-amber-600"
                  )}
                  title="Đã chuẩn bị hàng nhưng chưa in vận đơn"
                >
                  <Printer className="size-3 shrink-0" />
                  Chưa in phiếu
                </span>
              )}
              {/* Tự chuẩn bị hàng (04/11/2026): máy đã thử và bị sàn từ chối — người làm tay,
                  lý do ở tooltip. Chỉ còn ý nghĩa khi đơn vẫn Chờ xử lý. */}
              {o.shippingStatus === "PENDING" && o.autoArrangeBlockedReason && (
                <span
                  className={cn(TEXT_SUB, "mt-1 flex items-center justify-center gap-1 font-medium text-amber-700")}
                  title={`Máy không tự chuẩn bị được đơn này${o.autoArrangeBlockedAt ? ` (${formatDateTime(o.autoArrangeBlockedAt)})` : ""}:\n• ${o.autoArrangeBlockedReason}\nShop bấm Chuẩn bị hàng để làm tay.`}
                >
                  <AlertTriangle className="size-3 shrink-0" />
                  Máy không tự chuẩn bị được
                </span>
              )}
              {/* Khách xin hủy, sàn chờ shop quyết — trạng thái vận chuyển giữ nguyên,
                  đặt cuối ô vì là VIỆC CẦN LÀM (sau dòng in phiếu là dữ kiện) */}
              <CancelRequestLabel order={o} />
              {/* Tình trạng hàng hoàn — chỉ hiện khi đơn có hoàn */}
              {o.returnStatus !== "NONE" && RETURN_META[o.returnStatus] && (
                <span
                  className={cn(
                    "mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
                    RETURN_META[o.returnStatus].className
                  )}
                  title={o.returnNote ?? undefined}
                >
                  {RETURN_META[o.returnStatus].label}
                </span>
              )}
              {/* Khách giữ hàng, sàn chỉ trả lại tiền — không có kiện nào về (15/12/2026) */}
              {o.returnStatus === "NONE" && o.returnSolution === "REFUND_ONLY" && (
                <span className="mt-1 inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
                  Chỉ hoàn tiền
                </span>
              )}
              {/* Shopee báo tiền hoàn ít hơn mức tối đa (hoàn tiền một phần) — nhãn thêm, sàn đóng dấu (18/12/2026).
                  Xuống DÒNG RIÊNG: đứng cùng hàng với hai nhãn trên thì cột Trạng thái nở thêm ~90 px (đo 1440). */}
              {o.returnRefundAdjusted === true && (
                <span className="mt-1 block">
                  <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                    Hoàn 1 phần
                  </span>
                </span>
              )}
            </>
          );
        },
      },
      {
        id: "actions",
        size: 130,
        meta: { label: "Thao tác", align: "center" },
        header: "Thao tác",
        cell: ({ row }) =>
          row.original.cancelRequestedAt ? (
            // Khách xin hủy: MỘT nút thay nút Cập nhật — mở hộp có cả hai lựa chọn.
            <Button
              size="sm"
              className="bg-rose-600 hover:bg-rose-700"
              onClick={() => setDeciding(row.original)}
            >
              <AlertTriangle className="size-3.5" />
              Trả lời sàn
            </Button>
          ) : row.original.channel.isPos ? (
            // Hóa đơn Bán tại quầy: tiền và tồn đi theo sổ của quầy → xem / hủy ở Lịch sử hóa đơn, không sửa tay ở đây.
            <Link
              href="/pos/sales"
              className="text-sm font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900"
              title="Hóa đơn bán tại quầy — xem, in lại hoặc hủy ở Lịch sử hóa đơn"
            >
              Xem ở quầy
            </Link>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={row.original.shippingStatus === "CANCELLED"}
              onClick={() => setEditing(row.original)}
            >
              <Pencil className="size-3.5" />
              Cập nhật
            </Button>
          ),
      },
    ],
    [canLinkOrders, openLinkForLine]
  );

  // Chế độ xem của bảng đóng gói CẢ bộ lọc trang — áp view là quay lại đúng
  // cảnh làm việc (tab + kênh + ĐVVC + loại đơn + từ khóa + cỡ trang).
  const viewExtras = {
    get: () => ({
      tab,
      printedFilter,
      returnFilter,
      cancelReqFilter,
      channelFilter,
      carrierFilter,
      orderTypeFilter,
      search,
      pageSize,
      sort,
    }),
    apply: (ex: Record<string, unknown>) => {
      if (typeof ex.tab === "string") setTab(ex.tab);
      if (typeof ex.printedFilter === "string")
        setPrintedFilter(ex.printedFilter as "" | "no" | "yes" | "packed");
      if (typeof ex.returnFilter === "string")
        setReturnFilter(ex.returnFilter as ReturnStatus | "");
      if (typeof ex.cancelReqFilter === "boolean") setCancelReqFilter(ex.cancelReqFilter);
      if (ex.channelFilter && typeof ex.channelFilter === "object")
        setChannelFilter(ex.channelFilter as ChannelFilterValue);
      if (typeof ex.carrierFilter === "string")
        setCarrierFilter(ex.carrierFilter);
      if (isOrderKindFilter(ex.orderTypeFilter)) setOrderTypeFilter(ex.orderTypeFilter);
      if (typeof ex.search === "string") setSearch(ex.search);
      if (typeof ex.pageSize === "number") setPageSize(ex.pageSize);
      if (isOrderSort(ex.sort)) setSort(ex.sort);
      setPage(1);
    },
  };

  function resetFilters() {
    setTab("all");
    setPrintedFilter("");
    setReturnFilter("");
    setCancelReqFilter(false);
    setChannelFilter(ALL_CHANNELS);
    setCarrierFilter("");
    setOrderTypeFilter("");
    setSearch("");
    setPage(1);
  }

  const isFiltering =
    cancelReqFilter ||
    Boolean(channelFilter.channelName) ||
    Boolean(carrierFilter) ||
    Boolean(orderTypeFilter) ||
    Boolean(search.trim());

  async function handleExport() {
    setExporting(true);
    try {
      const count = await exportAllOrders({
        shippingStatus: statusFilter || undefined,
        channel: channelFilter,
      });
      if (count === 0) {
        toast.info("Không có đơn hàng nào (theo bộ lọc) để xuất");
      } else {
        toast.success(`Đã xuất ${count} đơn hàng ra file Excel`);
      }
    } catch {
      toast.error("Không xuất được file Excel");
    } finally {
      setExporting(false);
    }
  }

  // TỰ CHUẨN BỊ HÀNG (05/11/2026, anh Trung chuyển từ trang Kênh bán về đây): nút trên hàng công cụ
  // của bảng, mở hộp bật / tắt từng gian. Chỉ chủ shop (API requireAdmin); chỉ ở tab Tất cả và Chờ xử
  // lý — máy chỉ đụng đơn Chờ xử lý, các tab sau không liên quan.
  const autoArrangeAction =
    isShopOwner && (tab === "all" || tab === "pending") ? <AutoArrangeButton /> : null;
  // LƯU VẬN ĐƠN ĐÃ IN (06/11/2026, docs/LUU-VAN-DON-DA-IN.md): công tắc theo gian, cùng kiểu nút + hộp
  // với Tự chuẩn bị hàng. Nút tự ẩn khi shop chưa được mở tính năng (LabelArchiveButton trả null).
  // THIẾT LẬP PHIẾU IN: lối vào thẳng trang /orders/print-template, đứng trước "Lưu vận đơn". Chỉ là liên kết —
  // không gọi API lúc tải trang.
  const toolbarActions = isShopOwner ? (
    <>
      <Link
        href="/orders/print-template"
        className={buttonVariants({ variant: "outline", size: "sm" })}
        title="Chọn thông tin in thêm lên vận đơn của sàn"
      >
        <SlidersHorizontal className="size-4" />
        Thiết lập phiếu in
      </Link>
      <LabelArchiveButton />
      {autoArrangeAction}
    </>
  ) : null;

  return (
    <AppShell>
      {/* Chừa chỗ dưới đáy để thanh xử lý hàng loạt không che mất dòng cuối bảng */}
      <div className="space-y-5 pb-28">
        {/* ===== DẢI ĐẦU TRANG: mô tả + xuất Excel + TAB THEO VÒNG ĐỜI ĐƠN ===== */}
        <PageHeaderBand>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">
              Gom đơn từ tất cả các sàn về một chỗ để lọc, duyệt và in phiếu
              hàng loạt.
            </p>
            <Button variant="outline" onClick={handleExport} disabled={exporting}>
              {exporting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              Xuất Excel Đơn Hàng
            </Button>
          </div>
          <PageTabs
            ariaLabel="Lọc theo trạng thái đơn hàng"
            className="mt-2 border-b-0"
            tabs={TABS.map((t) => ({
              key: t.key,
              label: t.label,
              count: counts[t.countKey],
            }))}
            value={tab}
            onChange={(key) => {
              setTab(key);
              setPrintedFilter(""); // rời tab Đã xử lý thì bỏ lọc con
              setReturnFilter("");
              setPage(1);
            }}
          />
        </PageHeaderBand>

        {/* ===== BỘ LỌC CON — chỉ có nghĩa trong tab "Đã xử lý" =====
            Đây là chốt chặn in trùng: nhân viên lọc "Chưa in" để gom in một
            lượt, đơn nào đã in tự rơi sang nhóm kia nên người sau không in lại. */}
        {tab === "processed" && (
          <div className="flex flex-wrap items-center gap-2">
            {PRINTED_FILTERS.map((f) => {
              const active = printedFilter === f.key;
              const count = f.countKey ? counts[f.countKey] : counts.PROCESSED;
              return (
                <button
                  key={f.key || "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPrintedFilter(f.key);
                    setPage(1);
                  }}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {f.label}
                  {count !== undefined && (
                    <span className="tabular-nums opacity-70">{formatNumber(count)}</span>
                  )}
                </button>
              );
            })}
            {/* Hai nút đi thành một cụm: màn hẹp thì cùng xuống dòng, vẫn bám mép phải.
                CHỈ chip Đang đóng gói có cụm này (anh chốt 05/11/2026): bốc hàng và quét
                kiện là việc của đúng nhóm đơn đã in phiếu, chưa gói. Chip Tất cả / Chưa in
                phiếu chưa tới bước đó, chip Đã đóng gói thì đã xong (chốt 04/11). */}
            {printedFilter === "yes" && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {/* Mở popup Phiếu nhặt hàng (tên cũ: Thống kê bốc hàng, anh đổi 05/11/2026): cộng số lượng theo
                    SKU / sản phẩm của đúng bộ lọc đang xem. NÚT vẫn ghi "Thống kê" — anh chốt 05/11: khách
                    đã quen bấm chữ này, chỉ đổi tên bên trong popup và tờ in. */}
                <button
                  type="button"
                  onClick={() => setPickSummaryOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                  title="Xem cần lấy bao nhiêu sản phẩm, SKU cho các đơn đang lọc"
                >
                  <ClipboardList className="size-4" />
                  Thống kê
                </button>
                {/* Màn quét kiện đã gói + in biên bản bàn giao — trang riêng vì là
                    việc đứng quét liên tục bằng điện thoại / máy quét */}
                <Link
                  href="/orders/packing"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50"
                  title="Quét lại kiện đã gói để đánh dấu Đã đóng gói (chặn đơn hủy) và in biên bản bàn giao cho ship"
                >
                  <ScanLine className="size-4" />
                  Quét đóng gói · Biên bản bàn giao
                </Link>
              </div>
            )}
          </div>
        )}

        {/* ===== TAB HỦY / HOÀN: quét mã nhận hàng hoàn về kho ===== */}
        {tab === "cancelled" && (
          <Card className="shadow-sm">
            <CardContent className="space-y-4 py-1">
              {/* Hành động vật lý (quét mã, nhận hàng, cộng kho) đã dồn hết về
                  phân hệ Kho để nhân viên chỉ thao tác một nơi. Ở đây chỉ theo
                  dõi luồng đi của đơn. */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p>Cần nhận hàng hoàn về kho?</p>
                  <p className={cn(TEXT_SUB, "mt-0.5")}>
                    Việc quét mã và cộng lại tồn kho nằm ở trang Đối soát đơn
                    hoàn thuộc phân hệ Quản lý Kho.
                  </p>
                </div>
                <Link
                  href="/warehouse/returns"
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <ScanLine className="size-4" />
                  Mở trang Đối soát đơn hoàn
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                {(
                  [
                    { key: "", label: "Tất cả đơn hủy/hoàn" },
                    { key: "AWAITING", label: "Chờ hàng về" },
                    { key: "RECEIVED", label: "Đã nhận · chờ nhập kho" },
                    { key: "RECEIVED_INTACT", label: "Đã nhập kho" },
                    { key: "DAMAGED", label: "Chờ khiếu nại sàn" },
                  ] as const
                ).map((f) => {
                  const active = returnFilter === f.key;
                  return (
                    <button
                      key={f.key || "all"}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setReturnFilter(f.key as ReturnStatus | "");
                        setPage(1);
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* ===== KHÁCH XIN HỦY — dải nhắc + bộ lọc nhanh (23/10/2026). Chỉ hiện
            khi có đơn đang chờ hoặc đang bật lọc; sàn tự hủy nếu shop im lặng. */}
        {((counts.CANCEL_REQUESTED ?? 0) > 0 || cancelReqFilter) && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5 text-sm",
              "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            )}
          >
            <AlertTriangle className="size-4 shrink-0" />
            <p className="flex-1">
              <b>{formatNumber(counts.CANCEL_REQUESTED ?? 0)} đơn</b> khách đang xin hủy, sàn chờ shop
              trả lời — không trả lời thì sàn tự hủy (TikTok sau 48 giờ).
            </p>
            <button
              type="button"
              aria-pressed={cancelReqFilter}
              onClick={() => {
                setCancelReqFilter((v) => !v);
                setPage(1);
              }}
              className={cn(
                "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                cancelReqFilter
                  ? "border-rose-600 bg-rose-600 text-white"
                  : "border-rose-300 bg-background text-rose-700 hover:bg-rose-100"
              )}
            >
              {cancelReqFilter ? "Đang lọc · bỏ lọc" : "Chỉ xem đơn xin hủy"}
            </button>
          </div>
        )}

        {/* ===== TÌM KIẾM + BỘ LỌC (khối riêng, tách lớp với bảng) ===== */}
        <Card className="shadow-sm">
          <CardContent className="flex flex-wrap items-center gap-3 py-1">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9 pr-9"
              placeholder="Tìm mã đơn, tên khách, số điện thoại hoặc mã vận đơn…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Xoá từ khoá"
                className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          <ChannelFilter
            value={channelFilter}
            onChange={(v) => {
              setPage(1);
              setChannelFilter(v);
            }}
          />

          <CarrierFilter
            value={carrierFilter}
            counts={ordersQ.data?.carrierCounts}
            onChange={(v) => {
              setPage(1);
              setCarrierFilter(v);
            }}
          />

          <NativeSelect
            // w-auto như ô hãng vận chuyển: tự đo option dài nhất, nhường chỗ cho ô Sắp xếp ở màn 1440.
            className="w-auto shrink-0"
            aria-label="Lọc theo loại đơn hàng"
            value={orderTypeFilter}
            onChange={(e) => {
              setPage(1);
              setOrderTypeFilter(e.target.value as OrderKindFilter);
            }}
          >
            {ORDER_KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>

          {isFiltering && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <X className="size-4" />
              Xoá bộ lọc
            </Button>
          )}

          {/* Ô sắp xếp đi liền số đơn thành MỘT cụm: màn hẹp thì cả cụm xuống dòng, không để riêng chữ
              "N đơn" rơi xuống một mình. Đứng sau "Xoá bộ lọc" vì sắp xếp không phải bộ lọc (nút đó không
              đặt lại nó). Sắp xếp = thứ tự phiếu in ra; chỉ hiện ở hai tab chuẩn bị hàng / in phiếu. */}
          <div className="flex shrink-0 items-center gap-3">
            {SORTABLE_TABS.includes(tab) && (
              <NativeSelect
                className="w-auto shrink-0"
                aria-label="Sắp xếp đơn hàng"
                title="Phiếu in ra theo đúng thứ tự này. Theo SKU: đơn giống nhau (cùng SKU, cùng số lượng) đứng liền nhau."
                value={sort}
                onChange={(e) => changeSort(e.target.value as OrderSort)}
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            )}
            <p className="text-sm text-muted-foreground">
              {/* Lượt tải hỏng thì không ghi "0 đơn" — chưa biết có bao nhiêu. */}
              {ordersQ.error && items.length === 0 ? "—" : `${formatNumber(total)} đơn`}
            </p>
          </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardContent className="p-0">
            {/* Lần đầu mới hiện chữ "đang tải"; đổi tab/lọc thì giữ bảng và làm mờ */}
            {loading && items.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Đang tải dữ liệu…
              </p>
            ) : items.length === 0 ? (
              <>
                {/* Tab Chờ xử lý trống là chuyện thường khi máy đã chuẩn bị hết — nút vẫn phải còn
                    để tắt được, nên vẽ lại đúng hàng công cụ của bảng. */}
                {toolbarActions && (
                  <div className="flex justify-end gap-2 border-b border-slate-200/70 px-3 py-2 empty:hidden">
                    {toolbarActions}
                  </div>
                )}
                {/* Lượt tải hỏng thì không được nói "chưa có đơn": đơn vẫn còn, chỉ là chưa tải được. */}
                {ordersQ.error ? (
                  <LoadError message={ordersQ.error} onRetry={() => void ordersQ.refetch()} retrying={loading} />
                ) : (
                  <div className="py-12 text-center text-sm text-muted-foreground">
                    <PackageOpen className="mx-auto mb-2 size-8" />
                    {isFiltering
                      ? "Không có đơn hàng nào khớp bộ lọc."
                      : "Chưa có đơn hàng nào ở trạng thái này."}
                  </div>
                )}
              </>
            ) : (
              <Refreshing active={loading}>
                {/* Bảng chuẩn ERP (Tầng 2): menu Cột (ẩn/hiện + ghim trái),
                    Chế độ xem lưu cột + bộ lọc, checkbox chọn dòng tích hợp */}
                {/* Một lượt hỏi "đơn nào trên trang này có video" cho cả bảng — tài khoản chưa mở
                    Video đóng hàng thì provider không gọi gì. */}
                <OrderVideoFlagsProvider orderIds={orderIdsOnPage}>
                <DataTable
                  tableId="orders"
                  columns={orderColumns}
                  data={items}
                  getRowId={(o) => o.id}
                  // Khách xin hủy: tô nhẹ cả dòng + vạch đỏ mép trái — nhìn lướt là thấy, ở mọi tab
                  rowClassName={(o) =>
                    o.cancelRequestedAt
                      ? "bg-rose-50/70 shadow-[inset_3px_0_0_0_theme(colors.rose.500)] hover:bg-rose-50 dark:bg-rose-950/25 dark:hover:bg-rose-950/40"
                      : undefined
                  }
                  selection={{ selectedIds, onChange: setSelectedIds }}
                  viewExtras={viewExtras}
                  toolbar={`${formatNumber(total)} đơn khớp bộ lọc`}
                  toolbarActions={toolbarActions}
                />
                </OrderVideoFlagsProvider>
              </Refreshing>
            )}
          </CardContent>
        </Card>

        {/* Phân trang — luôn hiện để chủ shop đổi được số đơn/trang kể cả khi
            đang chỉ có một trang dữ liệu */}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Hiển thị</span>
              <NativeSelect
                className="w-20"
                aria-label="Số đơn mỗi trang"
                value={String(pageSize)}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1); // đổi cỡ trang thì về trang 1, tránh rơi vào trang trống
                }}
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-sm text-muted-foreground">
                đơn/trang · trang {page}/{Math.max(1, pageCount)}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="size-4" />
                Trang trước
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pageCount || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Trang sau
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Hubsell · Trung tâm Xử lý Đơn hàng Tập trung
        </p>
      </div>

      <BulkActionBar
        selected={selectedOrders}
        onClear={() => setSelectedIds(new Set())}
        onDone={load}
      />

      {editing && (
        <UpdateStatusDialog
          order={editing}
          open={true}
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          onDone={load}
        />
      )}
      <CancelDecideDialog
        order={deciding}
        onOpenChange={(o) => {
          if (!o) setDeciding(null);
        }}
        onDone={load}
      />
      {pickSummaryOpen && (
        <PickSummaryDialog
          onClose={() => setPickSummaryOpen(false)}
          scopeLabel={PRINTED_FILTER_LABEL[printedFilter]}
          params={{
            shippingStatus: statusFilter || undefined,
            channel: channelFilter,
            carrier: carrierFilter || undefined,
            search: debouncedSearch || undefined,
            printed: printedFilter || undefined,
            ...orderKindParams(orderTypeFilter),
            cancelRequested: cancelReqFilter || undefined,
          }}
        />
      )}
      <LinkDrawer
        open={linkGroup !== null}
        onOpenChange={(o) => {
          if (!o) setLinkGroup(null);
        }}
        group={linkGroup}
        source="order"
        onDone={() => void invalidate(["orders"], ["channel-products"], ["products"])}
      />
    </AppShell>
  );
}
