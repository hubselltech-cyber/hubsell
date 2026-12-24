"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  CalendarClock,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  PlayCircle,
  PlugZap,
  Plus,
  RefreshCw,
  ShoppingCart,
  Store,
  Trash2,
  Unplug,
  Wallet,
  Zap,
} from "lucide-react";

import { AccessDenied } from "@/components/shared/access-denied";
import { qk } from "@/lib/query-keys";
import { AppShell } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  ApiError,
  connectChannel,
  connectLazadaCode,
  connectShopeeCode,
  deleteChannel,
  disconnectChannel,
  fetchChannelProducts,
  fetchChannels,
  fetchLazadaConnectInfo,
  getLazadaAuthUrl,
  getShopeeAuthUrl,
  getStoredUser,
  getTiktokAuthUrl,
  getToken,
  sendMockOrder,
  syncChannelOrders,
  syncTiktokSettlements,
  updateChannel,
  type Channel,
  type ChannelName,
  type ChannelProduct,
} from "@/lib/api";
import { canManageShop } from "@/lib/permissions";
import { PLATFORM_AUTH_SOON_DAYS, platformAuthEnd, platformAuthExpired, platformAuthLostReason, platformAuthLostText } from "@/lib/channel-auth";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber, formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";
import { TourDialog } from "@/components/tour/tour-dialog";
import { CHANNELS_TOUR, LAZADA_TOUR, TIKTOK_TOUR, type GuideTour } from "@/lib/guide-tours";

const CONNECTABLE: ChannelName[] = ["SHOPEE", "LAZADA", "TIKTOK", "OFFLINE"];
// 09/10/2026: gian OFFLINE ẨN khỏi hộp "Kết nối gian hàng" của chủ shop thường
// — chưa có luồng nhập đơn tay nên gian này chỉ gây nhiễu (HQ thấy 2 gian
// OFFLINE 0 đơn do khách bấm thử). Quản trị nền tảng vẫn tạo được để demo.
// CONNECTABLE giữ nguyên để GOM/HIỂN THỊ gian OFFLINE đã có từ trước.
const CONNECTABLE_FOR_SHOP: ChannelName[] = ["SHOPEE", "LAZADA", "TIKTOK"];

// Khoá sessionStorage nhớ GIAN ĐÍCH của luồng "Kết nối lại" khi code uỷ quyền
// phải đi vòng về máy dev (?shopee=code / ?lazada=code) — backend đối chiếu
// shop_id/seller_id với gian này để không ghi token nhầm gian khác.
/** Chép tay từ backend services/sync-schedule.ts HISTORY_BACKFILL_NOTICE — đổi phải đổi cả hai. */
const HISTORY_BACKFILL_NOTICE =
  "Hubsell đang kéo danh mục sản phẩm, đơn hàng và số đối soát của 3 tháng gần nhất (90 ngày) về, thường xong trong vài phút. Đơn cũ hơn 3 tháng không được kéo về.";
/** Gian đang nạp đơn cũ: hỏi lại tiến độ mỗi chừng này, không làm trang nháy "đang tải" (lát 3.10c). */
const HISTORY_POLL_MS = 30_000;

/** Gian còn việc nạp đơn cũ — nhánh theo mốc (history) hoặc nhánh cũ (cờ historyBackfillPending). */
function historyLoading(c: Channel): boolean {
  return c.history?.phase === "orders" || c.history?.phase === "fees" || Boolean(c.historyBackfillPending);
}

