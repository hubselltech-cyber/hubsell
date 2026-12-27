"use client";

// ĐỔI SẢN PHẨM CỦA TÀI KHOẢN — Hubsell Packing lát 2 (27/12/2026; kho hubsell-packing docs/LAT-2-THIET-KE.md).
//
// Năm mảnh giao diện, cùng một nguồn (GET / POST /api/subscription/*, máy chủ quyết hết):
//   · PackingSidebarCta      — chân thanh bên của giao diện gọn: "Mở Hubsell" (tài khoản chỉ quay video) hoặc
//                              "Gia hạn Hubsell" (gói Hubsell hết hạn, tài khoản tạm về giao diện gọn).
//   · OpenHubsellDialog      — hộp xác nhận Mở Hubsell: nói rõ sẽ có thêm gì, cái gì giữ nguyên, hết dùng thử thì sao.
//   · HubsellExpiredBanner   — dải báo ở đầu trang cho tài khoản Hubsell hết hạn: vì sao giao diện gọn, bấm đâu để gia hạn.
//   · SwitchToPackingLink    — "Tôi chỉ cần quay video" ở màn chào mừng của tài khoản Hubsell chưa nối gian.
//   · VideoRematchLine       — dòng tiến độ gắn video cũ vào đơn trên trang Video đóng hàng.
// Đổi xong thì nạp lại thông tin tài khoản rồi tải lại trang: khung giao diện dựng theo loại tài khoản ngay từ đầu.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Video } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  fetchConversion,
  fetchMe,
  openHubsell,
  setStoredUser,
  switchToPackingOnly,
  type AuthUser,
  type ConversionState,
} from "@/lib/api";
import { PACKING_HOME_PATH, PACKING_VIDEO_CONSENT, PLAN_PATH, hubsellStateOf } from "@/lib/packing";
import { cn } from "@/lib/utils";

/** Nạp lại tài khoản (cờ giao diện đổi theo gói mới) rồi tải lại trang ở `path`. */
async function reloadAs(path: string): Promise<void> {
  try {
    const res = await fetchMe();
    setStoredUser(res.user);
  } catch {
    // Không nạp được thì trang tải lại sẽ tự hỏi máy chủ.
  }
  window.location.assign(path);
}

