"use client";

import { useEffect, useMemo, useState } from "react";
import { Banknote, Plus, RefreshCw } from "lucide-react";

import { LoadError, StaleDataNotice } from "@/components/shared/load-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HintIcon } from "@/components/finance/hint-icon";
import {
  ApiError,
  createWithdrawal,
  fetchCashFlow,
  reconcileTiktokWallet,
  refreshCashFlow,
  type CashFlowRow,
  type ChannelName,
} from "@/lib/api";
import { hasCodAmount, hasCodPart, pendingCellTitle, pendingColumnTip } from "@/lib/cash-flow-pending";
import { CHANNEL_META } from "@/lib/channel-meta";
import { cn } from "@/lib/utils";

/** yyyy-mm-dd hôm nay theo giờ máy — mặc định cho ô ngày rút. */
function todayKey(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * BẢNG PHÂN BỔ DÒNG TIỀN THEO GIAN HÀNG (thiết kế lại 14/08 — chốt chủ shop)
 *
 * Mỗi cột trả lời "tiền đang ở đâu", KHÔNG mô phỏng:
 *   Tiền đang giao (nhãn từ 23/10/2026 — khách hiểu "đang giao" chứ không
 *   hiểu "chưa thanh toán"; mã vẫn gọi pendingIncome. SỐ SÀN TỰ CÔNG BỐ — tiền sàn sẽ trả cho mọi đơn đã bàn
 *   giao vận chuyển mà sàn chưa chi, gồm cả đang giao lẫn đã giao chờ chi;
 *   Lazada không có API thì tính từ đơn, Offline "—")
 *   → Số dư Ví sàn (SỐ THẬT từ API — sàn không có ví thì "—")
 *   → Về Ngân hàng 30 ngày (đối chiếu sổ bank theo tháng).
 * Tổng doanh thu DỰ KIẾN = 2 cột đầu — tiền còn nằm ngoài ngân hàng, sẽ về
 * tay chủ shop; tiền đã về bank là quá khứ đã cầm chắc, không thuộc "dự kiến".
 * 09/10/2026 (anh Trung chốt): hai cột cũ "đang giao" + "chờ đối soát" tính từ
 * đơn trong app bị phồng ảo (ANO chờ đối soát 399,8tr trong khi Seller Center
 * báo 16tr) → thay bằng số sàn.
 * Dòng được map ĐỘNG từ danh sách gian hàng API trả về (kết nối thêm gian là
 * tự có thêm dòng); hàng TỔNG CỘNG cộng dồn bằng reduce theo đúng các dòng
 * đang lọc. Cột tiền căn phải, cột chữ căn trái.
 */

/** Thứ tự sàn cố định để dropdown & bảng ổn định. */
const PLATFORM_ORDER: ChannelName[] = ["SHOPEE", "LAZADA", "TIKTOK", "OFFLINE"];

/**
 * Ô tiền: 0 vẫn hiển thị "0 ₫" nhưng LÀM MỜ (xám nhạt, opacity 50%) để bảng
 * thẳng hàng theo cột tiền mà không rối mắt; khác 0 hiển thị số bình thường.
 */
function Cash({ value, className }: { value: number; className?: string }) {
  if (!value)
    return <Money value={0} className={cn("text-slate-400 opacity-50", className)} />;
  return <Money value={value} className={className} />;
}

/** "cập nhật 14:05 14/08" cho tooltip số dư ví — null thì chuỗi rỗng. */
function syncedLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `cập nhật ${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

export function CashFlowTable() {
  const [rows, setRows] = useState<CashFlowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [platform, setPlatform] = useState<ChannelName | "">("");
  // Gian sync lỗi ở lần "Làm mới" (token hết hạn, sàn 36009003…) KHÔNG hiện
  // dưới bảng nữa (anh Trung bỏ 23/10/2026: dòng đỏ làm khách hoang mang, số
  // trên bảng vẫn là lần đồng bộ gần nhất). Lỗi vẫn ghi log phía server.

  // Form "xác nhận đã rút ví" (nhập tay cho kế toán)
  const [dialogOpen, setDialogOpen] = useState(false);
  const [wChannelId, setWChannelId] = useState("");
  const [wAmount, setWAmount] = useState(""); // chuỗi chữ số thô
  const [wDate, setWDate] = useState(todayKey());
  const [wNote, setWNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Form "Đối chiếu số dư" ví TikTok (23/10/2026): sổ giao dịch TikTok không có
  // số dư, app cộng dồn nên lệch phần lẻ khi rút chẵn → nhập số Seller Center
  // một lần, app giữ phần lệch từ đó.
  const [rcRow, setRcRow] = useState<CashFlowRow | null>(null);
  const [rcAmount, setRcAmount] = useState("");
  const [rcSubmitting, setRcSubmitting] = useState(false);
  const [rcError, setRcError] = useState<string | null>(null);

  function openReconcile(r: CashFlowRow) {
    setRcRow(r);
    setRcAmount(r.walletBalance != null && r.walletBalance > 0 ? String(Math.round(r.walletBalance)) : "");
    setRcError(null);
  }

  async function submitReconcile() {
    if (!rcRow) return;
    const bal = Number(rcAmount);
    if (!Number.isFinite(bal) || bal < 0) {
      setRcError("Nhập đúng số đang hiện trên Seller Center (số không âm)");
      return;
    }
    setRcSubmitting(true);
    setRcError(null);
    try {
      await reconcileTiktokWallet({ channelId: rcRow.channelId, platformBalance: bal });
      setRcRow(null);
      await load();
    } catch (err) {
      setRcError(err instanceof ApiError ? err.message : "Không lưu được số đối chiếu");
    } finally {
      setRcSubmitting(false);
    }
  }

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetchCashFlow();
      setRows(res.rows);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) setError(true);
    } finally {
      setLoading(false);
    }
  }

  /** "Làm mới" = kéo số dư ví/kỳ chi tiền MỚI NHẤT từ sàn rồi tải lại bảng — luôn kéo ĐỦ mọi gian. */
  async function refresh() {
    setLoading(true);
    try {
      await refreshCashFlow();
    } catch {
      // Sync sàn lỗi toàn phần vẫn tải lại bảng — số cũ trong DB vẫn dùng được.
    }
    await load();
  }

  useEffect(() => {
    load(); // hiện ngay số đã sync trong DB — không bắt người dùng chờ sàn
    // REAL-TIME (chốt chủ shop 14/08): mở bảng là kéo số dư ví/kỳ chi tiền mới
    // nhất từ sàn chạy NGẦM (không bật spinner), xong tự thay số trên bảng.
    // 04/12/2026: lượt tự động này gửi `auto` — gian vừa đồng bộ trong 10 phút thì
    // backend không gọi sàn lại (mở lại bảng liên tiếp); nút "Làm mới" vẫn kéo đủ.
    (async () => {
      try {
        await refreshCashFlow({ auto: true });
        const res = await fetchCashFlow();
        setRows(res.rows);
        // Lượt đọc ngầm này thành công thì gỡ luôn cờ lỗi của lượt đầu (trước đây cờ kẹt lại, che mất số vừa về).
        setError(false);
      } catch {
        // Sàn lỗi/chậm thì giữ nguyên số đã sync — cron giờ vẫn đuổi kịp.
      }
    })();
  }, []);

  // Các sàn THỰC SỰ có trong dữ liệu → dropdown động, không hardcode.
  const platformsPresent = useMemo(
    () =>
      PLATFORM_ORDER.filter((p) => rows.some((r) => r.channelName === p)),
    [rows]
  );

  // Đổi sàn → ẩn các sàn khác ngay lập tức (lọc phía client).
  const shown = platform
    ? rows.filter((r) => r.channelName === platform)
    : rows;

  // Hàng TỔNG CỘNG: reduce động trên đúng các dòng đang hiển thị.
  // Ví sàn null (sàn không có ví) không đóng góp vào tổng.
  const totals = shown.reduce(
    (acc, r) => ({
      pendingIncome: acc.pendingIncome + (r.pendingIncome ?? 0),
      wallet: acc.wallet + (r.walletBalance ?? 0),
      withdrawn30d: acc.withdrawn30d + r.withdrawn30d,
      totalExpected: acc.totalExpected + r.totalExpected,
    }),
    { pendingIncome: 0, wallet: 0, withdrawn30d: 0, totalExpected: 0 }
  );

  function openWithdrawDialog() {
    setWChannelId(shown[0]?.channelId ?? rows[0]?.channelId ?? "");
    setWAmount("");
    setWDate(todayKey());
    setWNote("");
    setFormError(null);
    setDialogOpen(true);
  }

  async function submitWithdraw() {
    if (!wChannelId) {
      setFormError("Vui lòng chọn gian hàng");
      return;
    }
    const amount = Number(wAmount);
    if (!amount || amount <= 0) {
      setFormError("Số tiền rút phải là số dương");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await createWithdrawal({
        channelId: wChannelId,
        amount,
        transactionTime: wDate,
        note: wNote.trim() || undefined,
      });
      setDialogOpen(false);
      await load(); // đồng bộ lại bảng: Ví sàn giảm, Ngân hàng tăng
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "Không lưu được lệnh rút ví"
      );
    } finally {
      setSubmitting(false);
    }
  }

  // 2 cột đầu là các chặng tiền CHƯA về tay; cột 3 là số đối chiếu sổ bank.
  // Tooltip viết NGÔN NGỮ ĐỜI THƯỜNG cho chủ shop — không thuật ngữ kỹ thuật.
  const COLS: { label: string; tip: string }[] = [
    {
      label: "Tiền đang giao",
      // Bảng có gian Shopee được cộng đơn trả tiền khi nhận hàng đang giao (27/12/2026) → thêm một câu nói rõ.
      tip: pendingColumnTip(rows.some(hasCodPart)),
    },
    {
      label: "Số dư Ví sàn",
      tip: "Tiền đang nằm trong ví sàn, chưa về ngân hàng. Shopee: số dư ví; TikTok: cộng dồn các dòng sàn cộng/trừ ví (từ 90 ngày trước khi nối gian); Lazada: kỳ sao kê đã chốt nhưng sàn chưa chi. Sàn không có ví giữ tiền thì hiện dấu —.",
    },
    {
      label: "Về Ngân hàng (30 ngày)",
      tip: "Tiền đã rút từ ví sàn về tài khoản ngân hàng trong 30 ngày gần nhất — để đối chiếu với sổ ngân hàng hằng tháng.",
    },
    {
      label: "Tổng doanh thu dự kiến",
      tip: "Tiền đang giao + Ví sàn = tổng số tiền sắp về tay anh/chị. Tiền đã về ngân hàng không tính nữa vì đã cầm chắc rồi.",
    },
  ];

  return (
    <>
      <Card className="shadow-sm">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 border-b">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl font-semibold">
            <Banknote className="size-6 text-slate-400" />
            Phân bổ dòng tiền theo gian hàng
          </CardTitle>
          <CardDescription className="mt-1">
            Tiền của từng gian đang ở đâu: đang giao (sàn chưa trả) → Ví sàn
            → về Ngân hàng. Tổng dự kiến = tiền chưa về tay.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {/* Bộ lọc theo sàn — góc phải bảng */}
          <NativeSelect
            className="w-44"
            aria-label="Lọc theo sàn"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as ChannelName | "")}
          >
            <option value="">Tất cả sàn</option>
            {platformsPresent.map((p) => (
              <option key={p} value={p}>
                {CHANNEL_META[p].label}
              </option>
            ))}
          </NativeSelect>
          <Button
            variant="outline"
            size="sm"
            onClick={openWithdrawDialog}
            disabled={loading || rows.length === 0}
          >
            <Plus className="size-4" />
            Xác nhận đã rút ví
          </Button>
          <Button variant="ghost" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            Làm mới
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {error && rows.length > 0 && (
          <StaleDataNotice
            className="mx-4 mb-3"
            message="Máy chủ có thể đang bận, anh/chị thử lại sau ít giây."
            onRetry={() => void load()}
            retrying={loading}
          />
        )}
        {loading && rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Đang tải dòng tiền…
          </p>
        ) : error && rows.length === 0 ? (
          <LoadError
            message="Chưa tải được dữ liệu dòng tiền. Máy chủ có thể đang bận, anh/chị thử lại sau ít giây."
            onRetry={() => void load()}
            retrying={loading}
          />
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Chưa có gian hàng nào để phân bổ dòng tiền.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="border-b border-slate-300 bg-slate-50 px-5 py-3.5 text-left text-sm font-semibold text-slate-800">
                    Kênh &amp; Gian hàng
                  </th>
                  {COLS.map((c, i) => (
                    <th
                      key={c.label}
                      className={cn(
                        "border-b border-slate-300 bg-slate-50 px-5 py-3.5 text-right text-sm font-semibold text-slate-800",
                        // Cột cuối (quan trọng nhất): khoảng thở phải + đậm hơn nữa
                        i === COLS.length - 1 && "pr-6 font-bold text-slate-900"
                      )}
                    >
                      {/* Dấu hỏi nhỏ cạnh tiêu đề — pattern tooltip chung của app */}
                      <span className="inline-flex items-center gap-1">
                        {c.label}
                        <HintIcon hint={c.tip} />
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {shown.map((r) => {
                  const meta = CHANNEL_META[r.channelName];
                  // py-3.5 cho hàng đủ "thở"; text-sm để số dễ đọc hơn.
                  const cell = "border-t border-slate-100 px-5 py-3.5 text-sm";
                  return (
                    <tr
                      key={r.channelId}
                      className="transition-colors hover:bg-primary/[0.05]"
                    >
                      <td className={cn(cell, "text-left")}>
                        <span className="flex items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
                              meta.className
                            )}
                          >
                            {meta.label}
                          </span>
                          <span className="text-slate-900">
                            {r.shopName}
                          </span>
                          {r.disconnected && (
                            // Gian đã ngắt: số đóng băng, còn hiển thị 30 ngày
                            // cho tiền về nốt rồi tự ẩn khỏi bảng.
                            <span
                              className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-400"
                              title="Gian đã ngắt kết nối — số không cập nhật nữa, sẽ ẩn khỏi bảng sau 30 ngày"
                            >
                              Đã ngắt
                            </span>
                          )}
                        </span>
                      </td>
                      <td className={cn(cell, "text-right font-medium text-amber-700")}>
                        {r.pendingIncome == null ? (
                          // Offline không có sàn trả tiền; Shopee/TikTok chưa
                          // đọc được số từ sàn — "—" chứ không phải 0đ.
                          <span
                            className="text-slate-400"
                            title="Sàn chưa báo số hoặc gian không bán qua sàn"
                          >
                            —
                          </span>
                        ) : hasCodAmount(r) ? (
                          // Gian Shopee có đơn trả tiền khi nhận hàng đang giao (27/12/2026): ô hiện TỔNG, số có
                          // gạch chấm; trỏ / bấm vào hiện hộp tách số Shopee báo + phần cộng thêm, để chủ shop
                          // vẫn so được với Seller Center (lib/cash-flow-pending.ts).
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  className="cursor-help underline decoration-amber-500/60 decoration-dotted underline-offset-4"
                                />
                              }
                            >
                              <Cash value={r.pendingIncome} />
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[min(26rem,calc(100vw-2rem))] whitespace-pre-line text-left text-xs leading-relaxed">
                              {pendingCellTitle(r, syncedLabel(r.pendingIncomeSyncedAt))}
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <span title={pendingCellTitle(r, syncedLabel(r.pendingIncomeSyncedAt))}>
                            <Cash value={r.pendingIncome} />
                          </span>
                        )}
                      </td>
                      <td className={cn(cell, "text-right font-medium text-emerald-700")}>
                        {r.walletBalance == null ? (
                          // Sàn không có ví giữ tiền (Offline) hoặc chưa sync
                          // được số dư — "—" chứ không phải 0đ.
                          <span
                            className="text-slate-400"
                            title="Sàn không có ví giữ tiền hoặc chưa đồng bộ được số dư"
                          >
                            —
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center justify-end gap-1.5"
                            title={
                              r.channelName === "TIKTOK"
                                ? r.walletReconciledAt
                                  ? `Đã đối chiếu với Seller Center ${syncedLabel(r.walletReconciledAt).replace(/^cập nhật /, "")} · ${syncedLabel(r.walletSyncedAt)}`
                                  : "Số cộng dồn từ sổ giao dịch TikTok, chưa đối chiếu — có thể lệch phần lẻ so với Seller Center. Bấm Đối chiếu để nhập số sàn một lần."
                                : syncedLabel(r.walletSyncedAt) || undefined
                            }
                          >
                            {/* Nút đứng TRƯỚC con số để số vẫn sát mép phải, thẳng cột với dòng khác */}
                            {r.channelName === "TIKTOK" && !r.disconnected && (
                              <button
                                type="button"
                                onClick={() => openReconcile(r)}
                                className={cn(
                                  "rounded px-1 text-[11px] font-normal underline-offset-2 hover:underline",
                                  r.walletReconciledAt ? "text-slate-400" : "text-amber-600"
                                )}
                                aria-label={`Đối chiếu số dư ví TikTok ${r.shopName}`}
                              >
                                {r.walletReconciledAt ? "Đối chiếu lại" : "Đối chiếu"}
                              </button>
                            )}
                            <Cash value={r.walletBalance} />
                          </span>
                        )}
                      </td>
                      <td className={cn(cell, "text-right text-slate-900")}>
                        <Cash value={r.withdrawn30d} />
                      </td>
                      <td className={cn(cell, "pr-6 text-right font-semibold text-slate-900")}>
                        <Cash value={r.totalExpected} className="font-semibold" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {/* HÀNG TỔNG CỘNG — cộng dồn động bằng reduce, nền nhẹ + in đậm */}
                <tr className="bg-slate-100 font-bold text-slate-900">
                  <td className="border-t-2 border-slate-300 px-5 py-3.5 text-left">
                    TỔNG CỘNG {platform ? `(${CHANNEL_META[platform].label})` : ""}
                  </td>
                  <td className="border-t-2 border-slate-300 px-5 py-3.5 text-right">
                    <Money value={totals.pendingIncome} className="font-bold" />
                  </td>
                  <td className="border-t-2 border-slate-300 px-5 py-3.5 text-right">
                    <Money value={totals.wallet} className="font-bold" />
                  </td>
                  <td className="border-t-2 border-slate-300 px-5 py-3.5 text-right">
                    <Money value={totals.withdrawn30d} className="font-bold" />
                  </td>
                  <td className="border-t-2 border-slate-300 px-5 py-3.5 pr-6 text-right">
                    <Money value={totals.totalExpected} className="font-bold" />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Gợi ý xem tooltip — giải thích cột nằm ở tooltip tiêu đề */}
        {!loading && !error && shown.length > 0 && (
          <div className="px-4 py-2.5">
            <p className="text-left text-xs italic text-slate-500">
              Rê chuột lên tiêu đề cột để xem giải thích. Số liệu tự cập nhật từ
              sàn mỗi khi mở bảng hoặc bấm “Làm mới”.
            </p>
          </div>
        )}
      </CardContent>
      </Card>

      {/* ĐỐI CHIẾU SỐ DƯ VÍ TIKTOK: nhập số Seller Center một lần */}
      <Dialog open={rcRow != null} onOpenChange={(o) => !o && setRcRow(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Đối chiếu số dư ví TikTok · {rcRow?.shopName}</DialogTitle>
            <DialogDescription>
              Nhập số dư ví TikTok một lần duy nhất (ô “Số tiền rút khả dụng”
              trên Seller Center). Từ đó hệ thống tự đối soát, số dư luôn khớp sàn.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="rc-amount">Số tiền rút khả dụng trên Seller Center (₫)</Label>
              <CurrencyInput
                id="rc-amount"
                value={rcAmount}
                onValueChange={setRcAmount}
                placeholder="Ví dụ: 445.766"
                autoFocus
              />
              {rcRow?.walletBalance != null && (
                <p className="text-xs text-slate-500">
                  App đang tính: <Money value={rcRow.walletBalance} />
                </p>
              )}
            </div>
            {rcError && <p className="text-sm font-medium text-red-500">{rcError}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setRcRow(null)} disabled={rcSubmitting}>
              Huỷ
            </Button>
            <Button onClick={submitReconcile} disabled={rcSubmitting}>
              {rcSubmitting ? "Đang lưu…" : "Lưu số đối chiếu"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* FORM NHẬP TAY: kế toán xác nhận đã rút ví về ngân hàng */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Xác nhận đã rút ví về ngân hàng</DialogTitle>
            <DialogDescription>
              Ghi nhận một lần tiền rời ví sàn về tài khoản ngân hàng — cộng vào
              cột “Về Ngân hàng (30 ngày)”. Số dư Ví sàn đọc thẳng từ API nên tự
              giảm khi sàn ghi nhận lệnh rút, không cần trừ tay.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="w-channel">Gian hàng</Label>
              <NativeSelect
                id="w-channel"
                value={wChannelId}
                onChange={(e) => setWChannelId(e.target.value)}
              >
                {rows.map((r) => (
                  <option key={r.channelId} value={r.channelId}>
                    {CHANNEL_META[r.channelName].label} · {r.shopName}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="w-amount">Số tiền rút (₫)</Label>
              <CurrencyInput
                id="w-amount"
                value={wAmount}
                onValueChange={setWAmount}
                placeholder="Ví dụ: 5.000.000"
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="w-date">Ngày rút</Label>
              <Input
                id="w-date"
                type="date"
                value={wDate}
                max={todayKey()}
                onChange={(e) => setWDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="w-note">Ghi chú (tuỳ chọn)</Label>
              <Input
                id="w-note"
                value={wNote}
                onChange={(e) => setWNote(e.target.value)}
                placeholder="Vd: rút về Vietcombank ****1234"
              />
            </div>

            {formError && (
              <p className="text-sm font-medium text-red-500">{formError}</p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setDialogOpen(false)}
              disabled={submitting}
            >
              Huỷ
            </Button>
            <Button onClick={submitWithdraw} disabled={submitting}>
              {submitting ? "Đang lưu…" : "Xác nhận đã rút"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