/** "dd/mm" của mốc đã nạp tới (lịch địa phương của người xem). */
function historyDayMonth(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/** Dòng tiến độ cạnh tên gian. Gian đi nhánh cũ không có mốc → câu cũ. */
function historyProgressLabel(c: Channel): string {
  const h = c.history;
  if (h?.phase === "orders" && h.coveredFromAt) {
    return `Đang tải đơn cũ — đã có từ ngày ${historyDayMonth(h.coveredFromAt)} (${h.ordersPercent} %)`;
  }
  if (h?.phase === "fees") return "Đơn cũ đã tải xong, đang cập nhật phí thật của sàn";
  return "Đang kéo đơn 3 tháng gần nhất";
}

const RECONNECT_SHOPEE_KEY = "shopee_reconnect_channel_id";
const RECONNECT_LAZADA_KEY = "lazada_reconnect_channel_id";

/**
 * Báo kết quả nối gian Shopee / Lazada. Gian MỚI kèm câu nói rõ Hubsell đang kéo
 * 3 tháng dữ liệu; gian đã có (kết nối lại / ủy quyền lại) thì không kéo lại nên
 * không nói câu đó.
 */
function announceConnected(channelName: ChannelName, shopName: string, isNew: boolean) {
  const label = CHANNEL_META[channelName].label;
  toast.success(
    isNew
      ? `Đã kết nối ${label}: ${shopName}. ${HISTORY_BACKFILL_NOTICE}`
      : `Đã kết nối lại ${label}: ${shopName}`,
    { duration: 12_000 }
  );
}

/**
 * Gian mới hay gian đã có: tin cờ backend ("1"/"0", true/false). Thiếu cờ =
 * backend bản cũ → suy như trước đây (không phải luồng "Kết nối lại" thì là mới).
 */
function resolveIsNew(flag: string | boolean | null | undefined, wasReconnect: boolean) {
  if (flag === "1" || flag === true) return true;
  if (flag === "0" || flag === false) return false;
  return !wasReconnect;
}

/**
 * Tour hướng dẫn kết nối theo sàn (14/09/2026, anh Trung yêu cầu sau khi tự
 * lạc ở luồng gói Lazada): nút kín đáo trên đầu khối sàn + link trong hộp
 * Kết nối gian hàng mở TourDialog ngay tại chỗ. Sàn chưa có tour thì không hiện.
 */
const PLATFORM_TOUR: Partial<
  Record<ChannelName, { tour: GuideTour; title: string; description: string }>
> = {
  SHOPEE: {
    tour: CHANNELS_TOUR,
    title: "Hướng dẫn kết nối gian hàng Shopee",
    description: "8 bước từ bấm Kết nối gian hàng tới khi đơn Shopee đổ về.",
  },
  LAZADA: {
    tour: LAZADA_TOUR,
    title: "Hướng dẫn kết nối gian hàng Lazada",
    description:
      "15 bước đầy đủ: ủy quyền trên Lazada, đăng ký gói Hubsell Miễn phí (0đ) theo yêu cầu của Lazada, rồi quay về Hubsell.",
  },
  TIKTOK: {
    tour: TIKTOK_TOUR,
    title: "Hướng dẫn kết nối gian hàng TikTok Shop",
    description:
      "12 bước đầy đủ: đăng nhập Trung tâm nhà bán hàng, 2 bước Cài đặt → Ủy quyền trên TikTok, rồi TikTok tự đưa về Hubsell.",
  },
};
const RECONNECT_TIKTOK_KEY = "tiktok_reconnect_channel_id";

// Che bớt token cho gọn mắt: shp_41ef08…
function maskToken(token: string | null): string {
  if (!token) return "(chưa có — hãy Kết nối lại)";
  return token.slice(0, 10) + "…" + token.slice(-4);
}

/**
 * Hạn KỲ DỊCH VỤ của gian Lazada (app ISV, 14/09/2026): token sống theo kỳ
 * seller đăng ký gói Hubsell trên Service Marketplace (6 tháng). Lấy mốc muộn
 * nhất của hai hạn token — cùng cách tính với worker nhắc gia hạn ở backend.
 */
function lazadaCycleEnd(c: Channel): Date | null {
  const a = c.accessTokenExpireAt ? new Date(c.accessTokenExpireAt).getTime() : 0;
  const r = c.refreshTokenExpireAt ? new Date(c.refreshTokenExpireAt).getTime() : 0;
  const m = Math.max(a, r);
  return m > 0 ? new Date(m) : null;
}

/** Trong vòng này thì tô vàng + hiện nút Gia hạn trên thẻ gian Lazada. */
const LAZADA_RENEW_SOON_DAYS = 30;

// ---------- Dialog: Kết nối gian hàng ----------

function ConnectDialog({
  open,
  onOpenChange,
  existing,
  onDone,
  initialLazadaCode,
  lazadaSubscribeUrl,
  onShowGuide,
  platformAdmin,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  existing: Channel[];
  onDone: () => void;
  /** Quản trị nền tảng mới thấy lựa chọn OFFLINE (xem CONNECTABLE_FOR_SHOP). */
  platformAdmin: boolean;
  /**
   * Link gói Hubsell trên Lazada Service Marketplace — khác null khi backend
   * cầm app ISV (Lazada kiểm đơn đặt gói lúc ủy quyền, tự đưa seller sang
   * trang gói nếu chưa có); null = app in-house, không nhắc gì thêm.
   */
  lazadaSubscribeUrl: string | null;
  /** Code Lazada do callback Render bật về (?lazada=code) — điền sẵn vào ô. */
  initialLazadaCode?: string;
  /** Mở tour hướng dẫn từng bước của sàn đang chọn (đóng hộp này trước). */
  onShowGuide?: (platform: ChannelName) => void;
}) {
  const [channelName, setChannelName] = useState<ChannelName>(CONNECTABLE[0]);
  const [shopName, setShopName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Lazada: callback đăng ký là backend Render (Lazada bắt https) nên local
  // không nhận được redirect — mở trang uỷ quyền ở TAB MỚI rồi người dùng dán
  // code từ URL callback vào đây để đổi token.
  const [lazadaCode, setLazadaCode] = useState("");
  const [lazadaAuthOpened, setLazadaAuthOpened] = useState(false);

  useEffect(() => {
    if (open) {
      // Có code Lazada chờ sẵn → nhảy thẳng vào bước đổi code của Lazada
      setChannelName(initialLazadaCode ? "LAZADA" : CONNECTABLE[0]);
      setShopName("");
      setSubmitting(false);
      setLazadaCode(initialLazadaCode ?? "");
      setLazadaAuthOpened(false);
      // Mở dialog để THÊM GIAN MỚI (không có code chờ) → bỏ gian đích re-connect
      // còn sót từ lượt "Kết nối lại" bị bỏ dở, kẻo chặn nhầm việc thêm shop mới.
      if (!initialLazadaCode) sessionStorage.removeItem(RECONNECT_LAZADA_KEY);
    }
  }, [open, initialLazadaCode]);

  // Tên đã dùng trên chính sàn đang chọn. Chặn ngay trên giao diện thay vì để
  // người dùng điền xong bấm Kết nối rồi mới nhận lỗi từ máy chủ.
  const usedNames = new Set(
    existing
      .filter((c) => c.channelName === channelName && c.status === "ACTIVE")
      .map((c) => c.shopName.trim().toLowerCase())
  );
  const trimmed = shopName.trim();
  const duplicated = trimmed !== "" && usedNames.has(trimmed.toLowerCase());

  // TikTok/Shopee/Lazada đi qua OAuth THẬT: người bán uỷ quyền bên sàn, tên
  // gian do sàn trả về nên không cần nhập tay. Các sàn còn lại vẫn giả lập.
  const isTiktok = channelName === "TIKTOK";
  const isShopee = channelName === "SHOPEE";
  const isLazada = channelName === "LAZADA";
  const isOAuth = isTiktok || isShopee || isLazada;

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!isOAuth && duplicated) return;
    setSubmitting(true);
    try {
      if (isTiktok) {
        const { url, state } = await getTiktokAuthUrl();
        // Lưu state để trang callback đối chiếu (chống CSRF) sau khi TikTok trả về.
        sessionStorage.setItem("tiktok_oauth_state", state);
        window.location.href = url; // chuyển hướng sang trang uỷ quyền TikTok
        return;
      }
      if (isShopee) {
        // Shopee: state (mang ownerId) đã ký ở backend, callback là route backend.
        const { url } = await getShopeeAuthUrl();
        window.location.href = url;
        return;
      }
      if (isLazada) {
        // Chưa có code: mở trang uỷ quyền ở tab mới, giữ dialog chờ dán code.
        if (!lazadaCode.trim()) {
          const { url } = await getLazadaAuthUrl();
          window.open(url, "_blank", "noopener");
          setLazadaAuthOpened(true);
          setSubmitting(false);
          return;
        }
        // Người dùng có thể dán NGUYÊN URL callback — tự bóc tham số code ra.
        let code = lazadaCode.trim();
        const fromUrl = code.match(/[?&]code=([^&\s]+)/);
        if (fromUrl) code = decodeURIComponent(fromUrl[1]);
        // Luồng "Kết nối lại" một gian cụ thể: gửi kèm gian đích để backend đối
        // chiếu seller_id — đăng nhập sai tài khoản Lazada sẽ báo lỗi rõ ràng.
        const reconnectId = sessionStorage.getItem(RECONNECT_LAZADA_KEY) ?? undefined;
        const r = await connectLazadaCode(code, reconnectId);
        sessionStorage.removeItem(RECONNECT_LAZADA_KEY);
        announceConnected(
          "LAZADA",
          r.channel.shopName,
          resolveIsNew(r.channel.isNew, Boolean(reconnectId))
        );
        onOpenChange(false);
        onDone();
        return;
      }
      const c = await connectChannel(channelName, trimmed || undefined);
      toast.success(
        `Đã kết nối gian hàng "${c.shopName}" trên ${CHANNEL_META[c.channelName].label}`
      );
      onOpenChange(false);
      onDone();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Không kết nối được máy chủ";
      if (isLazada && lazadaSubscribeUrl) {
        // Lazada không nói rõ "chưa đăng ký gói" — nhắc nguyên nhân hay gặp nhất
        // của app ISV thay vì để khách đọc mã lỗi khô.
        toast.error(msg, {
          description:
            "Nếu Lazada vừa đưa bạn qua trang đăng ký gói Hubsell Miễn phí, hãy hoàn tất Xác nhận → Được phép sử dụng dịch vụ rồi bấm Tiếp tục với Lazada lần nữa.",
          duration: 10_000,
        });
      } else {
        toast.error(msg);
      }
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Kết nối gian hàng</DialogTitle>
          <DialogDescription>
            {isOAuth ? (
              <>
                {CHANNEL_META[channelName].label} dùng uỷ quyền thật: bạn sẽ được
                chuyển sang trang {CHANNEL_META[channelName].label} để đăng nhập và
                cho phép Hubsell truy cập gian hàng.
              </>
            ) : (
              <>
                Một sàn có thể kết nối nhiều gian hàng. Đặt tên để phân biệt chúng
                trên báo cáo. (Kết nối giả lập — hệ thống cấp API Token ảo.)
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleConnect} className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="channel-select">Sàn thương mại</Label>
            <NativeSelect
              id="channel-select"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value as ChannelName)}
            >
              {/* TikTok mở cho mọi chủ shop từ 16/09/2026 (ISV TikTok đã duyệt,
                  hàng đợi webhook đã có) — anh Trung chốt bỏ khóa "sắp ra mắt". */}
              {(platformAdmin ? CONNECTABLE : CONNECTABLE_FOR_SHOP).map((n) => (
                <option key={n} value={n}>
                  {CHANNEL_META[n].label}
                </option>
              ))}
            </NativeSelect>
            {usedNames.size > 0 && (
              <p className={TEXT_SUB}>
                Đang có {formatNumber(usedNames.size)} gian hàng trên sàn này.
              </p>
            )}
          </div>

          {/* OAuth (TikTok/Shopee/Lazada): tên gian do sàn trả về, không nhập tay. */}
          {isOAuth ? (
            <div className="space-y-3">
              <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                Tên gian hàng sẽ được lấy tự động từ{" "}
                {CHANNEL_META[channelName].label} sau khi uỷ quyền.
              </p>
              {onShowGuide && PLATFORM_TOUR[channelName] && (
                <button
                  type="button"
                  onClick={() => onShowGuide(channelName)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  <PlayCircle className="size-3.5" />
                  Xem hướng dẫn từng bước
                </button>
              )}
              {/* App ISV Lazada (14/09/2026): seller chưa có gói Hubsell trên Service
                  Marketplace được Lazada TỰ đưa sang trang gói (₫0) rồi mới ủy quyền
                  (thông báo "Authorization Upgrade" docId=1989) — khách chỉ cần bấm
                  một nút, KHÔNG hướng dẫn thêm gì ở đây (anh Trung 14/09: khách cần
                  đơn giản). Link gói chỉ dùng cho nút Gia hạn trên thẻ gian + gợi ý
                  khi lỗi. */}
              {/* Lazada mở uỷ quyền ở tab mới → quay lại đây dán code đổi token.
                  Với app ISV chỉ hiện ô này khi đã mở trang ủy quyền hoặc có code
                  chờ sẵn (callback bật về) — không làm rối 2 bước ở trên. */}
              {isLazada && (!lazadaSubscribeUrl || lazadaCode.trim() || lazadaAuthOpened) && (
                <div className="grid gap-2">
                  <Label htmlFor="lazada-code">Code uỷ quyền</Label>
                  <Input
                    id="lazada-code"
                    placeholder="Dán code (hoặc nguyên URL callback) vào đây"
                    value={lazadaCode}
                    onChange={(e) => setLazadaCode(e.target.value)}
                  />
                  <p className={TEXT_SUB}>
                    {lazadaCode.trim()
                      ? "Code đã sẵn sàng — bấm “Đổi code lấy token” để hoàn tất kết nối."
                      : lazadaAuthOpened
                        ? "Uỷ quyền xong, trình duyệt sẽ tự quay về trang này kèm code điền sẵn; nếu không, copy tham số code trên thanh địa chỉ rồi dán vào ô trên."
                        : "Bấm nút bên dưới để mở trang uỷ quyền Lazada; uỷ quyền xong trình duyệt tự quay về đây."}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor="shop-name">Tên gian hàng</Label>
              <Input
                id="shop-name"
                placeholder={`VD: ${CHANNEL_META[channelName].label} - Shop Chính`}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                maxLength={60}
              />
              {duplicated ? (
                <p className="text-sm text-red-500">
                  Đã có gian hàng tên này trên {CHANNEL_META[channelName].label}.
                  Đặt tên khác để phân biệt.
                </p>
              ) : (
                <p className={TEXT_SUB}>Bỏ trống thì lấy tên sàn làm mặc định.</p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Huỷ
            </Button>
            <Button type="submit" disabled={submitting || (!isOAuth && duplicated)}>
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <PlugZap className="size-4" />
              )}
              {isLazada && lazadaCode.trim()
                ? "Đổi code lấy token"
                : isOAuth
                  ? `Tiếp tục với ${CHANNEL_META[channelName].label}`
                  : "Kết nối"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Dialog: Giả lập đơn hàng từ sàn ----------

function MockOrderDialog({
  channel,
  open,
  onOpenChange,
  onDone,
}: {
  channel: Channel;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [items, setItems] = useState<ChannelProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelSku, setChannelSku] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [customerName, setCustomerName] = useState("Khách thử nghiệm");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    // Chỉ lấy sản phẩm sàn ĐÃ liên kết về kho gốc — đơn của sản phẩm chưa liên
    // kết sẽ bị webhook từ chối vì không biết trừ kho nào.
    fetchChannelProducts({ channelId: channel.id, linked: "yes", pageSize: 100 })
      .then((res) => {
        setItems(res.items);
        setChannelSku(res.items[0]?.channelSku ?? "");
      })
      .catch(() => toast.error("Không tải được danh mục sàn"))
      .finally(() => setLoading(false));
  }, [open, channel.id]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const qty = Number(quantity);
    if (!channelSku || !Number.isInteger(qty) || qty <= 0) {
      toast.error("Chọn sản phẩm và nhập số lượng nguyên dương");
      return;
    }
    if (!channel.apiToken) {
      toast.error("Kênh chưa có token. Hãy Ngắt kết nối rồi Kết nối lại.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await sendMockOrder({
        channelId: channel.id,
        webhookToken: channel.apiToken,
        customerName: customerName.trim() || undefined,
        items: [{ channelSku, quantity: qty }],
      });
      const adj = res.adjustments[0];
      toast.success(
        `${res.message} ${adj ? `"${adj.productName}" −${adj.deducted} → còn ${adj.newQuantity}.` : ""}`,
        { duration: 6000 }
      );
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ", {
        duration: 6000,
      });
    } finally {
      setSubmitting(false);
    }
  }

  const meta = CHANNEL_META[channel.channelName];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="size-5 text-amber-500" />
            Giả lập đơn hàng từ {meta.label}
          </DialogTitle>
          <DialogDescription>
            Mô phỏng sàn gửi webhook về Hubsell: hệ thống sẽ tra mapping, tạo đơn
            và tự động trừ tồn kho sản phẩm gốc.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            Đang tải danh mục sàn…
          </p>
        ) : items.length === 0 ? (
          <div className="space-y-3 py-2 text-sm">
            <p className="text-sm text-muted-foreground">
              Sàn này chưa có sản phẩm nào được liên kết với kho gốc, nên chưa thể
              nhận đơn.
            </p>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              onClick={() => onOpenChange(false)}
              render={<Link href="/mappings" />}
            >
              <Link2 className="size-4" />
              Đi liên kết sản phẩm
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="mock-sku">Sản phẩm trên sàn (đã liên kết)</Label>
              <NativeSelect
                id="mock-sku"
                value={channelSku}
                onChange={(e) => setChannelSku(e.target.value)}
              >
                {items.map((i) => (
                  <option key={i.channelSku} value={i.channelSku}>
                    {i.channelSku} — {i.productName} ({formatVND(i.price)})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="mock-qty">Số lượng</Label>
                <Input
                  id="mock-qty"
                  type="number"
                  min="1"
                  step="1"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mock-customer">Tên khách</Label>
                <Input
                  id="mock-customer"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Huỷ
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ShoppingCart className="size-4" />
                )}
                Gửi đơn về Hubsell
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- Trang chính ----------

// ---------- Dialog: Cập nhật gian hàng ----------

function UpdateShopDialog({
  channel,
  open,
  onOpenChange,
  onDone,
}: {
  channel: Channel;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [shopName, setShopName] = useState(channel.shopName);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = shopName.trim();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      // Chỉ đổi tên gian hàng — phí sàn không còn nhập tay ở trang kết nối,
      // hệ thống tự tạm tính (mặc định theo sàn, hoặc theo đơn thực tế).
      await updateChannel(channel.id, { shopName: trimmed });
      toast.success(`Đã cập nhật gian hàng "${trimmed}"`);
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Không kết nối được máy chủ"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cập nhật gian hàng</DialogTitle>
          <DialogDescription>
            Gian hàng trên {CHANNEL_META[channel.channelName].label}. Đổi tên
            không ảnh hưởng tới đơn hàng và sản phẩm đã đồng bộ.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="edit-shop-name">Tên gian hàng</Label>
            <Input
              id="edit-shop-name"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              maxLength={60}
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Huỷ
            </Button>
            <Button type="submit" disabled={submitting || !trimmed}>
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Pencil className="size-4" />
              )}
              Lưu thay đổi
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function ChannelsPage() {
  const router = useRouter();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  // Sàn đang mở tour hướng dẫn kết nối (TourDialog) — null = đóng.
  const [tourFor, setTourFor] = useState<ChannelName | null>(null);
  // Code Lazada do callback Render bật về máy dev (?lazada=code&code=...)
  const [lazadaPrefill, setLazadaPrefill] = useState<string | null>(null);
  // Link đăng ký gói Hubsell trên Lazada Service Marketplace (app ISV) — null
  // khi backend chạy app in-house; dùng cho popup 2 bước + nút Gia hạn trên thẻ.
  const [lazadaSubscribeUrl, setLazadaSubscribeUrl] = useState<string | null>(null);
  const [mockFor, setMockFor] = useState<Channel | null>(null);
  // Quản trị nền tảng mới thấy công cụ thử nghiệm (Giả lập đơn, nối TikTok
  // sandbox) — khách thường không bao giờ thấy nút "giả lập" trên production.
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [editing, setEditing] = useState<Channel | null>(null);
  // Gian ĐÃ NGẮT đang chờ xác nhận xóa hẳn (hộp cảnh báo nêu số đơn/SP sẽ mất).
  const [deleting, setDeleting] = useState<Channel | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  // Khoá nút khi đang đồng bộ — giá trị dạng `${channelId}:orders|settlements`.
  const [syncing, setSyncing] = useState<string | null>(null);

  /**
   * Gom gian hàng theo SÀN. Giữ thứ tự sàn cố định theo CONNECTABLE thay vì
   * theo thứ tự dữ liệu trả về, để vị trí các khối không nhảy mỗi lần tải lại.
   * Trong mỗi sàn, gian đang hoạt động lên trước rồi mới tới gian đã ngắt.
   */
  const grouped = useMemo(
    () =>
      CONNECTABLE.map((platform) => ({
        platform,
        shops: channels
          .filter((c) => c.channelName === platform)
          .sort((a, b) => {
            const byStatus =
              Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE");
            return byStatus !== 0
              ? byStatus
              : a.shopName.localeCompare(b.shopName, "vi");
          }),
      })).filter((g) => g.shops.length > 0),
    [channels]
  );

  const queryClient = useQueryClient();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setChannels(await fetchChannels({ withCounts: true }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }
      toast.error("Không tải được danh sách kênh");
    } finally {
      setLoading(false);
    }
  }, [router]);

  // Còn gian đang nạp đơn cũ → hỏi lại tiến độ 30 giây một lần, LẶNG LẼ (không bật trạng thái
  // "đang tải" của cả trang, lỗi mạng thì bỏ qua lượt đó). Hết gian đang nạp thì tự dừng.
  const anyHistoryLoading = channels.some(historyLoading);
  useEffect(() => {
    if (!anyHistoryLoading) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      fetchChannels({ withCounts: true })
        .then(setChannels)
        .catch(() => {});
    }, HISTORY_POLL_MS);
    return () => clearInterval(timer);
  }, [anyHistoryLoading]);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    // Trang cấu hình gian hàng chỉ dành cho Chủ shop
    if (!canManageShop(getStoredUser())) {
      setDenied(true);
      setLoading(false);
      return;
    }
    setPlatformAdmin(getStoredUser()?.isPlatformAdmin === true);
    load();
    // Tiện ích phụ — lỗi (mạng, 403) thì lặng lẽ, trang vẫn dùng bình thường.
    fetchLazadaConnectInfo()
      .then((i) => setLazadaSubscribeUrl(i.subscribeUrl))
      .catch(() => {});
  }, [load, router]);

  // Sau khi Shopee uỷ quyền, backend redirect về /channels?shopee=connected|error.
  // Đọc 1 lần rồi dọn query để F5 không toast lại. Đọc trực tiếp window.location
  // (client-only) để khỏi cần bọc Suspense như useSearchParams ở Next 16.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shopee = params.get("shopee");
    const lazada = params.get("lazada");
    if (!shopee && !lazada) return;
    window.history.replaceState({}, "", "/channels");
    // LÙI MỘT NHỊP rồi mới báo: sàn đưa về bằng một lượt tải nguyên trang, lúc
    // effect này chạy thì <Toaster> (đứng sau trang trong layout) chưa đăng ký
    // nhận thông báo — toast bắn ngay sẽ rơi mất, khách không thấy cả câu báo
    // lỗi (đo local 02/10/2026). Cố ý không hủy hẹn giờ khi dọn effect: bản dev
    // chạy effect hai lần, lần hai query đã dọn nên sẽ không báo lại.
    setTimeout(() => announce(), 0);
    function announce() {
      if (shopee === "connected") {
        const wasReconnect = sessionStorage.getItem(RECONNECT_SHOPEE_KEY) !== null;
        sessionStorage.removeItem(RECONNECT_SHOPEE_KEY); // luồng deploy đã xong qua state
        announceConnected(
          "SHOPEE",
          params.get("shop") || "gian hàng",
          resolveIsNew(params.get("isNew"), wasReconnect)
        );
      } else if (shopee === "error") {
        sessionStorage.removeItem(RECONNECT_SHOPEE_KEY);
        toast.error(`Kết nối Shopee thất bại: ${params.get("msg") || "lỗi không rõ"}`);
      } else if (shopee === "code" && params.get("code") && params.get("shop_id")) {
        // Callback Render bật code+shop_id về máy dev — Shopee trả đủ cả hai nên
        // đổi token luôn, không cần bước dán tay như Lazada. Kèm gian đích nếu
        // đây là luồng "Kết nối lại" (backend đối chiếu shop_id trước khi ghi).
        const reconnectId = sessionStorage.getItem(RECONNECT_SHOPEE_KEY) ?? undefined;
        sessionStorage.removeItem(RECONNECT_SHOPEE_KEY);
        toast.info("Đã nhận code uỷ quyền Shopee — đang đổi token…");
        connectShopeeCode(params.get("code")!, params.get("shop_id")!, reconnectId)
          .then(async (r) => {
            announceConnected(
              "SHOPEE",
              r.channel.shopName,
              resolveIsNew(r.channel.isNew, Boolean(reconnectId))
            );
            setChannels(await fetchChannels({ withCounts: true }));
          })
          .catch((err) =>
            toast.error(
              `Kết nối Shopee thất bại: ${err instanceof Error ? err.message : "lỗi không rõ"}`
            )
          );
      }
      if (lazada === "connected") {
        const wasReconnect = sessionStorage.getItem(RECONNECT_LAZADA_KEY) !== null;
        sessionStorage.removeItem(RECONNECT_LAZADA_KEY); // luồng deploy đã xong qua state
        announceConnected(
          "LAZADA",
          params.get("shop") || "gian hàng",
          resolveIsNew(params.get("isNew"), wasReconnect)
        );
      } else if (lazada === "error") {
        sessionStorage.removeItem(RECONNECT_LAZADA_KEY);
        toast.error(`Kết nối Lazada thất bại: ${params.get("msg") || "lỗi không rõ"}`, {
          duration: 10_000,
        });
        // App ISV: nguyên nhân hay gặp nhất là gian chưa đăng ký gói — nhắc kèm
        // hướng dẫn (chỉ khi backend thật sự chạy app ISV).
        fetchLazadaConnectInfo()
          .then((i) => {
            if (!i.subscribeUrl) return;
            toast.info("Gian Lazada cần có gói Hubsell Miễn phí trên Service Marketplace để ủy quyền", {
              description:
                "Bấm Kết nối gian hàng → Lazada; nếu Lazada đưa sang trang gói thì bấm Sử dụng được phép → Xác nhận rồi ủy quyền tiếp.",
              duration: 12_000,
            });
          })
          .catch(() => {});
      } else if (lazada === "code" && params.get("code")) {
        // Callback bật code uỷ quyền về đây thay vì tự đổi token: (a) dev local —
        // callback Render không verify được state ký ở local; (b) ủy quyền khởi
        // phát từ phía Lazada (nút "use service" trên Service Marketplace) không
        // có state → backend không biết chủ shop. Cả hai: mở dialog với code điền
        // sẵn, người dùng bấm hoàn tất → đổi token bằng JWT của chính họ.
        setLazadaPrefill(params.get("code"));
        setConnectOpen(true);
        toast.info(
          params.get("via") === "marketplace"
            ? "Lazada đã ủy quyền xong — bấm “Đổi code lấy token” để gắn gian vào tài khoản Hubsell này."
            : "Đã nhận code uỷ quyền Lazada — bấm “Đổi code lấy token” để hoàn tất."
        );
      }
    }
  }, []);

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  async function handleDisconnect(c: Channel) {
    try {
      await disconnectChannel(c.id);
      toast.success(`Đã ngắt kết nối ${CHANNEL_META[c.channelName].label}`);
      load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lỗi máy chủ");
    }
  }

  // Xóa hẳn gian đã ngắt: backend từ chối gian ACTIVE (409) nên nút chỉ hiện ở
  // dòng đã ngắt; dữ liệu treo vào gian (đơn, SP sàn, đối soát…) mất theo.
  async function handleDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      const r = await deleteChannel(deleting.id);
      if (r.pending) {
        // Gian nhiều đơn: máy chủ xóa nốt ở nền, gian còn trong danh sách tới khi xong.
        toast.info(
          `Gian ${r.deleted.shopName} có ${r.deleted.orders.toLocaleString("vi-VN")} đơn nên đang được xóa dần. Vài phút nữa tải lại trang, gian sẽ biến mất khỏi danh sách.`,
          { duration: 10_000 }
        );
      } else {
        toast.success(`Đã xóa gian ${r.deleted.shopName}`);
      }
      setDeleting(null);
      load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lỗi máy chủ");
    } finally {
      setDeleteBusy(false);
    }
  }

  // "Kết nối lại" gian đã nối OAUTH THẬT phải đi lại luồng uỷ quyền của sàn.
  // Trước đây gọi nhầm POST /api/channels (kết nối GIẢ LẬP) tìm gian theo TÊN
  // MẶC ĐỊNH của sàn → kích hoạt nhầm gian trùng tên (vd shop Test Lazada) và
  // cấp token ảo, còn gian cần nối thì không được đụng tới.
  async function handleReconnect(c: Channel) {
    const isOAuthPlatform =
      c.channelName === "SHOPEE" ||
      c.channelName === "LAZADA" ||
      c.channelName === "TIKTOK";
    // Gian đã từng nối OAuth thật → kết nối lại ĐÚNG gian đó (id ký vào state).
    // Gian sàn nhưng chưa từng có token thật (di sản giả lập `shp_…` thời chưa
    // OAuth) → vẫn đi ủy quyền trên sàn nhưng KHÔNG trỏ gian cũ: sàn sẽ tạo
    // gian mới mang shop ID thật, gian ảo giữ trạng thái đã ngắt. Backend từ
    // 15/09/2026 không còn cấp token giả lập cho chủ shop thường.
    const isRealOAuth = isOAuthPlatform && Boolean(c.apiConnected || c.externalShopId);
    const targetId = isRealOAuth ? c.id : undefined;
    try {
      if (!isOAuthPlatform) {
        // Gian OFFLINE/thủ công: cấp lại token nội bộ, trỏ ĐÚNG gian theo tên
        // hiện tại (bỏ trống shopName từng khiến server dò theo tên mặc định).
        await connectChannel(c.channelName, c.shopName);
        toast.success(
          `Đã kết nối lại ${CHANNEL_META[c.channelName].label} (token mới được cấp)`
        );
        load();
        return;
      }
      if (c.channelName === "TIKTOK") {
        const { url, state } = await getTiktokAuthUrl();
        sessionStorage.setItem("tiktok_oauth_state", state);
        if (targetId) sessionStorage.setItem(RECONNECT_TIKTOK_KEY, targetId);
        else sessionStorage.removeItem(RECONNECT_TIKTOK_KEY);
        window.location.assign(url);
        return;
      }
      if (c.channelName === "SHOPEE") {
        const { url } = await getShopeeAuthUrl(targetId);
        if (targetId) sessionStorage.setItem(RECONNECT_SHOPEE_KEY, targetId);
        else sessionStorage.removeItem(RECONNECT_SHOPEE_KEY);
        window.location.assign(url);
        return;
      }
      // LAZADA: mở trang uỷ quyền ở tab mới (callback nằm trên Render). Gian
      // đích đã được ký vào state; nhớ thêm vào sessionStorage cho luồng dev
      // local phải dán code tay.
      const { url } = await getLazadaAuthUrl(targetId);
      if (targetId) sessionStorage.setItem(RECONNECT_LAZADA_KEY, targetId);
      else sessionStorage.removeItem(RECONNECT_LAZADA_KEY);
      window.open(url, "_blank", "noopener");
      toast.info(
        `Đang mở trang uỷ quyền Lazada cho gian "${c.shopName}" — hãy đăng nhập ĐÚNG tài khoản Lazada của gian này.`
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lỗi máy chủ");
    }
  }

  async function handleSyncOrders(c: Channel) {
    setSyncing(`${c.id}:orders`);
    try {
      const r = await syncChannelOrders(c.id);
      if ("queued" in r) {
        // Nhánh nạp theo mốc: máy chủ chỉ nhận yêu cầu, worker tải ở nền — báo câu của máy chủ,
        // làm mới tiến độ ở đây và ở các báo cáo (bộ nhớ đệm danh sách gian dùng chung).
        toast.success(r.message);
        void queryClient.invalidateQueries({ queryKey: qk.channels() });
        load();
        return;
      }
      // Mẫu dữ liệu thô (Lazada) — in console để soi tên trường thật của API.
      if ("sample" in r && (r as { sample?: unknown }).sample) {
        console.log(
          `[Đồng bộ ${c.shopName}] mẫu đơn/dòng hàng thô:`,
          JSON.stringify((r as { sample: unknown }).sample)
        );
      }
      toast.success(
        `Đồng bộ đơn ${CHANNEL_META[c.channelName].label}: +${formatNumber(
          r.created
        )} mới, ${formatNumber(r.updated)} cập nhật (tổng ${formatNumber(
          r.fetched
        )} đơn).`
      );
      load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lỗi máy chủ");
    } finally {
      setSyncing(null);
    }
  }

  async function handleSyncSettlements(c: Channel) {
    setSyncing(`${c.id}:settlements`);
    try {
      const r = await syncTiktokSettlements(c.id);
      // Danh mục fee_name THẬT từ sao kê (Lazada) — in console để đối chiếu bộ
      // bóc tách phí với tên thực tế API trả về (khác tên trên Seller Center).
      if ("feeNames" in r && Array.isArray((r as { feeNames?: unknown }).feeNames)) {
        console.log(
          `[Đối soát ${c.shopName}] fee_name thật:`,
          JSON.stringify((r as { feeNames: unknown }).feeNames)
        );
      }
      toast.success(
        `Đồng bộ đối soát: cập nhật ${formatNumber(
          r.ordersUpdated
        )} đơn${
          r.ordersUnchanged ? `, ${formatNumber(r.ordersUnchanged)} đơn đã đúng số` : ""
        } (${formatNumber(r.transactions)} giao dịch).`
      );
      load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Lỗi máy chủ");
    } finally {
      setSyncing(null);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            Kết nối gian hàng trên các sàn để đồng bộ đơn hàng về Hubsell.
          </p>
          <Button onClick={() => setConnectOpen(true)}>
            <Plus className="size-4" />
            Kết nối gian hàng
          </Button>
        </div>

        {loading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Đang tải…
          </p>
        ) : channels.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Chưa kết nối gian hàng nào. Bấm “Kết nối gian hàng” để bắt đầu.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-5">
            {grouped.map(({ platform, shops }) => {
              const meta = CHANNEL_META[platform];
              const activeCount = shops.filter(
                (c) => c.status === "ACTIVE"
              ).length;
              return (
                <Card key={platform} className="shadow-sm">
                  {/* ĐẦU KHỐI SÀN — logo, tên sàn, số gian hàng đang kết nối */}
                  <CardHeader className="border-b pb-3">
                    <CardTitle className="flex flex-wrap items-center gap-3 text-base">
                      <span
                        className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-sm font-semibold ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                      <span className="font-semibold">
                        {formatNumber(shops.length)} kết nối
                      </span>
                      {activeCount < shops.length && (
                        <span className={TEXT_SUB}>
                          ({formatNumber(activeCount)} đang hoạt động)
                        </span>
                      )}
                      {PLATFORM_TOUR[platform] && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto text-muted-foreground"
                          onClick={() => setTourFor(platform)}
                          data-tour={`guide-${platform.toLowerCase()}`}
                        >
                          <PlayCircle className="size-4" />
                          Hướng dẫn kết nối
                        </Button>
                      )}
                    </CardTitle>
                  </CardHeader>

                  <CardContent className="divide-y p-0">
                    {shops.map((c) => {
                      const active = c.status === "ACTIVE";
                      return (
                        <div
                          key={c.id}
                          className={cn(
                            "flex flex-wrap items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/40",
                            !active && "opacity-70"
                          )}
                        >
                          {/* TÊN GIAN HÀNG là tiêu đề chính của dòng */}
                          <div className="min-w-56 flex-1">
                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                              <span className="flex min-w-0 items-center gap-2">
                                <Store className="size-4 shrink-0 text-muted-foreground" />
                                <span className="truncate">{c.shopName}</span>
                              </span>
                              <span
                                className={cn(
                                  "inline-flex shrink-0 items-center gap-1.5 text-xs",
                                  active ? "text-emerald-500" : "text-zinc-400"
                                )}
                              >
                                <span
                                  className={cn(
                                    "size-2 rounded-full",
                                    active ? "bg-emerald-500" : "bg-zinc-300"
                                  )}
                                />
                                {active
                                  ? "Đang hoạt động"
                                  : platformAuthLostReason(c) && !/shop_access_expired/i.test(platformAuthLostReason(c) ?? "")
                                    ? "Mất ủy quyền"
                                    : platformAuthExpired(c)
                                      ? "Hết hạn ủy quyền"
                                      : "Đã ngắt kết nối"}
                              </span>
                              {/* Gian đang nạp đơn cũ (vừa nối hoặc vừa bấm Đồng bộ đơn): tiến độ theo
                                  mốc nếu có, không thì câu cũ. BE xong là dòng này tự mất. */}
                              {historyLoading(c) && (
                                <span
                                  className="inline-flex shrink-0 items-center gap-1.5 text-xs font-normal text-amber-600"
                                  title={HISTORY_BACKFILL_NOTICE}
                                >
                                  <Loader2 className="size-3 animate-spin" />
                                  {historyProgressLabel(c)}
                                </span>
                              )}
                            </p>
                            <p
                              className={cn(
                                TEXT_SUB,
                                "mt-1 flex items-center gap-1.5 font-mono"
                              )}
                            >
                              <KeyRound className="size-3 shrink-0" />
                              {maskToken(c.apiToken)}
                            </p>
                          </div>

                          {/* Trang Kênh bán chỉ lo KẾT NỐI API — không hiển thị
                              phí sàn (phí thực tế do đơn hàng quyết định, xem ở
                              Command Center / Báo cáo tài chính). */}
                          <div className="min-w-48">
                            <p className={TEXT_SUB}>
                              {formatNumber(c._count?.orders ?? 0)} đơn đã đồng bộ
                            </p>
                            <p className={TEXT_SUB}>
                              {formatNumber(c.matchedProductCount ?? 0)} SP sàn đã
                              khớp SKU
                            </p>
                            {/* Công tắc Tự chuẩn bị hàng đã chuyển sang trang Đơn hàng (05/11/2026,
                                components/orders/auto-arrange-dialog.tsx) — trang này chỉ lo kết nối. */}
                            {/* Lazada app ISV: token sống theo kỳ đăng ký gói 6 tháng —
                                hiện hạn kỳ, sắp hết thì tô vàng + nút Gia hạn (mở trang
                                đăng ký; gia hạn xong phải ủy quyền lại qua Kết nối gian hàng). */}
                            {c.channelName === "LAZADA" &&
                              c.apiConnected &&
                              lazadaSubscribeUrl &&
                              (() => {
                                const end = lazadaCycleEnd(c);
                                if (!end) return null;
                                const daysLeft = Math.ceil(
                                  (end.getTime() - Date.now()) / 86_400_000
                                );
                                const soon = daysLeft <= LAZADA_RENEW_SOON_DAYS;
                                return (
                                  <p
                                    className={cn(
                                      TEXT_SUB,
                                      "flex flex-wrap items-center gap-x-1.5",
                                      soon && "text-amber-600"
                                    )}
                                  >
                                    <CalendarClock className="size-3 shrink-0" />
                                    {daysLeft < 0
                                      ? `Hết kỳ dịch vụ ${end.toLocaleDateString("vi-VN")}`
                                      : `Kỳ dịch vụ đến ${end.toLocaleDateString("vi-VN")}`}
                                    {soon && (
                                      <a
                                        href={lazadaSubscribeUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Đăng ký lại gói Hubsell Miễn phí trên Lazada, rồi bấm Kết nối gian hàng → Lazada để ủy quyền lại"
                                        className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2"
                                      >
                                        Gia hạn <ExternalLink className="size-3" />
                                      </a>
                                    )}
                                  </p>
                                );
                              })()}
                            {/* TikTok: gian ủy quyền trước khi app Hubsell bật quyền sửa tồn
                                (12/10/2026) → token cũ thiếu quyền, đẩy tồn bị sàn từ chối.
                                Nói rõ + nút Kết nối lại nằm bên phải (gian vẫn đang hoạt động,
                                KHÔNG cần Ngắt kết nối). */}
                            {c.channelName === "TIKTOK" && active && c.apiConnected && c.needsReauth && (
                              <p className={cn(TEXT_SUB, "flex items-center gap-x-1.5 text-amber-600")}>
                                <PlugZap className="size-3 shrink-0" />
                                Gian ủy quyền trước khi TikTok cấp cho Hubsell quyền sửa tồn kho — bấm
                                Kết nối lại để đẩy được tồn; đơn và đối soát vẫn chạy bình thường.
                              </p>
                            )}
                            {/* Shopee / TikTok: quyền của shop với app có THỜI HẠN đặt lúc ủy quyền
                                trên sàn. Hiện ngày hết hạn (chữ đỏ, anh Trung 03/10/2026) để chủ
                                shop biết trước; gian đã ngắt vì hết hạn thì nói rõ lý do (không
                                phải Hubsell lỗi) — nút Kết nối lại nằm ngay bên phải. TikTok để
                                "Không giới hạn" thì không có ngày để hiện. */}
                            {(c.channelName === "SHOPEE" || c.channelName === "TIKTOK") &&
                              c.apiConnected &&
                              (() => {
                                const platform = CHANNEL_META[c.channelName].label;
                                const end = platformAuthEnd(c);
                                const endText = end?.toLocaleDateString("vi-VN");
                                if (!active) {
                                  if (!platformAuthExpired(c)) return null;
                                  const lost = platformAuthLostReason(c);
                                  return (
                                    <p className={cn(TEXT_SUB, "flex items-center gap-x-1.5 text-red-600")}>
                                      <CalendarClock className="size-3 shrink-0" />
                                      {lost && !/shop_access_expired/i.test(lost)
                                        ? platformAuthLostText(platform, lost)
                                        : endText
                                          ? `${platform} báo hết hạn ủy quyền ${endText}, bấm Kết nối lại`
                                          : `${platform} báo hết hạn ủy quyền, bấm Kết nối lại`}
                                    </p>
                                  );
                                }
                                if (!end) return null;
                                const daysLeft = Math.ceil((end.getTime() - Date.now()) / 86_400_000);
                                const soon = daysLeft <= PLATFORM_AUTH_SOON_DAYS;
                                return (
                                  <p
                                    className={cn(TEXT_SUB, "flex flex-wrap items-center gap-x-1.5 text-red-600")}
                                    title={`Mỗi lần ủy quyền trên ${platform} có một thời hạn. Hết hạn thì ${platform} ngừng cho Hubsell đồng bộ gian này cho tới khi ủy quyền lại.`}
                                  >
                                    <CalendarClock className="size-3 shrink-0" />
                                    {`Ủy quyền ${platform} đến ${endText}`}
                                    {soon && (
                                      <button
                                        type="button"
                                        onClick={() => handleReconnect(c)}
                                        className="font-medium underline underline-offset-2"
                                      >
                                        Ủy quyền lại
                                      </button>
                                    )}
                                  </p>
                                );
                              })()}
                          </div>

                          <div className="ml-auto flex flex-wrap gap-2">
                            {active ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setEditing(c)}
                                >
                                  <Pencil className="size-3.5" />
                                  Cập nhật
                                </Button>
                                {/* Gian đã uỷ quyền API thật (TikTok/Shopee/Lazada) →
                                    đồng bộ dữ liệu thật; còn lại dùng "Giả lập đơn".
                                    "Đồng bộ đối soát" đủ 3 sàn: TikTok + Lazada
                                    (Finance API) + Shopee (Escrow API). */}
                                {(c.channelName === "TIKTOK" ||
                                  c.channelName === "SHOPEE" ||
                                  c.channelName === "LAZADA") &&
                                c.apiConnected ? (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="text-slate-700"
                                      disabled={syncing !== null}
                                      onClick={() => handleSyncOrders(c)}
                                    >
                                      {syncing === `${c.id}:orders` ? (
                                        <Loader2 className="size-3.5 animate-spin" />
                                      ) : (
                                        <RefreshCw className="size-3.5" />
                                      )}
                                      Đồng bộ đơn
                                    </Button>
                                    {(c.channelName === "TIKTOK" ||
                                      c.channelName === "SHOPEE" ||
                                      c.channelName === "LAZADA") && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="text-slate-700"
                                        disabled={syncing !== null}
                                        onClick={() => handleSyncSettlements(c)}
                                      >
                                        {syncing === `${c.id}:settlements` ? (
                                          <Loader2 className="size-3.5 animate-spin" />
                                        ) : (
                                          <Wallet className="size-3.5" />
                                        )}
                                        Đồng bộ đối soát
                                      </Button>
                                    )}
                                  </>
                                ) : platformAdmin ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-amber-700"
                                    disabled={
                                      !c.apiToken || c.channelName === "OFFLINE"
                                    }
                                    onClick={() => setMockFor(c)}
                                  >
                                    <Zap className="size-3.5" />
                                    Giả lập đơn
                                  </Button>
                                ) : null}
                                {/* Gian TikTok thiếu quyền sửa tồn: ủy quyền lại ĐÚNG gian này
                                    (handleReconnect ký id vào state), không phải ngắt rồi nối. */}
                                {c.channelName === "TIKTOK" && c.apiConnected && c.needsReauth && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="border-amber-300 text-amber-700"
                                    onClick={() => handleReconnect(c)}
                                    title="Ủy quyền lại trên TikTok để Hubsell có quyền sửa tồn kho cho gian này"
                                  >
                                    <PlugZap className="size-3.5" />
                                    Kết nối lại
                                  </Button>
                                )}
                                {/* Gian Bán tại quầy: không có kết nối nào để ngắt (máy chủ cũng chặn — 409). */}
                                {!c.isPos && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-rose-700"
                                    onClick={() => handleDisconnect(c)}
                                  >
                                    <Unplug className="size-3.5" />
                                    Ngắt kết nối
                                  </Button>
                                )}
                              </>
                            ) : (
                              <>
                                {/* Gian OFFLINE đã ngắt: chủ shop thường không nối lại
                                    được nữa (backend 403 từ 09/10/2026) — chỉ còn Xóa gian. */}
                                {(platformAdmin || c.channelName !== "OFFLINE") && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleReconnect(c)}
                                  >
                                    <PlugZap className="size-3.5" />
                                    Kết nối lại
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-rose-700"
                                  onClick={() => setDeleting(c)}
                                >
                                  <Trash2 className="size-3.5" />
                                  Xóa gian
                                </Button>
                              </>
                            )}
                          </div>

                          {c.isPos && (
                            <p className={cn(TEXT_SUB, "w-full")}>
                              Gian của màn Bán tại quầy — hóa đơn bán tại quầy nằm ở đây, không nối với sàn nào.
                            </p>
                          )}
                          {active && !c.apiToken && !c.isPos && (
                            <p className="w-full text-xs text-amber-600">
                              Gian hàng cũ chưa có API Token — hãy “Ngắt kết nối”
                              rồi “Kết nối lại” để được cấp token.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Hubsell · Giai đoạn 3 — Đồng bộ đơn hàng đa kênh
        </p>
      </div>

      <TourDialog
        open={tourFor !== null}
        onOpenChange={(o) => {
          if (!o) setTourFor(null);
        }}
        tour={tourFor ? (PLATFORM_TOUR[tourFor]?.tour ?? null) : null}
        title={tourFor ? (PLATFORM_TOUR[tourFor]?.title ?? "") : ""}
        description={tourFor ? PLATFORM_TOUR[tourFor]?.description : undefined}
      />
      <ConnectDialog
        open={connectOpen}
        onOpenChange={(o) => {
          setConnectOpen(o);
          if (!o) setLazadaPrefill(null); // đóng dialog thì bỏ code chờ, mở lại là form trắng
        }}
        existing={channels}
        onDone={load}
        platformAdmin={platformAdmin}
        initialLazadaCode={lazadaPrefill ?? undefined}
        lazadaSubscribeUrl={lazadaSubscribeUrl}
        onShowGuide={(p) => {
          setConnectOpen(false);
          setTourFor(p);
        }}
      />
      {mockFor && (
        <MockOrderDialog
          channel={mockFor}
          open={true}
          onOpenChange={(o) => {
            if (!o) setMockFor(null);
          }}
          onDone={load}
        />
      )}

      {editing && (
        <UpdateShopDialog
          channel={editing}
          open={true}
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          onDone={load}
        />
      )}

      <Dialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o && !deleteBusy) setDeleting(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Xóa gian {deleting?.shopName}?</DialogTitle>
            <DialogDescription>
              Gian sẽ biến mất khỏi tài khoản này cùng{" "}
              <b>{formatNumber(deleting?._count?.orders ?? 0)} đơn</b> và{" "}
              <b>{formatNumber(deleting?._count?.channelProducts ?? 0)} sản phẩm sàn</b>{" "}
              đã đồng bộ. Không khôi phục được. Muốn bán lại trên gian này, anh/chị
              ủy quyền lại trên sàn là được.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleteBusy}
              onClick={() => setDeleting(null)}
            >
              Để lại
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteBusy}
              onClick={handleDelete}
            >
              {deleteBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              Xóa hẳn
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