function vnDate(iso: string): string {
  return new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// ---------- Chân thanh bên của giao diện gọn ----------

export function PackingSidebarCta({ user }: { user: AuthUser }) {
  const [open, setOpen] = useState(false);
  const expired = hubsellStateOf(user) === "expired";
  return (
    <div className="border-t px-4 py-3">
      {expired ? (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">Gói Hubsell đã hết hạn. Đơn hàng, kho, quảng cáo đang tạm khóa.</p>
          <Link href={PLAN_PATH} className={cn(buttonVariants({ size: "sm" }), "mt-2 w-full")}>
            Gia hạn Hubsell
          </Link>
        </>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">Cần quản lý đơn hàng, tồn kho, quảng cáo?</p>
          <Button size="sm" variant="outline" className="mt-2 w-full" onClick={() => setOpen(true)}>
            Mở Hubsell
          </Button>
          {open && <OpenHubsellDialog onClose={() => setOpen(false)} />}
        </>
      )}
    </div>
  );
}

// ---------- Hộp xác nhận Mở Hubsell ----------

export function OpenHubsellDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<ConversionState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchConversion()
      .then((s) => alive && setState(s))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Không tải được thông tin tài khoản"));
    return () => {
      alive = false;
    };
  }, []);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await openHubsell();
      // Về trang chủ: tài khoản chưa có gian nên khung sẽ hiện màn chào mừng "Bạn đang bán hàng ở đâu?".
      await reloadAs("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Chưa mở được Hubsell, thử lại sau");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mở Hubsell trên tài khoản này</DialogTitle>
          <DialogDescription>
            Thêm phần quản lý bán hàng trên Shopee, TikTok Shop, Lazada: đơn hàng, kho, tài chính, quảng cáo, thuế.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-2 text-sm">
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-600" />
            <span>Video đã quay, số giờ quay còn lại và nhân viên giữ nguyên.</span>
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-600" />
            <span>Nối gian hàng xong, video cũ tự được gắn vào đúng đơn theo mã vận đơn. Video quay trước hôm nay vẫn được giữ ít nhất 40 ngày kể từ ngày quay.</span>
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-600" />
            <span>
              {!state
                ? "Đang tải thông tin gói…"
                : state.openMode === "restore"
                  ? "Tài khoản trở lại gói Hubsell và thời hạn như trước khi bạn chuyển sang chỉ quay video."
                  : state.trialDays
                    ? `Dùng thử Hubsell ${state.trialDays} ngày, đầy đủ tính năng. Hết dùng thử mà chưa chọn gói thì tài khoản trở về chỉ quay video, không mất video.`
                    : "Tài khoản chuyển sang gói Hubsell mặc định."}
            </span>
          </li>
        </ul>

        {error && <p className="text-sm text-rose-600">{error}</p>}
        {state && !state.canOpenHubsell && !error && (
          <p className="text-sm text-muted-foreground">Tài khoản này đã có Hubsell. Tải lại trang để thấy giao diện đầy đủ.</p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Để sau
          </Button>
          <Button onClick={confirm} disabled={busy || !state || !state.canOpenHubsell}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Mở Hubsell
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Dải báo cho tài khoản Hubsell hết hạn ----------

/** Vì sao giao diện chỉ còn phần video, và đường gia hạn. `staff` = người xem là nhân viên (không tự gia hạn được). */
export function HubsellExpiredBanner({ staff }: { staff: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      <span className="min-w-0 flex-1 basis-64">
        Gói Hubsell đã hết hạn nên đơn hàng, kho, quảng cáo đang tạm khóa. Bạn vẫn quay và xem video đóng hàng bằng số giờ còn lại.
        {staff ? " Nhắn chủ shop gia hạn để dùng lại đầy đủ." : ""}
      </span>
      {!staff && (
        <Link href={PLAN_PATH} className={cn(buttonVariants({ size: "sm" }), "shrink-0")}>
          Gia hạn Hubsell
        </Link>
      )}
    </div>
  );
}

// ---------- "Tôi chỉ cần quay video" ở màn chào mừng ----------

const SWITCH_BLOCK_TEXT: Record<NonNullable<ConversionState["switchBlockedBy"]>, string> = {
  "not-hubsell": "Tài khoản này không chuyển được.",
  channels: "Tài khoản đã có gian hàng nên không tự chuyển được. Vui lòng nhắn hỗ trợ.",
  paid: "Tài khoản đã thanh toán gói Hubsell nên không tự chuyển được. Vui lòng nhắn hỗ trợ.",
  staff: "Tài khoản chỉ quay video có ít nhân viên hơn số nhân viên bạn đang có. Vui lòng nhắn hỗ trợ.",
  admin: "Tài khoản này không chuyển được.",
};

export function SwitchToPackingLink({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline", className)}
      >
        <Video className="size-4" />
        Tôi chỉ cần quay video đóng hàng
      </button>
      {open && <SwitchToPackingDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function SwitchToPackingDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<ConversionState | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchConversion()
      .then((s) => alive && setState(s))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Không tải được thông tin tài khoản"));
    return () => {
      alive = false;
    };
  }, []);

  const blocked = state && !state.canSwitchToPacking ? SWITCH_BLOCK_TEXT[state.switchBlockedBy ?? "not-hubsell"] : "";

  const confirm = async () => {
    if (busy || !agreed) return;
    setBusy(true);
    setError("");
    try {
      await switchToPackingOnly();
      await reloadAs(PACKING_HOME_PATH);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Chưa chuyển được, thử lại sau");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Chuyển sang tài khoản chỉ quay video</DialogTitle>
          <DialogDescription>
            Tài khoản chỉ còn phần quay video đóng hàng: không cần nối gian hàng, giao diện gọn. Khi cần quản lý bán hàng trên sàn, bạn mở lại Hubsell ngay
            trên tài khoản này.
          </DialogDescription>
        </DialogHeader>

        {blocked ? (
          <p className="text-sm text-rose-600">{blocked}</p>
        ) : (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span className="text-muted-foreground">{PACKING_VIDEO_CONSENT}</span>
          </label>
        )}

        {error && <p className="text-sm text-rose-600">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Thôi
          </Button>
          <Button onClick={confirm} disabled={busy || !agreed || !state || !state.canSwitchToPacking}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Chuyển
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Dòng tiến độ gắn video cũ vào đơn ----------

/**
 * Chỉ dựng khi máy chủ báo `features.videoRematch` (tài khoản vừa mở Hubsell): một lượt đọc lúc mở trang. Chưa nối gian thì
 * nói rõ việc cần làm; đã chạy thì nêu con số.
 */
export function VideoRematchLine() {
  const [state, setState] = useState<ConversionState | null>(null);
  useEffect(() => {
    let alive = true;
    fetchConversion()
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const r = state?.rematch;
  if (!r) return null;
  return (
    <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      {r.lastRunAt === null ? (
        <>Video quay trước khi mở Hubsell sẽ tự được gắn vào đơn sau khi bạn nối gian hàng và đơn về.</>
      ) : (
        <>
          Đang gắn video cũ vào đơn: đã gắn <span className="font-medium text-foreground">{r.matched.toLocaleString("vi-VN")}</span> video
          {r.left !== null && r.left > 0 ? (
            <>
              , còn <span className="font-medium text-foreground">{r.left.toLocaleString("vi-VN")}</span> video chưa thấy đơn (đơn chưa về, hoặc không bán qua gian đã
              nối)
            </>
          ) : null}
          . Tự chạy tiếp tới {vnDate(r.until)}.
        </>
      )}
    </p>
  );
}
