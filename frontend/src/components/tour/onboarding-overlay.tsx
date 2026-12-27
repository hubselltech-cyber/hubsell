"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { Loader2, LogOut, PackagePlus, PlugZap, ShieldCheck, Sparkles, Store, Zap } from "lucide-react";

import { SwitchToPackingLink } from "@/components/packing/product-switch";
import { Button } from "@/components/ui/button";
import { apiErrorMessage, clearToken } from "@/lib/api";

/**
 * Màn chào mừng lần đầu đăng nhập (shop chưa có gian nào).
 *
 * 04/12/2026 anh Trung: trước đây màn này ÉP khách liên kết shop; nay chủ shop CHỌN một trong hai lối ngang hàng:
 *  · "Bán trên sàn"      → /channels liên kết shop thật (như cũ);
 *  · "Bán tại cửa hàng"  → bật gian "Cửa hàng" rồi vào Tổng kho thêm sản phẩm (một cú bấm; trước là dòng chữ nhỏ
 *                          → /pos → "Bật Bán tại quầy" → "Thêm sản phẩm").
 * Chọn nhầm vẫn có lối: chọn sàn rồi bỏ dở thì quay lại vẫn thấy màn này; chọn cửa hàng thì đầu trang có dải mời
 * nối sàn (pos-only-shop-band.tsx) và mục Kênh bán luôn ở sidebar.
 *
 * Cùng ngày anh chốt thêm: "Đối với khách đã dùng rồi thì thôi. Chỉ áp dụng cho khách mới sau thời điểm push" →
 * prop `choice` (máy chủ quyết theo ngày đăng ký của chủ shop, backend lib/onboarding-choice.ts). Chủ shop CŨ
 * chưa nối gian vẫn thấy thẻ "Liên kết gian hàng ngay" như trước, kèm dòng nhỏ sang Bán tại quầy.
 *
 * 28/10/2026 anh Trung bỏ video hướng dẫn (TourPlayer) chạy trước màn này — nhiều khách mới báo không xem được.
 * Tour vẫn còn ở /guide và nút "Hướng dẫn kết nối" trong /channels (khách tự bấm).
 */

