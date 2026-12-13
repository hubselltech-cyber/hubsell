"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Loader2, PackageCheck, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  PrintOptionsFields,
  readPrintOptions,
  type PrintOptions,
} from "@/components/orders/print-options";
import {
  ApiError,
  bulkConfirmOrders,
  fetchLabelReadiness,
  fetchShippingOptions,
  getStoredUser,
  markOrdersPrinted,
  type ChannelName,
  type BulkConfirmResult,
  type ExcludedOrder,
  type FulfillChoice,
  type Order,
  type ShippingOptionGroup,
} from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber } from "@/lib/format";
import {
  flushPendingMarks,
  loadPendingMarks,
  markPrintedReliably,
  pendingMarkKey,
  type MarkDeps,
  type MarkResult,
} from "@/lib/mark-printed";
import { printPdfBlob } from "@/lib/print-labels";
import { fetchOrderLabelsPdfChunked } from "@/lib/print-labels-chunked";
import { annotateNotices } from "@/lib/print-template";
import { cn } from "@/lib/utils";

/**
 * HỘP THOẠI "CHUẨN BỊ HÀNG" — sắp xếp vận chuyển THẬT trên sàn (04/09)
 *
 * Mô phỏng đúng thao tác seller đang làm trên Seller Center nhưng gộp nhiều
 * gian một lần: mỗi gian một khối chọn "shipper tới lấy" / "tự mang bưu cục"
 * + địa chỉ + khung giờ (Shopee); Lazada sàn tự sắp theo cài đặt gian nên chỉ
 * hiện ghi chú. Lựa chọn lần trước của gian được backend điền sẵn → lần sau
 * chỉ cần bấm một nút.
 *
 * 20/11 — CHUẨN BỊ XONG KHÔNG TỰ IN NỮA (khách phản hồi, anh Trung chuyển):
 * sàn trả lời xong thì hộp thoại sang MÀN KẾT QUẢ — sàn nhận bao nhiêu đơn, đơn
 * bị từ chối kèm lý do — với hai nút "In N đơn" / "Đóng". Bấm In mới đợi vận
 * đơn + mở hộp in; bấm Đóng thì đơn ở "Đã xử lý · Chưa in phiếu", in sau bằng
 * bộ lọc Chưa in. Công tắc "In ngay sau khi sàn xác nhận" đã BỎ (trước đó mặc
 * định bật nên vừa chuẩn bị xong là nhảy sang in). Cùng khuôn với app mobile
 * (docs/MOBILE-CHUAN-BI-HANG-IN-PHIEU.md: chọn → đang chạy → kết quả có nút In).
 *
 * 14/10 — CHẠY NỀN + THEO MẺ: bấm Chuẩn bị, máy chủ trả batchId ngay rồi gọi
 * sàn theo mẻ (Shopee mass_ship_order 50 kiện/lần, TikTok Batch Ship); nút hiện
 * "Sàn đã sắp xếp x/y…" theo tiến độ hỏi mỗi 1,5s (lib/api bulkConfirmOrders).
 * Mẻ 58 đơn hồi 09/09 bị cắt request giữa chừng nay không còn.
 *
 * 05/09 — ĐỢI SÀN CẤP VẬN ĐƠN rồi mới in: Shopee nhận ship_order xong nhưng
 * cấp tracking_number trễ vài giây tới vài chục giây. Trước đây xin PDF ngay
 * nên đơn chưa có mã bị rơi khỏi file (chuẩn bị 4 đơn, in ra 1). Nay sau khi
 * bấm In, hộp thoại hỏi /bulk/label-readiness mỗi 2,5s, hiện "đã cấp x/y",
 * đủ rồi mới xin PDF MỘT lần; quá 45s vẫn thiếu thì in phần có, đơn thiếu ở
 * nguyên "Chưa in phiếu" kèm thông báo rõ để in lại sau.
 */

/** Dựng lựa chọn ban đầu cho một gian từ mặc định đã lưu + danh sách sàn trả. */
function initialChoice(g: ShippingOptionGroup): FulfillChoice {
  const method =
    g.defaults?.method && g.methods.includes(g.defaults.method)
      ? g.defaults.method
      : (g.methods[0] ?? "PICKUP");
  const addr =
    g.pickupAddresses.find((a) => a.id === g.defaults?.addressId) ??
    g.pickupAddresses.find((a) => a.isDefault) ??
    g.pickupAddresses[0];
  const branch =
    g.dropoffBranches.find((b) => b.id === g.defaults?.branchId) ?? g.dropoffBranches[0];
  return {
    method,
    addressId: addr?.id,
    pickupTimeId: addr?.timeSlots[0]?.id,
    branchId: branch?.id,
  };
}

