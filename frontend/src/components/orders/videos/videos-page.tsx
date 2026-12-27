"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Video } from "lucide-react";

import { FeatureLockedCard } from "@/components/shared/feature-locked-card";
import { AppShell } from "@/components/shell/app-shell";
import { buttonVariants } from "@/components/ui/button";
import { PageHeaderBand, PageTabs, type PageTabItem } from "@/components/ui/page-tabs";
import { getToken } from "@/lib/api";
import { PACK_VIDEO_UNBOX_RECORD_PATH, PACK_VIDEOS_PATH } from "@/lib/pack-video";
import { useFeature, usePackingOnly, usePackVideoCaps, useVideoRematch } from "@/lib/use-feature";
import { VideoRematchLine } from "@/components/packing/product-switch";
import { cn } from "@/lib/utils";

import { HoursBalanceBar } from "./hours-balance";
import { OrderVideoDossier } from "./order-video-dossier";
import { DeletedTab } from "./deleted-tab";
import { PackVideoConsentCard } from "./video-consent";
import { ReturnsTab } from "./returns-tab";
import { StatsTab } from "./stats-tab";
import { VideosTab } from "./videos-tab";

/**
 * Màn quay kéo theo bộ mã hóa + thư viện ghép MP4 + bộ đọc mã — chỉ nạp khi thật sự mở màn quay, và chỉ
 * chạy phía trình duyệt (dùng camera, WebCodecs, Worker; không có gì để dựng phía máy chủ).
 */
const RecordScreen = dynamic(() => import("./record/record-screen").then((m) => m.RecordScreen), {
  ssr: false,
  loading: () => <p className="py-10 text-center text-sm text-muted-foreground">Đang mở màn quay…</p>,
});

type TabKey = "videos" | "returns" | "stats" | "deleted";

const TABS: readonly PageTabItem<TabKey>[] = [
  { key: "videos", label: "Video đóng hàng" },
  { key: "returns", label: "Đơn hoàn" },
  { key: "stats", label: "Thống kê" },
  { key: "deleted", label: "Lịch sử xóa" },
];

const STAFF_TABS: readonly PageTabItem<TabKey>[] = [TABS[0]];
// Tài khoản Hubsell Packing (26/12/2026, lib/packing.ts) không nối gian nên không có đơn hoàn để đối chiếu → bỏ tab Đơn hoàn.
const PACKING_TABS: readonly PageTabItem<TabKey>[] = TABS.filter((t) => t.key !== "returns");

/**
 * KHUNG CHUNG của hai trang video: kiểm đăng nhập + CỔNG TÍNH NĂNG (tầng 2).
 *
 * Tài khoản chưa được mở (lib/use-feature.ts — máy chủ quyết) chỉ thấy thẻ "chưa dùng được"; cổng mở mà chủ shop
 * chưa đồng ý lần đầu thì thấy thẻ bật tính năng (video-consent.tsx). Hai trường hợp đó phần ruột KHÔNG được dựng
 * nên không lượt gọi API video nào xảy ra. Lớp chặn thật vẫn
 * là 403 FEATURE_LOCKED ở backend.
 */
function PackVideoGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const state = useFeature("packVideo");

  React.useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  return (
    <AppShell>
      {state === "open" ? (
        children
      ) : state === "consent" ? (
        <PackVideoConsentCard />
      ) : (
        <FeatureLockedCard
          title="Video đóng hàng chưa dùng được với tài khoản này"
          description="Tính năng mở cho shop còn hạn gói; nhân viên cần quyền Đơn hàng hoặc Đối soát đơn hoàn. Đơn hàng vẫn xử lý bình thường ở trang Xử lý đơn hàng."
          action={
            <Link href="/orders" className={buttonVariants({ size: "sm", variant: "outline" })}>
              Về Xử lý đơn hàng
            </Link>
          }
        />
      )}
    </AppShell>
  );
}

/**
 * TRANG VIDEO ĐÓNG HÀNG (/orders/videos) — docs/VIDEO-DONG-HANG-THIET-KE.md.
 *
 * Bốn tab cấp trang: Video đóng hàng (một dòng = một video) · Đơn hoàn (một dòng = một đơn,
 * gồm cả video khui hàng) · Thống kê. Mỗi tab tự giữ bộ lọc của mình và chỉ được dựng khi
 * đang chọn — tab Đơn hoàn, Thống kê và Lịch sử xóa (video hệ thống đã tự xóa + lý do) không gọi máy chủ cho tới lúc mở.
 */
export function PackVideosPage() {
  const [tab, setTab] = React.useState<TabKey>("videos");
  // Nhân viên (24/11/2026, docs mục 28): chỉ tab Video đóng hàng (xem, không tải về); Đơn hoàn + Thống kê + Lịch sử xóa là của chủ.
  const caps = usePackVideoCaps();
  const packingOnly = usePackingOnly();
  const videoRematch = useVideoRematch();
  const tabs = !caps.manage ? STAFF_TABS : packingOnly ? PACKING_TABS : TABS;
  const shown: TabKey = !caps.manage || (packingOnly && tab === "returns") ? "videos" : tab;
  // Chỉ có quyền khui → nút quay mở thẳng chế độ khui.
  const recordHref = !caps.pack && caps.unbox ? PACK_VIDEO_UNBOX_RECORD_PATH : `${PACK_VIDEOS_PATH}/record`;
  return (
    <PackVideoGate>
      <div className="space-y-5">
        <PageHeaderBand>
          <p className="text-sm text-muted-foreground">
            Video quay lúc đóng hàng, tìm lại bằng mã vận đơn khi cần bằng chứng khiếu nại.
          </p>
          <PageTabs
            ariaLabel="Các phần của trang Video đóng hàng"
            className="mt-2 border-b-0"
            tabs={tabs}
            value={shown}
            onChange={setTab}
            // Giờ còn lại + nút mua hiện ở MỌI tab (anh Trung 16/11); nút Quay video mở màn quay bằng webcam.
            trailing={
              <div className="flex items-center gap-3">
                <Link
                  href={recordHref}
                  className={cn(buttonVariants({ size: "sm", variant: "outline" }), "mb-1.5")}
                >
                  <Video className="size-4" />
                  Quay video
                </Link>
                <HoursBalanceBar />
              </div>
            }
          />
        </PageHeaderBand>

        {/* Vừa mở Hubsell từ Hubsell Packing: video cũ đang được gắn vào đơn (lát 2). Chỉ chủ shop / người quản lý thấy. */}
        {videoRematch && caps.manage && shown === "videos" && <VideoRematchLine />}

        {shown === "videos" && <VideosTab />}
        {shown === "returns" && <ReturnsTab />}
        {shown === "stats" && <StatsTab />}
        {shown === "deleted" && <DeletedTab />}
      </div>
    </PackVideoGate>
  );
}

/** MÀN QUAY BẰNG WEBCAM (/orders/videos/record) — cùng cổng tính năng với trang danh sách. */
export function PackVideoRecordPage() {
  return (
    <PackVideoGate>
      {/* Màn quay đọc ?mode=unbox bằng useSearchParams → Next yêu cầu có ranh giới Suspense (tài liệu use-search-params). */}
      <React.Suspense fallback={null}>
        <RecordScreen />
      </React.Suspense>
    </PackVideoGate>
  );
}

/** TRANG HỒ SƠ VIDEO CỦA MỘT ĐƠN (/orders/videos/order/[orderId]). */
export function PackVideoOrderPage({ orderId }: { orderId: string }) {
  return (
    <PackVideoGate>
      <OrderVideoDossier orderId={orderId} />
    </PackVideoGate>
  );
}