export function OnboardingOverlay({
  isAdmin,
  choice,
  onGoConnect,
  onChooseStore,
  onGoPos,
  onLogout,
  videosHref,
}: {
  /**
   * Tài khoản vừa mở Hubsell từ Hubsell Packing: lối quay về trang Video đóng hàng (họ vẫn quay video được khi chưa nối
   * gian). Không truyền = không hiện lối này.
   */
  videosHref?: string;
  isAdmin: boolean;
  /** true = chủ shop đăng ký từ mốc "khách mới": màn hai lựa chọn. false = chủ shop cũ: thẻ liên kết gian như trước. */
  choice: boolean;
  /** Chủ shop chọn "Bán trên sàn": sang trang Kênh bán (/channels) để liên kết shop thật. */
  onGoConnect: () => void;
  /**
   * Chủ shop chọn "Bán tại cửa hàng": bật gian "Cửa hàng" rồi sang Tổng kho. Ném lỗi khi không bật được —
   * màn này giữ nguyên và hiện câu báo, khách bấm lại được.
   */
  onChooseStore: () => Promise<void>;
  /** NHÂN VIÊN có quyền bán tại quầy, và chủ shop CŨ: lối sang màn Bán tại quầy. */
  onGoPos?: () => void;
  onLogout: () => void;
}) {
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState("");

  async function chooseStore() {
    setOpening(true);
    setError("");
    try {
      await onChooseStore();
    } catch (err) {
      setError(apiErrorMessage(err, "Chưa mở được Tổng kho. Bạn thử bấm lại nhé."));
      setOpening(false);
    }
  }

  return (
    // Lớp ngoài CUỘN, lớp trong mới căn giữa theo chiều dọc (min-h-full + justify-center): căn giữa ngay trên lớp
    // cuộn thì khi nội dung cao hơn màn (điện thoại: hai thẻ xếp dọc) phần đầu bị cắt và không cuộn lên được.
    <div className="fixed inset-0 z-50 overflow-y-auto bg-gradient-to-br from-muted/60 via-background to-primary/5">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-6 md:py-10">
        {/* Logo + lời chào */}
        <div className="mb-5 flex flex-col items-center gap-3 text-center md:mb-6">
          {/* unoptimized: giữ độ nét từ bản gốc 417px (xem chú thích ở /login) */}
          <Image
            src="/logo-hubsell.png"
            alt="Hubsell"
            width={417}
            height={417}
            priority
            unoptimized
            className="size-14 rounded-2xl shadow-lg md:size-18"
          />
          <div>
            <h1 className="flex items-center justify-center gap-2 text-xl font-bold tracking-tight md:text-2xl">
              {/* Màn hẹp: tiêu đề xuống hai dòng, biểu tượng đứng lệch một bên trông như lỗi — ẩn đi. */}
              <Sparkles className="hidden size-6 shrink-0 text-primary sm:block" />
              Chào mừng bạn đến với Hubsell!
            </h1>
            <p className="mx-auto mt-2 max-w-lg text-muted-foreground">
              {!isAdmin
                ? "Bước đầu tiên để kích hoạt hệ thống là kết nối gian hàng."
                : choice
                  ? "Bạn đang bán hàng ở đâu?"
                  : "Nối gian hàng → nhập giá vốn → nối quảng cáo: ba bước để trợ lý chỉ ra chiến dịch nào đang lỗ."}
            </p>
          </div>
        </div>

        {isAdmin && !choice ? (
          // Chủ shop CŨ (đăng ký trước mốc 04/12/2026): thẻ hành động như trước — vào thẳng Kênh bán liên kết shop thật.
          <div className="rounded-2xl border bg-background p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary/10">
              <PlugZap className="size-7 text-primary" />
            </div>
            <p className="text-lg font-semibold">Bạn đã sẵn sàng!</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              Vào trang <span className="text-foreground">Kênh bán</span>,
              bấm “Kết nối gian hàng” rồi đăng nhập trên sàn — đơn hàng sẽ tự
              đồng bộ về ngay sau đó.
            </p>

            <div className="mx-auto mt-5 grid max-w-md gap-2 text-left text-sm">
              {[
                { icon: ShieldCheck, text: "Đăng nhập chính chủ trên trang của sàn — Hubsell không giữ mật khẩu của bạn." },
                { icon: Zap, text: "Đơn hàng, phí sàn tự về ngay — cùng giá vốn, đây là số để tính ROAS hòa vốn từng sản phẩm." },
                { icon: Store, text: "Nối xong gian thì nối quảng cáo của sàn đó — trợ lý canh chiến dịch trên cả ba sàn ở một nơi." },
              ].map(({ icon: Icon, text }) => (
                <div key={text} className="flex items-start gap-2.5 text-muted-foreground">
                  <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>{text}</span>
                </div>
              ))}
            </div>

            <div className="mt-6 flex justify-center">
              <Button size="lg" onClick={onGoConnect}>
                <PlugZap className="size-4" />
                Liên kết gian hàng ngay
              </Button>
            </div>
            {onGoPos && (
              <p className="mt-4 text-sm text-muted-foreground">
                Chỉ bán tại cửa hàng, chưa bán trên sàn?{" "}
                <button type="button" onClick={onGoPos} className="font-medium text-foreground underline underline-offset-4 hover:text-primary">
                  Mở Bán tại quầy
                </button>
              </p>
            )}
          </div>
        ) : isAdmin ? (
          <>
            {/* Hai thẻ NGANG HÀNG (cùng cỡ, cùng kiểu nút). Sàn đứng trước: số đông khách tới từ sàn. */}
            <div className="grid gap-4 md:grid-cols-2">
              <ChoiceCard
                icon={<PlugZap className="size-7 text-primary" />}
                title="Bán trên sàn"
                text="Shopee, TikTok Shop, Lazada. Liên kết gian hàng là đơn, phí sàn và sản phẩm tự về."
                note="Bạn đăng nhập chính chủ trên trang của sàn. Hubsell không giữ mật khẩu của bạn."
              >
                <Button size="lg" className="w-full" onClick={onGoConnect} disabled={opening}>
                  <PlugZap className="size-4" />
                  Liên kết gian hàng
                </Button>
              </ChoiceCard>
              <ChoiceCard
                icon={<Store className="size-7 text-primary" />}
                title="Bán tại cửa hàng"
                text="Thêm sản phẩm vào Tổng kho rồi lên hóa đơn ở Bán tại quầy. Chưa cần nối sàn nào."
                note="Mỗi hóa đơn tự trừ tồn kho và vào báo cáo Lãi/Lỗ."
              >
                <Button size="lg" className="w-full" onClick={() => void chooseStore()} disabled={opening}>
                  {opening ? <Loader2 className="size-4 animate-spin" /> : <PackagePlus className="size-4" />}
                  Thêm sản phẩm
                </Button>
              </ChoiceCard>
            </div>
            {error && (
              <p role="alert" className="mt-4 text-center text-sm text-red-700">
                {error}
              </p>
            )}
            <p className="mt-4 text-center text-sm text-muted-foreground">
              Bán cả hai nơi? Chọn một nơi để bắt đầu, nơi còn lại thêm sau lúc nào cũng được.
            </p>
            {/* Đăng ký nhầm cửa (Hubsell Packing lát 2): khách chỉ cần quay video đóng hàng chuyển tài khoản ngay tại đây,
                không phải nối gian hay mở cửa hàng. Máy chủ chỉ cho chuyển khi chưa có gian và chưa trả tiền gói. */}
            <div className="mt-3 flex flex-col items-center gap-2">
              {videosHref && (
                <Link href={videosHref} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
                  Về trang Video đóng hàng, nối gian sau
                </Link>
              )}
              <SwitchToPackingLink />
            </div>
          </>
        ) : (
          // Nhân viên không thể tự kết nối gian hàng
          <div className="rounded-2xl border bg-background p-8 text-center shadow-sm">
            <Store className="mx-auto mb-3 size-10 text-muted-foreground" />
            <p>Cửa hàng chưa kết nối gian hàng nào</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Vui lòng liên hệ Chủ shop để kết nối gian hàng trước khi bắt đầu
              làm việc.
            </p>
            {onGoPos && (
              <div className="mt-5 flex justify-center">
                <Button onClick={onGoPos}>
                  <Store className="size-4" />
                  Mở Bán tại quầy
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Đăng xuất */}
        <div className="mt-6 flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              clearToken();
              onLogout();
            }}
          >
            <LogOut className="size-4" />
            Đăng xuất
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Một thẻ lựa chọn: biểu tượng, tên lối, một câu nói rõ sẽ được gì, một dòng trấn an, MỘT nút ở đáy thẻ. */
function ChoiceCard({
  icon,
  title,
  text,
  note,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-2xl border bg-background p-5 text-center shadow-sm md:p-6">
      <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-2xl bg-primary/10 md:mb-4">{icon}</div>
      <p className="text-lg font-semibold">{title}</p>
      <p className="mx-auto mt-2 max-w-xs text-sm text-muted-foreground">{text}</p>
      {/* flex-1: hai thẻ cao bằng nhau thì hai nút luôn thẳng hàng dù câu chữ dài ngắn khác nhau. */}
      <p className="mx-auto mt-2 max-w-xs flex-1 text-xs text-muted-foreground">{note}</p>
      <div className="mt-5">{children}</div>
    </div>
  );
}