/** Mã 409 của /bulk/confirm khi không còn đơn nào gọi sàn được (backend confirm-skip.ts). */
const NO_READY_ORDERS_CODE = "NO_READY_ORDERS";

/**
 * Câu báo lỗi cho người dùng: ApiError đã là tiếng người; lỗi JS khác (mã web
 * hỏng) in nguyên văn để tra soát thay vì đổ oan cho kết nối máy chủ.
 */
function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return `Lỗi ngoài dự kiến: ${err.message}`;
  return "Không kết nối được máy chủ";
}

export function ArrangeShipmentDialog({
  open,
  onOpenChange,
  orders,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Đơn Chờ xử lý đang được chọn. */
  orders: Order[];
  /** Gọi sau khi xong (để bảng tải lại + bỏ chọn). */
  onDone: () => void;
}) {
  const [loading, setLoading] = React.useState(false);
  const [groups, setGroups] = React.useState<ShippingOptionGroup[]>([]);
  /** Đơn khách chưa thanh toán bị loại trước khi hỏi sàn (09/09) — báo thẳng, không tách tab. */
  const [excluded, setExcluded] = React.useState<ExcludedOrder[]>([]);
  const [choices, setChoices] = React.useState<Record<string, FulfillChoice>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"confirm" | "wait" | "print" | null>(null);
  const [waitProgress, setWaitProgress] = React.useState<{ ready: number; total: number } | null>(null);
  /** Tiến độ lượt chạy nền "đã sắp xếp x/y" (14/10) — null khi chưa bắt đầu. */
  const [confirmProgress, setConfirmProgress] = React.useState<{ done: number; total: number } | null>(null);
  /** Mẻ > 100 đơn lấy phiếu theo từng phần (27/11) — "đã lấy x/y"; null = mẻ nhỏ, một request. */
  const [printProgress, setPrintProgress] = React.useState<{ done: number; total: number } | null>(null);
  /** Kết quả sàn trả về — khác null = hộp thoại đang ở MÀN KẾT QUẢ (In / Đóng). */
  const [result, setResult] = React.useState<BulkConfirmResult | null>(null);
  /** Lỗi của lượt bấm In gần nhất — hiện ngay trong màn kết quả để bấm In lại. */
  const [printError, setPrintError] = React.useState<string | null>(null);
  const [printOpts, setPrintOpts] = React.useState<PrintOptions>({ labels: true, pickList: false });

  const orderIds = React.useMemo(() => orders.map((o) => o.id), [orders]);
  // Đóng tab/tải lại trang giữa lượt chạy nền: máy chủ vẫn chạy tiếp (kết quả
  // đọc lại ở bảng đơn), nhưng hỏi để người dùng không tưởng việc bị hủy.
  React.useEffect(() => {
    if (!open || !busy) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [open, busy]);

  React.useEffect(() => {
    if (!open) return;
    setResult(null);
    setPrintError(null);
    setPrintOpts(readPrintOptions());
    let cancelled = false;
    setLoading(true);
    setError(null);
    setGroups([]);
    setExcluded([]);
    fetchShippingOptions(orderIds)
      .then((res) => {
        if (cancelled) return;
        setGroups(res.groups);
        setExcluded(res.excluded ?? []);
        const init: Record<string, FulfillChoice> = {};
        for (const g of res.groups) {
          if (g.mode === "PLATFORM" && g.methods.length > 0) init[g.channelId] = initialChoice(g);
        }
        setChoices(init);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Không hỏi được sàn");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const runnable = groups.filter((g) => g.mode === "PLATFORM" || g.mode === "INTERNAL");
  const runnableCount = runnable.reduce((s, g) => s + g.orderCount, 0);
  const blockedCount = groups
    .filter((g) => g.mode !== "PLATFORM" && g.mode !== "INTERNAL")
    .reduce((s, g) => s + g.orderCount, 0);

  function setChoice(channelId: string, patch: Partial<FulfillChoice>) {
    setChoices((prev) => ({ ...prev, [channelId]: { ...prev[channelId], ...patch } }));
  }

  async function handleConfirm() {
    setBusy("confirm");
    try {
      // Chỉ gửi đơn của các gian chạy được — gian lỗi/giữ chỗ bỏ ngoài
      const runnableIds = new Set(runnable.map((g) => g.channelId));
      const ids = orders.filter((o) => runnableIds.has(o.channelId)).map((o) => o.id);
      // Chạy nền trên máy chủ (Shopee mass_ship_order / TikTok Batch Ship), hộp
      // thoại chỉ hỏi tiến độ — mẻ 200 đơn không còn bị cắt request giữa chừng.
      const res = await bulkConfirmOrders(
        ids,
        choices,
        (done, total) => setConfirmProgress({ done, total }),
        // Bấm lại khi lượt trước còn chạy: máy chủ không tạo lượt mới (15/10),
        // hộp thoại chỉ báo rồi theo dõi tiếp lượt đó như thường.
        () => toast.info("Lượt trước vẫn đang chạy — đang theo dõi tiếp", { duration: 6000 })
      );

      // Sàn trả lời xong → sang MÀN KẾT QUẢ, KHÔNG tự in (20/11). Bảng tải lại
      // NGAY ở nền: đơn sàn nhận rời Chờ xử lý, hiện "Chưa in phiếu" — người
      // dùng có đóng tab giữa chừng thì danh sách phía sau vẫn đúng. Lựa chọn
      // trên bảng bị bỏ theo; màn kết quả giữ id đơn riêng (res.confirmedIds).
      // Giữ thứ tự bảng lúc bấm cho lượt in sau đó (01/12/2026): máy chủ trả confirmedIds theo từng
      // gian, còn người dùng đã xếp bảng (cũ nhất trước / theo SKU) để phiếu ra đúng thứ tự nhặt hàng.
      const position = new Map(ids.map((id, i) => [id, i]));
      const at = (id: string) => position.get(id) ?? Number.MAX_SAFE_INTEGER;
      setResult({ ...res, confirmedIds: [...res.confirmedIds].sort((a, b) => at(a) - at(b)) });
      onDone();
    } catch (err) {
      // Không còn đơn nào ở Chờ xử lý (thường là bấm lần 2 sau khi sàn đã nhận ở
      // lượt trước): câu 409 đã nói rõ; đóng hộp thoại + tải lại bảng để người
      // dùng thấy đúng trạng thái thay vì bấm tiếp trên danh sách cũ.
      if (err instanceof ApiError && err.code === NO_READY_ORDERS_CODE) {
        toast.warning(err.message, { duration: 10_000 });
        onOpenChange(false);
        onDone();
        return;
      }
      console.error("[arrange-shipment] chuẩn bị hàng lỗi:", err);
      toast.error(describeError(err));
    } finally {
      setBusy(null);
      setConfirmProgress(null);
    }
  }

  /**
   * Nút "In N đơn" ở màn kết quả. Lỗi ở bước in (mạng, pop-up bị chặn, sàn chưa
   * dựng xong vận đơn…) chỉ là "chưa in được": hiện ngay trong hộp để bấm In
   * lại, KHÔNG báo như chuẩn bị hỏng — sàn đã nhận đơn rồi (bài học 15/10).
   */
  async function handlePrint() {
    if (!result || result.confirmedIds.length === 0) return;
    setPrintError(null);
    try {
      if (printOpts.labels) {
        setBusy("wait");
        await waitForLabelsReady(result.confirmedIds, setWaitProgress);
      }
      setBusy("print");
      const opened = await printLabels(result.confirmedIds, printOpts, setPrintProgress, onDone);
      // Pop-up bị chặn: printLabels đã báo; giữ hộp thoại để cho phép rồi bấm lại.
      if (!opened) return;
      onOpenChange(false);
      onDone(); // tải lại để nhãn "Đã in" hiện ngay
    } catch (err) {
      console.error("[arrange-shipment] in sau khi chuẩn bị lỗi:", err);
      setPrintError(describeError(err));
    } finally {
      setBusy(null);
      setWaitProgress(null);
      setPrintProgress(null);
    }
  }

  const busyLabel =
    busy === "confirm" && confirmProgress
      ? `Sàn đã sắp xếp ${formatNumber(confirmProgress.done)}/${formatNumber(confirmProgress.total)}…`
      : busy === "wait"
      ? waitProgress
        ? `Sàn đã cấp vận đơn ${formatNumber(waitProgress.ready)}/${formatNumber(waitProgress.total)}…`
        : "Đang chờ sàn cấp vận đơn…"
      : busy === "print"
        ? printProgress
          ? `Đang lấy vận đơn ${formatNumber(printProgress.done)}/${formatNumber(printProgress.total)}…`
          : "Đang lấy vận đơn…"
        : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      {/* Cột flex có trần chiều cao theo màn hình: vùng gian co giãn (min-h-0)
          nên tiêu đề và hai nút LUÔN nhìn thấy dù 20 gian hay laptop 1280×720;
          trước 09/09 hộp thoại cao hơn viewport, điện thoại 375×812 mất tiêu đề. */}
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] flex-col sm:max-w-lg">
        {result ? (
          <ResultStep
            result={result}
            printOpts={printOpts}
            onPrintOptsChange={setPrintOpts}
            printError={printError}
            busy={busy !== null}
            busyLabel={busyLabel}
            onPrint={handlePrint}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Chuẩn bị hàng · {formatNumber(orders.length)} đơn</DialogTitle>
              <DialogDescription>
                Hubsell sẽ báo sàn <b>sắp xếp vận chuyển</b> cho từng đơn (như bấm trên Seller
                Center). Sàn nhận rồi thì không hoàn tác được.
              </DialogDescription>
            </DialogHeader>

            {loading && (
              <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Đang hỏi sàn phương án vận chuyển…
              </div>
            )}
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <p>{error}</p>
              </div>
            )}

            {!loading && !error && (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                {groups.length === 0 && excluded.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    Không có đơn nào đang Chờ xử lý trong lựa chọn.
                  </p>
                )}
                {excluded.length > 0 && <UnpaidNotice excluded={excluded} />}
                {groups.map((g) => (
                  <GroupCard
                    key={g.channelId}
                    group={g}
                    choice={choices[g.channelId]}
                    onChange={(patch) => setChoice(g.channelId, patch)}
                  />
                ))}
              </div>
            )}

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
              {/* Điện thoại: ghi chú chiếm trọn một dòng trên hai nút, không bị ép thành 3 dòng */}
              <span className="basis-full text-xs text-muted-foreground sm:basis-auto sm:flex-1">
                {blockedCount + excluded.length > 0 &&
                  `${formatNumber(blockedCount + excluded.length)} đơn sẽ bỏ qua` +
                    (excluded.length > 0 ? ` (${formatNumber(excluded.length)} chưa thanh toán)` : " (xem ghi chú)")}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy !== null}>
                  Hủy
                </Button>
                <Button onClick={handleConfirm} disabled={busy !== null || loading || runnableCount === 0}>
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <PackageCheck className="size-4" />
                  )}
                  {busyLabel ?? `Chuẩn bị ${formatNumber(runnableCount)} đơn`}
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * MÀN KẾT QUẢ sau khi sàn trả lời (20/11): sàn nhận bao nhiêu đơn, đơn nào bị
 * từ chối / bỏ qua kèm lý do (liệt kê ĐỦ, vùng giữa tự cuộn), rồi hai nút
 * "In N đơn" / "Đóng". Không bấm In thì đơn ở "Chưa in phiếu".
 */
function ResultStep({
  result,
  printOpts,
  onPrintOptsChange,
  printError,
  busy,
  busyLabel,
  onPrint,
  onClose,
}: {
  result: BulkConfirmResult;
  printOpts: PrintOptions;
  onPrintOptsChange: (next: PrintOptions) => void;
  printError: string | null;
  busy: boolean;
  busyLabel: string | null;
  onPrint: () => void;
  onClose: () => void;
}) {
  const ok = result.confirmedIds.length;
  // Gom đơn bị bỏ qua theo lý do — "5 đơn: khách chưa thanh toán" dễ đọc hơn 5 dòng giống nhau
  const skippedByReason = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const sk of result.skipped) m.set(sk.reason, (m.get(sk.reason) ?? 0) + 1);
    return [...m.entries()].sort((x, y) => y[1] - x[1]);
  }, [result.skipped]);
  const notes = result.notes ?? [];
  const nothingTicked = !printOpts.labels && !printOpts.pickList;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 pr-8 leading-snug">
          {ok > 0 ? (
            <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle className="size-5 shrink-0 text-rose-600" />
          )}
          {ok > 0 ? `Sàn đã nhận ${formatNumber(ok)} đơn` : "Không chuẩn bị được đơn nào"}
        </DialogTitle>
        <DialogDescription>
          {ok > 0 ? (
            <>
              Bấm <b>In</b> để in ngay. Bấm <b>Đóng</b> nếu muốn in sau — đơn nằm ở tab Đã xử
              lý với nhãn <b>Chưa in phiếu</b>.
            </>
          ) : (
            "Các đơn vẫn ở Chờ xử lý. Xem lý do bên dưới rồi thử lại."
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {result.failed.length > 0 && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
            <p className="font-medium">
              {formatNumber(result.failed.length)} đơn sàn từ chối — vẫn ở Chờ xử lý
            </p>
            <ul className="mt-1.5 space-y-1 text-xs">
              {result.failed.map((f) => (
                <li key={f.orderCode} className="break-words">
                  <span className="font-medium tabular-nums">{f.orderCode}</span>: {f.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {skippedByReason.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-800">
            <p className="font-medium">Bỏ qua {formatNumber(result.skipped.length)} đơn</p>
            <ul className="mt-1.5 space-y-1 text-xs">
              {skippedByReason.map(([reason, count]) => (
                <li key={reason} className="break-words">
                  <span className="font-medium tabular-nums">{formatNumber(count)} đơn</span>: {reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {notes.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {notes.map((n) => (
              <li key={n.orderCode} className="break-words">
                <span className="font-medium tabular-nums">{n.orderCode}</span>: {n.note}
              </li>
            ))}
          </ul>
        )}
        {ok > 0 && (
          <PrintOptionsFields value={printOpts} onChange={onPrintOptsChange} disabled={busy} />
        )}
        {printError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 break-words">
              Chưa in được: {printError} — bấm In lại, hoặc Đóng rồi lọc “Chưa in phiếu” để in
              sau ít phút.
            </p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Đóng
        </Button>
        {ok > 0 && (
          <Button onClick={onPrint} disabled={busy || nothingTicked}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            {busyLabel ?? `In ${formatNumber(ok)} đơn`}
          </Button>
        )}
      </div>
    </>
  );
}

/** Từ số shop này trở lên thì gom một dòng thay vì liệt kê từng shop (anh Trung chốt 09/09). */
const UNPAID_SHOP_LIST_MAX = 5;

/**
 * Khối báo đơn KHÁCH CHƯA THANH TOÁN bị loại khỏi mẻ. Nằm ngay trên các gian,
 * cùng vùng seller đang nhìn. Ít shop: liệt kê từng shop kèm số đơn; nhiều
 * shop (≥ UNPAID_SHOP_LIST_MAX): một dòng tổng để hộp thoại không dài ra.
 */
function UnpaidNotice({ excluded }: { excluded: ExcludedOrder[] }) {
  const shops = React.useMemo(() => {
    const m = new Map<string, { shopName: string; channelName: ChannelName; count: number }>();
    for (const e of excluded) {
      const cur = m.get(e.channelId);
      if (cur) cur.count += 1;
      else m.set(e.channelId, { shopName: e.shopName, channelName: e.channelName, count: 1 });
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [excluded]);
  const many = shops.length >= UNPAID_SHOP_LIST_MAX;

  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-800">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {many
            ? `Có ${formatNumber(excluded.length)} đơn của ${formatNumber(shops.length)} shop khách chưa thanh toán — đã loại khỏi mẻ này`
            : `Loại ${formatNumber(excluded.length)} đơn chưa chuẩn bị vì khách chưa thanh toán`}
        </p>
        {!many && (
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {shops.map((s) => (
              <li
                key={`${s.channelName}-${s.shopName}`}
                // max-w-full + min-w-0 để tên shop dài bị cắt bằng "…" thay vì
                // tràn khỏi khung vàng (bắt được trên màn 375 với tên ~60 chữ)
                className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border border-amber-200 bg-background px-2 py-0.5 text-xs"
              >
                <span className={cn("shrink-0 rounded px-1 text-[10px]", CHANNEL_META[s.channelName].className)}>
                  {CHANNEL_META[s.channelName].label}
                </span>
                <span className="min-w-0 truncate text-foreground">{s.shopName}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">· {formatNumber(s.count)} đơn</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs text-amber-700">
          Sàn chỉ cho sắp xếp vận chuyển sau khi khách trả tiền — đơn tự chuẩn bị được khi sàn báo đã thanh toán.
        </p>
      </div>
    </div>
  );
}

/** Khối lựa chọn của một gian hàng. */
function GroupCard({
  group: g,
  choice,
  onChange,
}: {
  group: ShippingOptionGroup;
  choice?: FulfillChoice;
  onChange: (patch: Partial<FulfillChoice>) => void;
}) {
  const meta = CHANNEL_META[g.channelName];
  const address = g.pickupAddresses.find((a) => a.id === choice?.addressId);
  const tone =
    g.mode === "ERROR"
      ? "border-rose-200 bg-rose-50/60"
      : g.mode === "UNSUPPORTED"
        ? "border-amber-200 bg-amber-50/60"
        : "border-border";

  return (
    <div className={cn("rounded-lg border p-3", tone)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn("rounded-md border px-1.5 py-0.5 text-xs", meta.className)}>
            {meta.label}
          </span>
          {g.shopName}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatNumber(g.orderCount)} đơn
        </span>
      </div>

      {g.mode === "PLATFORM" && g.methods.length > 0 && choice && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            {g.methods.includes("PICKUP") && (
              <MethodPill
                active={choice.method === "PICKUP"}
                onClick={() => onChange({ method: "PICKUP" })}
                label="Shipper tới lấy"
              />
            )}
            {g.methods.includes("DROPOFF") && (
              <MethodPill
                active={choice.method === "DROPOFF"}
                onClick={() => onChange({ method: "DROPOFF" })}
                label="Tự mang ra bưu cục"
              />
            )}
          </div>
          {choice.method === "PICKUP" && g.pickupAddresses.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="text-xs text-muted-foreground">Địa chỉ lấy hàng</Label>
              <NativeSelect
                value={choice.addressId ?? ""}
                onChange={(e) => {
                  const next = g.pickupAddresses.find((a) => a.id === e.target.value);
                  onChange({ addressId: e.target.value, pickupTimeId: next?.timeSlots[0]?.id });
                }}
              >
                {g.pickupAddresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {choice.method === "PICKUP" && address && address.timeSlots.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="text-xs text-muted-foreground">Khung giờ lấy hàng</Label>
              <NativeSelect
                value={choice.pickupTimeId ?? ""}
                onChange={(e) => onChange({ pickupTimeId: e.target.value })}
              >
                {address.timeSlots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {choice.method === "PICKUP" && g.pickupAddresses.length === 0 && (
            <p className="text-xs text-rose-600">
              Gian chưa có địa chỉ lấy hàng trên sàn — thêm ở Seller Center rồi thử lại.
            </p>
          )}
          {choice.method === "DROPOFF" && g.dropoffBranches.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="text-xs text-muted-foreground">Bưu cục gửi</Label>
              <NativeSelect
                value={choice.branchId ?? ""}
                onChange={(e) => onChange({ branchId: e.target.value })}
              >
                {g.dropoffBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
      )}

      {g.note && (
        <p
          className={cn(
            "mt-2 text-xs",
            g.mode === "ERROR" ? "text-rose-700" : g.mode === "UNSUPPORTED" ? "text-amber-700" : "text-muted-foreground"
          )}
        >
          {g.note}
        </p>
      )}
    </div>
  );
}

function MethodPill({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      {label}
    </button>
  );
}

/** Hỏi sàn mỗi nhịp này tới khi mọi đơn có vận đơn. */
const READY_POLL_MS = 2500;
/** Hết kiên nhẫn sau ~45s — in phần đã có, phần thiếu báo rõ để in lại sau. */
const READY_MAX_MS = 45_000;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * ĐỢI sàn cấp vận đơn cho đủ các đơn vừa chuẩn bị (hoặc tới trần thời gian).
 * Trả về id còn thiếu sau khi hết kiên nhẫn (rỗng = đủ). Lỗi mạng ở một nhịp
 * không làm hỏng cả luồng — nhịp sau hỏi lại.
 */
export async function waitForLabelsReady(
  orderIds: string[],
  onProgress?: (p: { ready: number; total: number }) => void
): Promise<{ id: string; orderCode: string; reason?: string }[]> {
  const total = orderIds.length;
  const started = Date.now();
  let pending = orderIds;
  let lastWaiting: { id: string; orderCode: string; reason?: string }[] = [];
  onProgress?.({ ready: 0, total });
  for (;;) {
    try {
      const r = await fetchLabelReadiness(pending);
      lastWaiting = r.waiting;
      const waitingIds = new Set(r.waiting.map((w) => w.id));
      pending = pending.filter((id) => waitingIds.has(id));
      onProgress?.({ ready: total - pending.length, total });
      if (pending.length === 0) return [];
    } catch {
      // nhịp này lỗi (mạng/máy chủ) — giữ nguyên pending, thử lại nhịp sau
    }
    if (Date.now() - started >= READY_MAX_MS) break;
    await wait(READY_POLL_MS);
  }
  if (lastWaiting.length > 0) {
    const list = lastWaiting
      .slice(0, 3)
      .map((w) => w.orderCode)
      .join(", ");
    toast.warning(
      `${formatNumber(lastWaiting.length)} đơn sàn vẫn chưa cấp vận đơn (${list}${lastWaiting.length > 3 ? "…" : ""}) — ` +
        `đơn giữ nguyên "Chưa in phiếu", lọc Chưa in rồi bấm In sau ít phút.`,
      { duration: 10_000 }
    );
  }
  return lastWaiting;
}

/** Hàm gửi + chỗ nhớ thật của trình duyệt cho lib/mark-printed (ghi dấu đã in có thử lại + ghi bù). */
function browserMarkDeps(): MarkDeps {
  let storage: Storage | null = null;
  try {
    storage = typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    storage = null; // trình duyệt chặn localStorage
  }
  return {
    send: markOrdersPrinted,
    wait,
    now: () => Date.now(),
    storage,
    storageKey: pendingMarkKey(getStoredUser()?.id),
  };
}

/** Một cảnh báo "đã in, chưa ghi dấu" duy nhất trên màn — lượt ghi lại ngầm ghi được thì tự gỡ nó đi. */
const UNMARKED_TOAST_ID = "print-unmarked";

/**
 * Nhịp tự ghi lại ngầm khi trang Đơn hàng còn mở mà vẫn có đơn chờ ghi dấu. 30 giây là số TỰ CHỌN: đủ thưa để
 * máy chủ đang nghẽn không bị dội thêm (chỉ máy nào còn đơn chờ mới gửi), đủ dày để khách không phải bấm gì.
 */
export const PENDING_MARK_RETRY_MS = 30_000;

/** Đang có lệnh ghi dấu chạy dở → lượt ghi lại ngầm đứng ngoài, khỏi gửi trùng và báo trùng. */
let markInFlight = 0;
async function runMark<T>(fn: () => Promise<T>): Promise<T> {
  markInFlight++;
  try {
    return await fn();
  } finally {
    markInFlight--;
  }
}

/**
 * Đã mở hộp in mà CHƯA ghi được dấu đã in (13/12/2026): nói đúng chuyện đang xảy ra và giữ thông báo trên màn.
 * Khách KHÔNG phải làm gì: đơn nằm trong chỗ nhớ của máy, trang Đơn hàng tự ghi lại mỗi PENDING_MARK_RETRY_MS
 * (và lúc mở lại trang), ghi được thì thông báo này tự tắt. Nút chỉ để ai muốn ghi ngay.
 */
function warnUnmarked(result: MarkResult, onMarked?: () => void): void {
  console.warn("[in phiếu] chưa ghi được dấu đã in:", result.error);
  const n = result.failedIds.length;
  toast.error(
    `Phiếu đã mở để in, nhưng chưa ghi được dấu ĐÃ IN cho ${formatNumber(n)} đơn — các đơn này còn nằm ở "Chưa in phiếu". ` +
      `Đừng in lại: Hubsell đang tự ghi lại, xong sẽ báo.`,
    {
      id: UNMARKED_TOAST_ID,
      duration: Infinity,
      action: {
        label: "Ghi ngay",
        onClick: () => {
          void runMark(() => markPrintedReliably(result.failedIds, browserMarkDeps())).then((again) => {
            if (again.failedIds.length > 0) {
              warnUnmarked(again, onMarked);
              return;
            }
            toast.success(`Đã ghi dấu ĐÃ IN cho ${formatNumber(n)} đơn`);
            onMarked?.();
          });
        },
      },
    }
  );
}

/**
 * Ghi bù dấu đã in cho những đơn lượt in trước chưa ghi được (lệnh rớt giữa đường, đóng tab, F5). Trang Đơn hàng
 * gọi lúc mở và mỗi PENDING_MARK_RETRY_MS; không có gì chờ (hoặc đang có lệnh ghi dấu chạy dở) thì không gọi
 * máy chủ. Ghi hết thì gỡ cảnh báo đang treo. `pending` = số đơn đang chờ lúc gọi, `marked` = máy chủ ghi mới,
 * `failed` = còn lại chưa ghi được.
 */
export async function flushPendingPrintMarks(): Promise<{ pending: number; marked: number; failed: number }> {
  if (markInFlight > 0) return { pending: 0, marked: 0, failed: 0 };
  const deps = browserMarkDeps();
  const pending = loadPendingMarks(deps).length;
  if (pending === 0) return { pending: 0, marked: 0, failed: 0 };
  const r = await runMark(() => flushPendingMarks(deps));
  if (r.failedIds.length > 0) console.warn("[in phiếu] ghi bù dấu đã in chưa xong:", r.error);
  else toast.dismiss(UNMARKED_TOAST_ID);
  return { pending, marked: r.markedPrinted, failed: r.failedIds.length };
}

/**
 * Lấy PDF theo lựa chọn (vận đơn sàn / phiếu xuất hàng) rồi mở hộp thoại in.
 * Chỉ đánh dấu ĐÃ IN khi có in vận đơn và hộp thoại mở được; đơn sàn chưa cấp
 * vận đơn giữ nguyên "Chưa in" để kho không bỏ sót. Dùng chung cho hộp thoại
 * Chuẩn bị hàng và BulkBar. Trả false khi trình duyệt chặn cửa sổ in (chưa in
 * gì, chưa đánh dấu gì) để nơi gọi giữ nguyên màn cho người dùng bấm lại.
 *
 * Ghi dấu KHÔNG ném lỗi (13/12/2026, lib/mark-printed): lệnh rớt thì tự thử lại; vẫn không được thì hiện cảnh báo
 * "đã in, chưa ghi dấu" kèm nút Ghi ngay (máy cũng tự ghi lại ngầm) và hàm vẫn trả true — phiếu ĐÃ ra hộp in, nơi gọi phải tải lại bảng
 * chứ không được báo "không lấy được vận đơn".
 */
export async function printLabels(
  orderIds: string[],
  opts: PrintOptions,
  /** Mẻ > 100 đơn được lấy phiếu theo từng phần (27/11/2026) — báo số đơn đã lấy xong. */
  onProgress?: (p: { done: number; total: number }) => void,
  /** Gọi khi người dùng bấm Ghi ngay và ghi được — để nơi gọi tải lại bảng. */
  onMarkedLater?: () => void
): Promise<boolean> {
  const { blob, summary } = await fetchOrderLabelsPdfChunked(orderIds, opts, onProgress);
  const opened = printPdfBlob(blob);
  if (!opened) {
    toast.error("Trình duyệt đã chặn cửa sổ in. Hãy cho phép pop-up cho trang này rồi bấm In lại.");
    return false;
  }
  const failed = summary?.failed ?? [];
  if (opts.labels && failed.length > 0) {
    const list = failed
      .slice(0, 3)
      .map((f) => `${f.orderCode}: ${f.reason}`)
      .join("; ");
    toast.warning(
      `${failed.length} đơn chưa có vận đơn của sàn — ${list}${failed.length > 3 ? "…" : ""}`,
      { duration: 9000 }
    );
  }
  // Chú thích trên vận đơn: chỉ nói khi có chuyện (tờ kèm cho đơn dài, vận đơn không in được chú thích).
  if (opts.labels) {
    for (const notice of annotateNotices(summary)) toast.warning(notice, { duration: 9000 });
  }
  let markedPrinted = 0;
  let unmarked: MarkResult | null = null;
  if (opts.labels) {
    // Chỉ in phiếu xuất hàng thì KHÔNG tính là đã in vận đơn
    const failedIds = new Set(summary?.failedIds ?? []);
    const printable = orderIds.filter((id) => !failedIds.has(id));
    if (printable.length > 0) {
      const marked = await runMark(() => markPrintedReliably(printable, browserMarkDeps()));
      markedPrinted = marked.markedPrinted;
      if (marked.failedIds.length > 0) unmarked = marked;
    }
  }
  if (unmarked) {
    // Chỉ MỘT thông báo: câu "Đã mở … trang để in" màu xanh mà hiện kèm sẽ nằm đè lên cảnh báo này.
    warnUnmarked(unmarked, onMarkedLater);
    return true;
  }
  toast.success(
    `Đã mở ${formatNumber(summary?.pages ?? 0)} trang để in` +
      (summary && opts.labels ? ` · ${formatNumber(summary.labels)} vận đơn sàn` : "") +
      (markedPrinted > 0 ? ` · đánh dấu ĐÃ IN ${markedPrinted} đơn` : ""),
    { duration: 6000 }
  );
  return true;
}
