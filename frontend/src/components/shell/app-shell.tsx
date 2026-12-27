"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  ChevronDown,
  Coins,
  Lock,
  Menu,
  Loader2,
  Moon,
  Search as SearchIcon,
  Sun,
  type LucideIcon,
} from "lucide-react";

import { useQueryClient } from "@tanstack/react-query";

import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { ChannelDisconnectedBanner } from "@/components/shell/channel-disconnected-banner";
import { MobileAppLaunchNotice } from "@/components/shell/mobile-app-launch-notice";
import { PhoneNudgeBand, type PhoneNudgeState } from "@/components/shell/phone-nudge-band";
import { PosOnlyShopBand } from "@/components/shell/pos-only-shop-band";
import { PackVideoQueueResume } from "@/components/orders/videos/pack-video-queue-resume";
import { CommandPalette } from "@/components/shell/command-palette";
import { NavIcon } from "@/components/shell/nav-icon";
import { NotificationBell } from "@/components/shell/notification-bell";
import { OnboardingOverlay } from "@/components/tour/onboarding-overlay";
import {
  PlanLockedScreen,
  PlanQuotaBanner,
  isPlanGatedPath,
  useMyPlan,
} from "@/components/shell/plan-quota-guard";
import { Button } from "@/components/ui/button";
import { UserAvatarMenu } from "@/components/shell/user-avatar-menu";
import {
  ApiError,
  clearToken,
  enablePos,
  fetchMe,
  getStoredUser,
  setStoredUser,
  type AuthUser,
} from "@/lib/api";
import {
  can,
  homePathFor,
  isAdmin,
  isPlatformWorkspace,
} from "@/lib/permissions";
import { featureState, type FeatureKey } from "@/lib/features";
import { HUBSELL_LOGO, hubsellStateOf, isPackingAllowedPath, isPackingOnly, PACKING_HOME_PATH, PACKING_LOGO } from "@/lib/packing";
import { HubsellExpiredBanner, PackingSidebarCta } from "@/components/packing/product-switch";
import { prefetchRoute } from "@/lib/prefetch";
import { themeBaseIsSystem } from "@/lib/theme";
import { TEXT_PAGE_TITLE } from "@/lib/typography";
import { cn } from "@/lib/utils";

// ===== KIỂU DÁNG MỤC SIDEBAR — đo theo YouTube Studio 04/09/2026 =====
// Studio: mục cao 40px, chữ 14px, CHƯA chọn = weight 400 màu chữ chính (đen
// đủ, không xám), ĐANG chọn = weight 500 + pill nền + icon đổ đầy; hover dùng
// đúng nền của mục đang chọn. Chỉ nhích MỘT bậc weight từ nền 400 nên mắt đọc
// ra ngay; bản cũ 500→600 trên nền slate-700 là "đậm với đậm hơn", cả cột
// sidebar nặng đều nhau nên nhìn phẳng. Icon 24px; sidebar nới 240→256px (bằng Studio) để nhãn dài không gãy dòng.
const NAV_ITEM_BASE =
  "relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm leading-6 transition-colors";
const NAV_ITEM_IDLE =
  "font-normal text-foreground hover:bg-sidebar-active-bg";
const NAV_ITEM_ACTIVE_TEXT = "font-medium text-sidebar-active-text";


interface NavChild {
  href: string;
  label: string;
  /**
   * Khóa quyền LÁ của trang (permission-registry). Vắng mặt = thừa kế perm của
   * nhóm cha (nhóm nguyên khối như KOC/Hóa đơn & Thuế).
   */
  perm?: string;
  /**
   * Trang con VĨNH VIỄN CHỈ CHỦ SHOP nằm trong một nhóm nhân viên vẫn thấy
   * (vd "Đồng bộ tồn kho" trong Quản lý Kho) — nhân viên không bao giờ thấy.
   */
  adminOnly?: boolean;
  /**
   * Trang CHƯA MỞ cho khách: mục vẫn hiện (xám + ổ khóa) nhưng KHÔNG bấm được;
   * tầng 2 là chính trang đó tự hiện thẻ "chưa mở" khi ai gõ thẳng URL.
   */
  locked?: boolean;
  /**
   * ẨN HẲN trang con khỏi sidebar + Ctrl+K (cùng nghĩa `hidden` của NavItem):
   * route vẫn sống, lá quyền trong cây phân quyền giữ nguyên.
   */
  hidden?: boolean;
  /**
   * Trang sau CỔNG TÍNH NĂNG do máy chủ quyết (lib/features.ts): cổng chưa "open"
   * với người đang đăng nhập thì mục được vẽ y như `locked` (mờ + ổ khóa, không
   * bấm được, không có trong Ctrl+K). Khác `locked` ở chỗ mở theo TỪNG tài khoản.
   */
  feature?: FeatureKey;
}
export interface NavItem {
  /**
   * ẨN HẲN khỏi sidebar + Ctrl+K (không xám, không ổ khóa) — cho mục chưa
   * hoàn thiện, ra mắt sau. Route vẫn sống, gõ thẳng URL vẫn vào; quyền
   * trong cây phân quyền giữ nguyên để khi mở lại không phải cấp lại.
   */
  hidden?: boolean;
  /**
   * Đường dẫn của mục LÁ. Nhóm có `children` thì KHÔNG khai `href`: bấm nhóm chỉ
   * xòe / cụp mục con, không đi đâu (20/11/2026 — trước đó riêng nhóm "Đơn hàng"
   * bấm tên là vào /orders, anh Trung bảo bỏ cho mọi nhóm chạy một kiểu).
   */
  href?: string;
  label: string;
  /**
   * Tên glyph Material Symbols Rounded (https://fonts.google.com/icons), hoặc
   * một component lucide-react cho mục cần icon không có glyph tương xứng
   * (vd Coins của "Kiếm Tiền Cùng Hubsell") — NavIcon tự nhận dạng cả hai.
   */
  icon: string | LucideIcon;
  /**
   * Khóa quyền trong permission-registry (nhóm hoặc lá). Chủ shop luôn thấy;
   * nhân viên phải có quyền tương ứng. Vắng mặt = mọi người đăng nhập đều thấy
   * (vd Hướng dẫn sử dụng) — TRỪ KHI adminOnly bật.
   */
  perm?: string;
  /**
   * Khu VĨNH VIỄN CHỈ CHỦ SHOP (Kênh bán, Nhân viên, Cấu hình…) — cố tình không
   * nằm trong cây phân quyền, nhân viên không bao giờ thấy.
   */
  adminOnly?: boolean;
  /**
   * Mục chỉ dành cho QUẢN TRỊ NỀN TẢNG (cờ isPlatformAdmin trên tài khoản) —
   * ẩn hẳn với mọi chủ shop thường. Backend vẫn chặn 403 độc lập với UI.
   */
  platformOnly?: boolean;
  /**
   * Mục LÁ chỉ sáng khi đường dẫn khớp TUYỆT ĐỐI (mặc định: khớp tiền tố) — cho mục là cha của một mục lá khác cùng
   * tiền tố, vd "Video đã quay" (/orders/videos) đứng cạnh "Quay video" (/orders/videos/record) ở menu Hubsell Packing.
   */
  exact?: boolean;
  children?: NavChild[];
}

// ===== KHU LÀM VIỆC — thứ tự anh Trung chốt 18/11/2026 =====
// Đi theo dòng việc một ngày của nhà bán: nhìn số → xử lý đơn → kho → tiền →
// quảng cáo → vận hành → hóa đơn, rồi mới tới hai mục cài đặt chỉ chủ shop.
//
//   Tổng quan
//   Đơn hàng            ├ Xử lý đơn hàng · Video đóng hàng
//   Quản lý Kho         ├ Tổng kho · Bán tại quầy · Sản phẩm trên sàn · Đối soát đơn hoàn · Đối soát phí ship
//   Quản lý Tài chính   ├ Báo cáo dòng tiền · Lãi/Lỗ Thực Hiện · Kiểm toán phí sàn · Thu chi vận hành · Cấu hình Giá vốn
//   Trợ lý quảng cáo    ├ Shopee · Lazada · TikTok
//   Trợ lý vận hành     ├ Phản hồi đánh giá · Sao chép sản phẩm · Tạo flash sale tự động · Tính giá bán   (Cảnh báo & P&L Sản phẩm: đóng băng 27/11)
//   Hóa đơn & Thuế      ├ Kết nối & Xuất hóa đơn · Lịch sử & Báo cáo thuế · Thuế bổ sung
//   Kênh bán
//   Nhân viên
//
// Đổi thứ tự ở đây thì đổi CÙNG LÚC ba chỗ soi gương, không là mỗi nơi một kiểu:
//   - menusForPath (cuối tệp này);
//   - PERMISSION_TREE ở lib/permission-registry.ts (hộp Phân quyền nhân viên);
//   - PERMISSION_TREE ở backend/src/config/permission-registry.ts.
// Ctrl+K nhận thẳng mảng này nên tự theo.
const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Tổng quan", icon: "dashboard", perm: "dashboard" },
  {
    // 16/11/2026 anh Trung (docs/VIDEO-DONG-HANG-THIET-KE.md): "Đơn hàng" thành NHÓM hai mục con
    // "Xử lý đơn hàng" + "Video đóng hàng"; "Video đóng hàng" đứng sau cổng packVideo — tài khoản
    // chưa mở thấy MỜ. 20/11/2026: bấm "Đơn hàng" chỉ xòe / cụp mục con như mọi nhóm khác (bản
    // 16/11 bấm tên nhóm là nhảy vào /orders — anh Trung: "nó load lại cả trang chứ không phải
    // mở thư mục con").
    label: "Đơn hàng",
    icon: "shopping_cart",
    perm: "orders",
    children: [
      { href: "/orders", label: "Xử lý đơn hàng" },
      { href: "/orders/videos", label: "Video đóng hàng", feature: "packVideo" },
    ],
  },
  {
    // Nghiệp vụ kho gom về một nhóm: nhập hàng, quản lý sản phẩm và đối soát
    // hàng hoàn đều là việc của kho.
    label: "Quản lý Kho",
    icon: "package_2",
    perm: "warehouse",
    children: [
      // GIỮ NGUYÊN đường dẫn /products — đây chỉ là gom nhóm ở tầng menu, đổi
      // route sẽ làm hỏng link cũ và bookmark của người dùng mà chẳng được gì.
      // 05/11/2026 anh Trung (nâng cấp Quản lý kho, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md):
      // hub "Hàng hóa" 15/08 (một trang, 3 tab) TÁCH thành hai mục sidebar — "Tổng kho"
      // (/products: bảng SKU kho + Nhật ký kho; deep-link ?search= từ chuông, các trang
      // con /receive /stocktake /putaway /new vẫn thuộc đây) và "Sản phẩm trên sàn"
      // (/products/marketplace: tầng đệm ChannelProduct, chỉ chủ shop — trước là tab).
      // Route cũ /mappings → /products/marketplace, /warehouse/sync → /products/marketplace?sync=1.
      { href: "/products", label: "Tổng kho", perm: "warehouse.products" },
      // 03/12/2026 anh Trung: "Mục con sidebar" (không phải tab trong Tổng kho) — docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md
      // mục 8. Màn /pos tự thu sidebar lại (xem POS_FOCUS_PATH bên dưới); /pos/sales (lịch sử, lát 1c) vẫn là trang thường.
      { href: "/pos", label: "Bán tại quầy", perm: "warehouse.pos" },
      {
        href: "/products/marketplace",
        label: "Sản phẩm trên sàn",
        perm: "warehouse.products",
        adminOnly: true,
      },
      { href: "/warehouse/returns", label: "Đối soát đơn hoàn", perm: "warehouse.returns" },
      // Điều chuyển từ nhóm Tài chính sang (nghiệp vụ đối soát vận chuyển sát
      // với kho vận); route cũ /finance/shipping-alerts vẫn redirect về đây.
      { href: "/warehouse/shipping-alerts", label: "Đối soát phí ship", perm: "warehouse.shipping-alerts" },
    ],
  },
  {
    label: "Quản lý Tài chính",
    // "credit_card" (thẻ ngân hàng): gọn, sang, outline và filled cùng một
    // silhouette — "wallet" và "account_balance_wallet" đều bị chê thô
    // (anh Trung 08/08).
    icon: "credit_card",
    perm: "finance",
    children: [
      { href: "/finance/analytics", label: "Báo cáo dòng tiền", perm: "finance.analytics" },
      { href: "/finance/realized-pnl", label: "Lãi/Lỗ Thực Hiện", perm: "finance.realized-pnl" },
      // Kiểm toán phí sàn (30/08): 3 rổ tiền mất sau đối soát — truy thu ship /
      // sàn trả thiếu / quá hạn chưa trả. Đứng cạnh Lãi/Lỗ vì cùng nghiệp vụ
      // đối soát, khác mục đích: Lãi/Lỗ trả lời "lời bao nhiêu", Kiểm toán trả
      // lời "sàn có trừ sai/thiếu đồng nào không".
      { href: "/finance/fee-audit", label: "Kiểm toán phí sàn", perm: "finance.fee-audit" },
      { href: "/finance/expenses", label: "Thu chi vận hành", perm: "finance.expenses" },
      // Công nợ (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24): khách nợ shop (từ Bán tại quầy) + shop nợ
      // nhà cung cấp (đọc lại phiếu nhập của Tổng kho) — hai tab trong một trang.
      { href: "/finance/debts", label: "Công nợ", perm: "finance.debts" },
      { href: "/finance/cost-prices", label: "Cấu hình Giá vốn", perm: "finance.cost-prices" },
    ],
  },
  {
    // 15/10/2026 định vị lại "Trợ lý quảng cáo đa sàn": nhóm này đứng ngay dưới
    // Quản lý Tài chính (anh Trung chốt vị trí; 18/11 giữ nguyên, chỉ Kho lên trên Tài chính).
    // Route giữ /ads/* (adblock chặn /api/ads nên API đã là /api/quang-cao).
    label: "Trợ lý quảng cáo",
    icon: "campaign",
    perm: "ads",
    children: [
      { href: "/ads/shopee", label: "Quảng cáo Shopee", perm: "ads.shopee" },
      { href: "/ads/lazada", label: "Quảng cáo Lazada", perm: "ads.lazada" },
      { href: "/ads/tiktok", label: "Quảng cáo TikTok", perm: "ads.tiktok" },
    ],
  },
  {
    // Tự động hoá CSKH & phản hồi sàn đa kênh.
    label: "Trợ lý vận hành",
    icon: "smart_toy",
    perm: "operations",
    children: [
      // ẨN HẲN 12/10/2026 (anh Trung "có dùng được đâu mà giữ"): chat Shopee
      // mất từ 16/09 (sàn không cấp Chat API cho app ISV), TikTok cần ≥1.000
      // gian ủy quyền mới xin được scope, Lazada chưa có nhóm quyền IM. Mở lại
      // khi nối được chat: bỏ cờ hidden (route + lá quyền operations.chat còn).
      {
        href: "/operations-assistant/chat",
        label: "Trợ lý Chat",
        perm: "operations.chat",
        hidden: true,
      },
      { href: "/operations-assistant/reviews", label: "Phản hồi đánh giá", perm: "operations.reviews" },
      // Trước 10/08 mục này "SALES thấy menu nhưng API 403 vì là dữ liệu lãi/lỗ"
      // — cây phân quyền đã giải đúng nợ đó: có lá operations.loss-orders mới thấy.
      // ĐÓNG BĂNG 27/11/2026 (anh Trung: "ẩn phần này trên side bar. Đóng băng luôn
      // không dùng tới nữa để giảm lượt gọi"): mục ẩn, trang chỉ còn chuyển hướng
      // (cờ LOSS_ORDERS_PAGE_FEATURE ở app/operations-assistant/loss-orders/page.tsx),
      // backend tắt hai đường API + bộ dò "đơn lỗ" chạy nền (lib/finance-views.ts).
      // Mở lại: bỏ cờ hidden ở đây + bật các cờ đó + trả dòng HOME_PRIORITY, bước tour.
      {
        href: "/operations-assistant/loss-orders",
        label: "Cảnh báo & P&L Sản phẩm",
        perm: "operations.loss-orders",
        hidden: true,
      },
      // 29/10/2026 anh Trung: "Cấu hình tự động hóa" (route ai-rules) chỉ phục vụ
      // phản hồi đánh giá → gộp thành tab "Cấu hình tự động" trong Phản hồi đánh
      // giá; route cũ chuyển hướng. Lá quyền operations.ai-rules GIỮ để bật tab.
      // 29/10/2026: chép 1 sản phẩm (gian đã nối / kho) lên nhiều gian 3 sàn — docs/SAO-CHEP-SAN-PHAM.md.
      // Nhãn "(demo)" đã bỏ tối 29/10 sau khi Shopee DarkMan + TikTok ANO đăng thật thành công (anh Trung chốt).
      { href: "/operations-assistant/copy-listing", label: "Sao chép sản phẩm", perm: "operations.copy-listing" },
      // 23/12/2026 (anh Trung đặt tên + vị trí 21/12): mục con thứ ba — docs/FLASH-SALE-TU-DONG.md.
      { href: "/operations-assistant/flash-sale", label: "Tạo flash sale tự động", perm: "operations.flash-sale" },
      // 25/12/2026 (anh Trung): máy tính giá bán theo phí ba sàn, tính trong trình duyệt — docs/TINH-GIA-BAN.md.
      { href: "/operations-assistant/pricing", label: "Tính giá bán", perm: "operations.pricing" },
    ],
  },
  {
    // Mạng lưới KOC & Affiliate đa kênh — mục NGUYÊN KHỐI trong cây quyền
    // (khóa "koc"): cấp là cấp cả cụm, các trang con thừa kế perm nhóm.
    label: "Mạng lưới KOC & Marketing",
    // "handshake" thay "diversity_3": hợp tác/booking KOC (anh Trung 08/08).
    icon: "handshake",
    perm: "koc",
    // ẨN HẲN 25/09 (anh Trung): module chưa hoàn thiện (hồ sơ KOC còn mock,
    // TikTok chờ khảo sát lại) — làm xong mới ra mắt. Mở lại: bỏ cờ hidden.
    hidden: true,
    children: [
      { href: "/koc-marketing/overview", label: "Tổng quan Net-ROI Đa kênh" },
      { href: "/koc-marketing/shopee", label: "Shopee Affiliate (AMS)" },
      { href: "/koc-marketing/lazada", label: "Lazada Affiliate" },
      // KHÓA 20/09 (anh Trung): phần TikTok chưa làm lại — chờ khảo sát lại toàn
      // bộ + xin hạng mục app (docs/KOC-TIKTOK-AFFILIATE-API.md). Mở lại: bỏ cờ
      // locked ở đây VÀ trả KocChannelPage về app/koc-marketing/tiktok/page.tsx.
      { href: "/koc-marketing/tiktok", label: "TikTok Affiliate & MCN", locked: true },
      { href: "/koc-marketing/samples", label: "Hàng mẫu & Seeding" },
      { href: "/koc-marketing/expenses", label: "Chi phí Booking & Hợp đồng" },
    ],
  },
  {
    // Hóa đơn & thuế — mục NGUYÊN KHỐI (khóa "invoicing"), thứ tự anh Trung
    // chốt 08/08; 25/08 đảo "Thuế bổ sung" xuống cuối (dùng ít hơn Lịch sử).
    // 24/08 tối: MỞ THƯƠNG MẠI — hết thí điểm, hiện theo quyền "invoicing" như mọi mục.
    label: "Hóa đơn & Thuế",
    icon: "receipt_long",
    perm: "invoicing",
    children: [
      { href: "/invoicing/connect", label: "Kết nối & Xuất hóa đơn" },
      { href: "/invoicing/history", label: "Lịch sử & Báo cáo thuế" },
      { href: "/invoicing/tax-settings", label: "Thuế bổ sung" },
    ],
  },
  // "store" thay "storefront": nhà mái hiên có CỬA GIỮA (anh Trung 08/08).
  { href: "/channels", label: "Kênh bán", icon: "store", adminOnly: true },
  // "Liên kết sản phẩm" đã GỘP vào hub Hàng hóa (tab Sản phẩm trên sàn) — /mappings
  // redirect về /products?tab=links, không còn mục sidebar riêng.
  { href: "/staff", label: "Nhân viên", icon: "group", adminOnly: true },
];

// MENU CỦA TÀI KHOẢN HUBSELL PACKING (26/12/2026, lib/packing.ts): chỉ quay video đóng hàng, không nối gian → thay trọn bộ
// menu Hubsell bằng hai mục. Không khai `perm`: nhân viên của tài khoản Packing chỉ có quyền quay đóng hàng hoặc khui hàng,
// trang video tự hiện theo quyền đó (cổng packVideo). Trang Nhân viên là trang /staff dùng chung, ở chế độ hai quyền quay
// video (app/staff/page.tsx staffModel).
const NAV_ITEMS_PACKING: NavItem[] = [
  { href: "/orders/videos/record", label: "Quay video", icon: "videocam" },
  { href: "/orders/videos", label: "Video đã quay", icon: "video_library", exact: true },
  { href: "/staff", label: "Nhân viên", icon: "group", adminOnly: true },
];
const NAV_ITEMS_PACKING_BOTTOM: NavItem[] = [
  { href: "/settings/general", label: "Tài khoản", icon: "settings", adminOnly: true },
];
/** Trang giới thiệu Hubsell cho thẻ "Cần quản lý đơn, tồn kho, quảng cáo?" ở chân menu Hubsell Packing. */
// Khu CHÂN SIDEBAR — tách hẳn khỏi khu làm việc bên trên, ghim sát đáy với
// đường kẻ phân cách (anh Trung chốt 08/08): đây là chỗ "cài một lần rồi
// quên", không chen giữa các nghiệp vụ chạy hằng ngày.
const NAV_ITEMS_BOTTOM: NavItem[] = [
  {
    // Hướng dẫn sử dụng cơ bản cho khách hàng mới (kế hoạch 09/08) — đặt cạnh
    // Cấu hình theo thông lệ SaaS: tài liệu trợ giúp nằm khu "ít khi động tới".
    // KHÔNG có perm: nhân viên cũng cần tra cứu cách dùng phần việc của mình.
    href: "/guide",
    label: "Hướng dẫn sử dụng",
    icon: "help",
  },
  {
    // Cấu hình hệ thống gom thành nhóm phân cấp theo quy hoạch SaaS.
    label: "Cấu hình",
    icon: "settings",
    adminOnly: true,
    children: [
      // Gói dịch vụ đặt ĐẦU nhóm (GĐ2 22/08): mục duy nhất trong Cấu hình khách
      // thật sự cần định kỳ — xem gói/trần/lịch sử thanh toán; chuông cảnh báo
      // trần + popup nâng gói đều dẫn về đây.
      { href: "/settings/plan", label: "Gói dịch vụ" },
      { href: "/settings/general", label: "Cấu hình chung" },
      // "Hóa đơn & Thuế" đã chuyển lên danh mục lớn riêng (route /invoicing/*);
      // /settings/tax cũ redirect sang đó để bookmark không chết.
      { href: "/settings/other", label: "Cấu hình khác" },
      // "Nhật ký Webhook" từng ở đây đã XÓA HẲN (06/08): dữ liệu vận hành nội
      // bộ không nên lộ với khách — chỉ còn bản toàn hệ thống trong /admin.
    ],
  },
  {
    // Affiliate Tiếp Thị của CHÍNH Hubsell (giới thiệu bạn bè nhận 10% vào Ví
    // Hubsell) — KHÁC nhóm "Mạng lưới KOC & Marketing" của chủ shop. Vị trí
    // ngay dưới Cấu hình (anh Trung chốt 09/08); icon lucide Coins vì Material
    // Symbols không có glyph đồng xu ưng ý.
    href: "/affiliate",
    label: "Kiếm Tiền Cùng Hubsell",
    icon: Coins,
    adminOnly: true,
  },
  {
    // Khu QUẢN TRỊ NỀN TẢNG Hubsell — thống kê người dùng đăng ký, nhật ký
    // webhook TOÀN hệ thống. Chỉ hiện với tài khoản có cờ isPlatformAdmin.
    href: "/admin",
    label: "Hệ thống",
    icon: "admin_panel_settings",
    adminOnly: true,
    platformOnly: true,
  },
];

// ============================================================
// SIDEBAR KHU ĐIỀU HÀNH HUBSELL — thay TOÀN BỘ hai khối trên khi tài khoản
// thuộc không gian điều hành (isPlatformWorkspace: chủ nền tảng dev@hubsell.tech
// hoặc nhân viên điều hành do chủ nền tảng tạo). Đây là "văn phòng công ty
// Hubsell": quản lý nhân sự nội bộ + số liệu toàn nền tảng, KHÔNG có nghiệp vụ
// bán hàng nào (đơn, kho, tài chính shop… đều vô nghĩa với tài khoản này).
// ============================================================
const NAV_ITEMS_HQ: NavItem[] = [
  // Dashboard điều hành: biểu đồ đăng ký / hoạt động / rời bỏ — góc nhìn của
  // người quản lý, tách khỏi khu tác nghiệp bên dưới.
  { href: "/admin", label: "Tổng quan", icon: "dashboard", perm: "hq.overview" },
  // Khu của SALE/CSKH: CRM khách hàng đăng ký.
  { href: "/admin/customers", label: "Khách hàng", icon: "support_agent", perm: "hq.customers" },
  // Khu của KẾ TOÁN: sổ quỹ + duyệt lệnh rút + nghĩa vụ hóa đơn — tách hẳn
  // trang riêng để Sale không bao giờ nhìn thấy sổ tiền.
  { href: "/admin/finance", label: "Kế toán", icon: "account_balance", perm: "hq.finance" },
  // Bảng giá gói + thuê bao + ghi nhận thanh toán — cùng lá hq.finance (việc
  // của kế toán); riêng SỬA bảng giá backend chỉ cho chủ nền tảng.
  { href: "/admin/plans", label: "Gói dịch vụ", icon: "workspace_premium", perm: "hq.finance" },
  { href: "/admin/marketing", label: "Marketing", icon: "campaign", perm: "hq.marketing" },
  // Chỉ chủ nền tảng tạo/phân quyền nhân viên điều hành — nhân viên không thấy.
  { href: "/staff", label: "Nhân viên", icon: "group", adminOnly: true },
];
const NAV_ITEMS_HQ_BOTTOM: NavItem[] = [
  // Khu kỹ thuật: nhật ký webhook (lá hq.webhooks) + nhật ký thao tác (chỉ
  // chủ nền tảng — trang tự ẩn phần này với nhân viên).
  { href: "/admin/system", label: "Hệ thống", icon: "admin_panel_settings", perm: "hq.webhooks" },
  // Radar sức chứa + timeline nâng cấp (docs/HQ-SUC-KHOE.md) — "làm sao anh nhớ
  // lên 1.000 gian mà nâng cấp": việc nhớ là của hệ thống, không phải của người.
  { href: "/admin/health", label: "Sức khỏe", icon: "monitor_heart", perm: "hq.health" },
];

// Tiêu đề trang hiển thị trên Header, suy ra từ đường dẫn hiện tại
const PAGE_TITLES: { prefix: string; title: string }[] = [
  // Khu điều hành Hubsell — các route con phải đứng TRƯỚC "/admin" (match tiền tố).
  { prefix: "/admin/customers", title: "Khách hàng đăng ký" },
  { prefix: "/admin/finance", title: "Kế toán nội bộ" },
  { prefix: "/admin/plans", title: "Gói dịch vụ & Thuê bao" },
  { prefix: "/admin/marketing", title: "Marketing & Giới thiệu" },
  { prefix: "/admin/system", title: "Hệ thống & Kỹ thuật" },
  { prefix: "/admin/health", title: "Sức khỏe nền tảng" },
  { prefix: "/admin", title: "Điều hành Hubsell" },
  { prefix: "/guide", title: "Hướng dẫn sử dụng" },
  // Hai trang con đứng TRƯỚC "/orders" (match tiền tố).
  { prefix: "/orders/packing", title: "Đóng gói & bàn giao" },
  { prefix: "/orders/print-template", title: "Thiết lập phiếu in" },
  { prefix: "/orders/videos/record", title: "Quay video đóng hàng" },
  { prefix: "/orders/videos", title: "Video đóng hàng" },
  { prefix: "/orders", title: "Quản lý đơn hàng" },
  // Trang con đứng TRƯỚC "/products" (match tiền tố) — 05/11/2026 tách hub Hàng hóa.
  { prefix: "/products/marketplace", title: "Sản phẩm trên sàn" },
  { prefix: "/products", title: "Tổng kho" },
  { prefix: "/warehouse/sync", title: "Sản phẩm trên sàn" }, // redirect về Sản phẩm trên sàn — tránh nháy tiêu đề lạ
  // Trang con đứng TRƯỚC "/pos" (match tiền tố).
  { prefix: "/pos/sales", title: "Lịch sử bán tại quầy" },
  { prefix: "/pos", title: "Bán tại quầy" },
  { prefix: "/warehouse/returns", title: "Đối soát đơn hoàn" },
  { prefix: "/channels", title: "Cấu hình kết nối" },
  { prefix: "/mappings", title: "Sản phẩm trên sàn" }, // redirect — tránh nháy tiêu đề lạ
  { prefix: "/staff", title: "Quản lý nhân viên" },
  { prefix: "/affiliate", title: "Kiếm Tiền Cùng Hubsell" },
  { prefix: "/settings/general", title: "Cấu hình chung" },
  { prefix: "/settings/other", title: "Cấu hình khác" },
  { prefix: "/invoicing/connect", title: "Kết nối & Xuất hóa đơn" },
  { prefix: "/invoicing/tax-settings", title: "Thuế bổ sung" },
  { prefix: "/invoicing/history", title: "Lịch sử & Báo cáo thuế" },
  { prefix: "/settings", title: "Cấu hình hệ thống" },
  { prefix: "/finance/analytics", title: "Báo cáo dòng tiền" },
  { prefix: "/finance/realized-pnl", title: "Lãi/Lỗ Thực Hiện" },
  { prefix: "/finance/fee-audit", title: "Kiểm toán phí sàn" },
  { prefix: "/finance/expenses", title: "Thu chi vận hành" },
  { prefix: "/finance/debts", title: "Công nợ" },
  { prefix: "/operations-assistant/loss-orders", title: "Cảnh báo & P&L Sản phẩm" },
  { prefix: "/finance/cost-prices", title: "Cấu hình Giá vốn" },
  { prefix: "/warehouse/shipping-alerts", title: "Đối soát phí vận chuyển" },
  { prefix: "/operations-assistant/chat", title: "Trợ lý Chat CSKH" },
  { prefix: "/operations-assistant/reviews", title: "Phản hồi đánh giá đa kênh" },
  // ai-rules = route cũ chỉ chuyển hướng (29/10/2026) — giữ tiêu đề cho nửa giây nhấp nháy
  { prefix: "/operations-assistant/ai-rules", title: "Phản hồi đánh giá đa kênh" },
  { prefix: "/operations-assistant/copy-listing", title: "Sao chép sản phẩm lên nhiều gian" },
  { prefix: "/operations-assistant/flash-sale", title: "Tạo flash sale tự động" },
  { prefix: "/operations-assistant/pricing", title: "Tính giá bán" },
  { prefix: "/koc-marketing/overview", title: "Tổng quan Net-ROI Đa kênh" },
  { prefix: "/koc-marketing/tiktok", title: "TikTok Affiliate & MCN" },
  { prefix: "/koc-marketing/shopee", title: "Shopee Affiliate (AMS)" },
  { prefix: "/koc-marketing/lazada", title: "Lazada Affiliate" },
  { prefix: "/koc-marketing/samples", title: "Quản lý Hàng mẫu & Seeding" },
  { prefix: "/koc-marketing/expenses", title: "Chi phí Booking & Hợp đồng" },
  { prefix: "/ads/tiktok", title: "Trợ lý quảng cáo TikTok" },
  { prefix: "/ads/shopee", title: "Trợ lý quảng cáo Shopee" },
  { prefix: "/ads/lazada", title: "Trợ lý quảng cáo Lazada" },
];

function getPageTitle(pathname: string): string {
  const found = PAGE_TITLES.find((p) => pathname.startsWith(p.prefix));
  return found?.title ?? "Tổng quan";
}

// Những nhóm menu chứa route đang xem — để tự xoè nhóm ra khi điều hướng tới
// trang con của nó (người dùng vẫn cụp tay lại được, xem openMenus bên dưới).
function menusForPath(pathname: string): string[] {
  const labels: string[] = [];
  // So đúng "/orders" hoặc thư mục con — không dính route khác lỡ bắt đầu bằng "/orders…".
  if (pathname === "/orders" || pathname.startsWith("/orders/")) labels.push("Đơn hàng");
  // Cùng thứ tự với NAV_ITEMS rồi NAV_ITEMS_BOTTOM — xem khối chú thích đầu NAV_ITEMS.
  if (
    pathname.startsWith("/products") ||
    pathname.startsWith("/warehouse") ||
    pathname === "/pos" ||
    pathname.startsWith("/pos/")
  )
    labels.push("Quản lý Kho");
  if (pathname.startsWith("/finance")) labels.push("Quản lý Tài chính");
  if (pathname.startsWith("/ads")) labels.push("Trợ lý quảng cáo");
  if (pathname.startsWith("/operations-assistant"))
    labels.push("Trợ lý vận hành");
  if (pathname.startsWith("/koc-marketing"))
    labels.push("Mạng lưới KOC & Marketing");
  if (pathname.startsWith("/invoicing")) labels.push("Hóa đơn & Thuế");
  if (pathname.startsWith("/settings")) labels.push("Cấu hình");
  return labels;
}

/**
 * MÀN BÁN TẠI QUẦY chạy ở BỐ CỤC TẬP TRUNG (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 5): sidebar thu
 * thành ngăn kéo (nút ☰ ở mọi cỡ màn), bỏ các dải nhắc và bong bóng trợ lý, vùng nội dung cao đúng phần còn lại
 * của màn hình và KHÔNG cuộn cả trang — để nút Thanh toán luôn nằm trong tầm mắt ở máy quầy 1366 × 768.
 * Chỉ đúng màn bán; /pos/sales (lịch sử) là trang thường.
 */
const POS_FOCUS_PATH = "/pos";

/** Trang con báo "shop vừa có thêm / bớt gian" (vd chủ shop bấm Bật Bán tại quầy) → shell đọc lại /me. */
export const CHANNELS_CHANGED_EVENT = "hubsell:channels-changed";

// Bố cục chuẩn SaaS: Sidebar dọc + Header mỏng + nội dung chính.
// Kèm Onboarding guard: chưa kết nối gian hàng nào → hiện màn hình chặn.
/**
 * Lần gần nhất khung này hỏi /api/auth/me (biến của cả tab, sống qua các lần khung dựng lại).
 * 27/12/2026, lát S3 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md: tài khoản Hubsell Packing không có gian, không có gói
 * hết hạn, quyền ít đổi — trong 5 phút sau một lượt /me thì dùng bản đã lưu, không hỏi lại. Tài khoản Hubsell KHÔNG đổi.
 */
let lastMeAt = 0;
const PACKING_ME_FRESH_MS = 5 * 60_000;
function packingMeIsFresh(user: AuthUser | null): boolean {
  return isPackingOnly(user) && lastMeAt > 0 && Date.now() - lastMeAt < PACKING_ME_FRESH_MS;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  // Tài khoản Hubsell Packing vừa hỏi /me xong (xem packingMeIsFresh): biết sẵn là không có gian, khỏi màn chờ.
  const [hasChannels, setHasChannels] = useState<boolean | null>(() => (packingMeIsFresh(getStoredUser()) ? false : null));
  // Shop có gian SÀN chưa (gian "Cửa hàng" của quầy không tính) — nuôi dải mời nối sàn cho shop chỉ bán tại quầy.
  const [hasMarketplaceChannel, setHasMarketplaceChannel] = useState(true);
  // Shop đăng ký từ mốc "khách mới" (04/12/2026, máy chủ quyết) mới thấy màn chào hai lựa chọn; shop cũ giữ màn cũ.
  const [onboardingChoice, setOnboardingChoice] = useState(false);
  // Drawer điều hướng trên điện thoại — dưới md sidebar cố định bị ẩn,
  // không có drawer này thì người dùng mobile không đi đâu được ngoài trang hiện tại
  const [mobileOpen, setMobileOpen] = useState(false);
  // Command palette Ctrl+K — state đặt ở shell vì cả phím tắt toàn cục lẫn nút
  // "Tìm nhanh" trên header cùng mở một hộp
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Dark mode: resolvedTheme chỉ đáng tin sau khi mount (SSR không biết
  // localStorage) — chưa mount thì icon nút chuyển phải render trung lập
  // để không lệch hydration
  const { resolvedTheme, setTheme, systemTheme } = useTheme();
  const [themeReady, setThemeReady] = useState(false);
  useEffect(() => {
    setThemeReady(true);
  }, []);
  const isDark = themeReady && resolvedTheme === "dark";

  // Nút mặt trăng trên header. Bẫy đã sửa (anh Trung báo 22/08): next-themes
  // chỉ nhớ MỘT giá trị nên bấm nút này từng ghim cứng "light"/"dark" và lặng
  // lẽ HỦY lựa chọn "Theo hệ thống" trong Cấu hình chung. Giờ khi lựa chọn
  // GỐC là theo hệ thống (themeBaseIsSystem), nút chỉ là GHI ĐÈ TẠM: gạt về
  // đúng chế độ mà máy đang chỉ thì trả lại "system" — Cấu hình giữ nguyên.
  function toggleDisplayMode() {
    const next = isDark ? "light" : "dark";
    if (themeBaseIsSystem() && next === systemTheme) {
      setTheme("system");
      return;
    }
    setTheme(next);
  }
  // openMenus là NGUỒN CHÂN LÝ DUY NHẤT cho việc nhóm nào đang xoè: route chỉ
  // được "gieo" nhóm vào đây lúc mount/điều hướng, KHÔNG ép mở khi render —
  // ép mở là người dùng hết cụp tay được nhóm chứa trang đang xem.
  const [openMenus, setOpenMenus] = useState<Set<string>>(
    () => new Set(menusForPath(pathname))
  );
  // Rê chuột lên link sidebar là nạp sẵn dữ liệu trang đích vào cache React
  // Query — bấm vào hiện số tức thì (lib/prefetch.ts, Tầng 1 kế hoạch UI).
  const queryClient = useQueryClient();
  const prefetch = (href: string) => prefetchRoute(queryClient, href);

  // Điều hướng sang trang con của nhóm đang đóng thì tự xoè nhóm đó ra —
  // chỉ THÊM vào state nên không phá thao tác cụp tay trước đó của người dùng.
  useEffect(() => {
    setOpenMenus((prev) => {
      const labels = menusForPath(pathname);
      if (labels.every((l) => prev.has(l))) return prev;
      const next = new Set(prev);
      labels.forEach((l) => next.add(l));
      return next;
    });
  }, [pathname]);

  function toggleMenu(label: string) {
    setOpenMenus((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  const checkStatus = useCallback(async () => {
    try {
      const res = await fetchMe();
      lastMeAt = Date.now();
      setStoredUser(res.user);
      setUser(res.user);
      setHasChannels(res.hasChannels);
      // Máy chủ bản cũ chưa trả trường này → coi như đã có gian sàn (không hiện dải mời oan).
      setHasMarketplaceChannel(res.hasMarketplaceChannel ?? true);
      setOnboardingChoice(res.onboardingChoice === true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login");
        return;
      }
      // Lỗi khác (máy chủ tắt): coi như đã có kênh để không chặn nhầm,
      // các trang sẽ tự hiển thị lỗi kết nối máy chủ.
      setHasChannels(true);
    }
  }, [router]);

  useEffect(() => {
    // Khung này dựng lại mỗi khi sang một nhóm trang khác (mỗi nhóm một layout). Tài khoản Hubsell Packing đi lại giữa
    // Video / Nhân viên / Tài khoản thì mỗi lần là một lượt /me vào phần lõi — bỏ qua nếu vừa hỏi (lát S3).
    if (packingMeIsFresh(getStoredUser())) return;
    checkStatus();
  }, [checkStatus]);

  // Chưa có gian hàng: refetch /me mỗi lần chuyển trang — người dùng vừa kết
  // nối bên /channels xong điều hướng đi là hệ thống mở khoá ngay, không cần
  // F5 (AppShell là layout bền, mount một lần cho cả phiên).
  const hasChannelsRef = useRef(hasChannels);
  useEffect(() => {
    hasChannelsRef.current = hasChannels;
  }, [hasChannels]);
  // Tài khoản Hubsell Packing không bao giờ có gian nên điều kiện trên luôn đúng với họ: mỗi lần chuyển trang là một
  // lượt /me vô ích vào phần lõi (lát S3 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md). Họ chỉ cần /me lúc mở.
  const packingOnlyRef = useRef(false);
  useEffect(() => {
    packingOnlyRef.current = isPackingOnly(user);
  }, [user]);
  useEffect(() => {
    if (hasChannelsRef.current === false && !packingOnlyRef.current) checkStatus();
  }, [pathname, checkStatus]);

  // Chủ shop rút quyền giữa phiên → apiFetch phát sự kiện này khi gặp 403
  // PERMISSION_DENIED. Refetch /me để sidebar cập nhật ngay theo quyền mới.
  useEffect(() => {
    const onDenied = () => {
      checkStatus();
    };
    window.addEventListener("hubsell:permission-denied", onDenied);
    // Chủ shop vừa bật Bán tại quầy (gian "Cửa hàng" ra đời) → mở khóa app ngay, không cần F5.
    window.addEventListener(CHANNELS_CHANGED_EVENT, onDenied);
    return () => {
      window.removeEventListener("hubsell:permission-denied", onDenied);
      window.removeEventListener(CHANNELS_CHANGED_EVENT, onDenied);
    };
  }, [checkStatus]);

  // Trang con đổi user (thẻ Thông tin liên hệ lưu SĐT…) báo lên qua
  // notifyUserChanged → shell cập nhật state để header/dải nhắc đổi ngay.
  useEffect(() => {
    const onUserChanged = (e: Event) => {
      const u = (e as CustomEvent<AuthUser>).detail;
      if (u) setUser(u);
    };
    window.addEventListener("hubsell:user-changed", onUserChanged);
    return () => window.removeEventListener("hubsell:user-changed", onUserChanged);
  }, []);

  // Dải mời bổ sung SĐT đang hiện thì dải app di động nhường (không xếp chồng).
  const [phoneNudge, setPhoneNudge] = useState<PhoneNudgeState>("hidden");

  // Chuyển trang xong thì tự đóng drawer — người dùng bấm menu là muốn đi,
  // không muốn phải đóng tay
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Khu điều hành Hubsell không có trang Tổng quan shop — vào "/" (bookmark
  // cũ, gõ tay) thì đưa về trang chủ của khu điều hành (/staff hoặc /admin).
  useEffect(() => {
    if (pathname === "/" && isPlatformWorkspace(user)) {
      router.replace(homePathFor(user));
    }
  }, [pathname, user, router]);

  // Cùng một luật hiển thị cho cả khu làm việc lẫn khu chân sidebar:
  // adminOnly → chỉ chủ shop; perm → tra cây quyền (chủ shop luôn qua);
  // nhóm có children thì lọc từng trang con theo lá — nhân viên chỉ được
  // "Báo cáo dòng tiền" sẽ thấy nhóm Tài chính đúng MỘT mục con.
  const visible = (i: NavItem) =>
    user !== null &&
    !i.hidden &&
    (!i.adminOnly || isAdmin(user)) &&
    (!i.platformOnly || user.isPlatformAdmin === true) &&
    (!i.perm || can(user, i.perm));
  const visibleChildren = (i: NavItem): NavItem => {
    if (!i.children) return i;
    const children = i.children
      .filter(
        (c) =>
          !c.hidden &&
          (!c.adminOnly || isAdmin(user)) &&
          (isAdmin(user) || !c.perm || can(user, c.perm))
      )
      // Cổng tính năng chưa mở với tài khoản này → vẽ như mục khóa (mờ + ổ khóa).
      .map((c) =>
        c.feature && featureState(user, c.feature) === "locked" ? { ...c, locked: true } : c
      );
    return { ...i, children };
  };
  // Không gian điều hành Hubsell → thay trọn bộ menu bằng sidebar HQ.
  const hqWorkspace = isPlatformWorkspace(user);
  // Tài khoản Hubsell Packing (máy chủ quyết theo gói, lib/packing.ts) → menu gọn, không màn mời nối gian.
  const packingOnly = !hqWorkspace && isPackingOnly(user);
  // Đang đứng ở trang Hubsell (đường dẫn cũ, gõ tay) → đưa về trang video; trong lúc chờ chuyển không dựng trang đó.
  // Tài khoản Hubsell hết hạn đang ở giao diện gọn (lát 2): vẫn phải vào được trang Gói dịch vụ để gia hạn.
  const hubsellExpired = packingOnly && hubsellStateOf(user) === "expired";
  const packingMisplaced = packingOnly && !isPackingAllowedPath(pathname, hubsellExpired);
  const brandLogo = packingOnly ? PACKING_LOGO : HUBSELL_LOGO;
  useEffect(() => {
    if (packingMisplaced) router.replace(PACKING_HOME_PATH);
  }, [packingMisplaced, router]);

  // Trạng thái trần gói (GĐ2): nuôi banner cảnh báo + màn khóa tầng giá trị
  // gia tăng. Nhân viên cũng cần (màn khóa phải giải thích được vì sao),
  // khu HQ thì không — văn phòng công ty không có thuê bao.
  // Tài khoản Hubsell Packing: gói PACKING không có kỳ hạn, không có trần đơn → không có gì để nhắc hay khóa, không
  // hỏi gói định kỳ (lát S3). Trang Tài khoản tự hỏi khi khách mở.
  const { data: planState } = useMyPlan(user !== null && !hqWorkspace && !packingOnly);
  const planLocked = planState !== undefined && !planState.exempt && planState.locked;
  const items = (hqWorkspace ? NAV_ITEMS_HQ : packingOnly ? NAV_ITEMS_PACKING : NAV_ITEMS)
    .filter(visible)
    .map(visibleChildren)
    .filter((i) => !i.children || i.children.length > 0);
  const bottomItems = (hqWorkspace ? NAV_ITEMS_HQ_BOTTOM : packingOnly ? NAV_ITEMS_PACKING_BOTTOM : NAV_ITEMS_BOTTOM)
    .filter(visible)
    .map(visibleChildren)
    .filter((i) => !i.children || i.children.length > 0);

  function handleLogout() {
    clearToken();
    router.replace("/login");
  }

  // Đang kiểm tra trạng thái — hiện spinner nhẹ để tránh nháy nội dung
  if (hasChannels === null || packingMisplaced) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/40">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Chưa có gian nào → chặn các trang khác, hiện màn chào mừng. Chủ shop đăng ký từ mốc "khách mới" (04/12/2026,
  // anh Trung: "chỉ áp dụng cho khách mới sau thời điểm push") được CHỌN: "Bán trên sàn" → /channels liên kết
  // shop THẬT; "Bán tại cửa hàng" → bật gian "Cửa hàng" rồi vào Tổng kho. Chủ shop cũ giữ màn "Liên kết gian
  // hàng ngay" (đã bỏ nút tạo gian giả lập; 28/10 bỏ luôn video hướng dẫn chạy trước nút). TRỪ:
  //  - trang /channels (kể cả callback OAuth con): phải mở được thì mới kết
  //    nối được — chặn nốt là người dùng không có đường nào thoát;
  //  - khu điều hành Hubsell: văn phòng công ty không bao giờ liên kết sàn —
  //    không bỏ điều kiện này là chủ nền tảng bị màn "kết nối gian hàng" chặn đứng.
  //  - màn Bán tại quầy với người có quyền bán (03/12/2026, anh Trung chốt R22: shop CHƯA nối sàn vẫn bán tại
  //    quầy được) — chính màn đó có nút "Bật Bán tại quầy" cho chủ shop; chặn ở đây là không ai tới được nút.
  const onConnectPage =
    pathname === "/channels" || pathname.startsWith("/channels/");
  const canPos = user !== null && can(user, "warehouse.pos");
  const onPosPage = canPos && (pathname === "/pos" || pathname.startsWith("/pos/"));
  //  - tài khoản Hubsell Packing (26/12/2026): chỉ quay video, không bao giờ nối gian — màn này không dành cho họ.
  //  - tài khoản vừa mở Hubsell từ Hubsell Packing (lát 2) đang đứng ở trang video: họ quay video TRƯỚC khi có gian, mở
  //    Hubsell không được làm họ mất lối vào chỗ đang làm việc. Chỉ nhóm này (cờ videoRematch của máy chủ) được vào.
  const openedFromPacking = user?.features?.videoRematch === true;
  const onVideoPage = openedFromPacking && (pathname === PACKING_HOME_PATH || pathname.startsWith(`${PACKING_HOME_PATH}/`));
  if (!hasChannels && !hqWorkspace && !packingOnly && !onConnectPage && !onPosPage && !onVideoPage) {
    return (
      <OnboardingOverlay
        isAdmin={user?.role === "ADMIN"}
        choice={onboardingChoice}
        videosHref={openedFromPacking ? PACKING_HOME_PATH : undefined}
        onGoConnect={() => router.replace("/channels")}
        onChooseStore={async () => {
          // Gian "Cửa hàng" là thứ mở khóa các đường Tổng kho (máy chủ gác "phải có gian"); gọi lại nhiều lần vẫn
          // chỉ có một gian. Đổi trang trước rồi mới đọc lại /me: màn này gỡ ra là Tổng kho hiện ngay, không
          // nháy qua trang đang đứng.
          await enablePos();
          router.replace("/products");
          await checkStatus();
        }}
        // Lối phụ sang Bán tại quầy: nhân viên, và chủ shop CŨ (màn cũ có dòng "Chỉ bán tại cửa hàng?"). Chủ shop
        // mới đã có hẳn thẻ "Bán tại cửa hàng" nên không cần.
        onGoPos={canPos && (user?.role !== "ADMIN" || !onboardingChoice) ? () => router.push("/pos") : undefined}
        onLogout={() => router.replace("/login")}
      />
    );
  }
  const posFocus = pathname === POS_FOCUS_PATH;

  // Vẽ MỘT mục menu — tách hàm để khu làm việc và khu chân sidebar (Cấu hình /
  // Hệ thống) dùng chung một kiểu dáng, không bao giờ lệch nhau.
  const renderNavItem = (item: NavItem) => {
    // ----- Mục có MENU CON (ví dụ: Quản lý Tài chính) -----
    if (item.children) {
      const groupActive = item.children.some((c) =>
        pathname.startsWith(c.href)
      );
      // href khớp DÀI NHẤT với đường dẫn hiện tại (khớp đúng hoặc là tiền tố thư mục).
      const activeChildHref = item.children
        .filter((c) => pathname === c.href || pathname.startsWith(c.href + "/"))
        .sort((a, b) => b.href.length - a.href.length)[0]?.href;
      // groupActive chỉ dùng để TÔ MÀU nhãn nhóm; trạng thái xoè/cụp
      // do openMenus quyết định hoàn toàn — trước đây `|| groupActive`
      // ép nhóm chứa trang đang xem luôn mở, bấm không cụp lại được.
      const open = openMenus.has(item.label);
      return (
        <div key={item.label}>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => toggleMenu(item.label)}
            className={cn(
              // text-left: button mặc định canh GIỮA — nhãn dài xuống
              // 2 dòng (vd "Quản lý Tài chính" trên drawer hẹp) sẽ bị
              // canh giữa lộn xộn nếu không ép canh trái.
              NAV_ITEM_BASE,
              groupActive ? NAV_ITEM_ACTIVE_TEXT : NAV_ITEM_IDLE,
              // Nhóm đang CỤP mà chứa trang hiện hành → nhận pill nền y
              // như mục thường (hết cảnh active "nửa vời" chỉ đậm chữ);
              // lúc XOÈ thì nhường pill cho mục con đang chọn bên dưới,
              // tránh hai pill chồng nhau trong cùng một nhóm.
              groupActive && !open && "bg-sidebar-active-bg"
            )}
          >
            <NavIcon name={item.icon} filled={groupActive} />
            <span className="min-w-0 flex-1">{item.label}</span>
            <ChevronDown
              className={cn(
                "size-4 shrink-0 transition-transform",
                open && "rotate-180"
              )}
            />
          </button>
          {open && (
            <div className="mt-1.5 space-y-1 border-l pl-4 ml-5">
              {item.children.map((child) => {
                // Mục con sáng đèn = mục có href KHỚP DÀI NHẤT trong nhóm (05/11/2026):
                // "/products" là cha của "/products/marketplace" — so tiền tố đơn thuần
                // thì đứng ở Sản phẩm trên sàn cả hai mục cùng sáng.
                const childActive = activeChildHref === child.href;
                if (child.locked) {
                  return (
                    <span
                      key={child.href}
                      aria-disabled
                      title="Tính năng đang hoàn thiện — chưa mở"
                      className="flex cursor-not-allowed items-center gap-2 rounded-lg px-3 py-2 text-sm font-normal text-muted-foreground/60"
                    >
                      <span className="min-w-0 flex-1">{child.label}</span>
                      <Lock className="size-3.5 shrink-0" />
                    </span>
                  );
                }
                return (
                  <Link
                    key={child.href}
                    href={child.href}
                    onMouseEnter={() => prefetch(child.href)}
                    onFocus={() => prefetch(child.href)}
                    className={cn(
                      "relative block rounded-lg px-3 py-2 text-sm transition-colors",
                      childActive
                        ? "bg-sidebar-active-bg font-medium text-sidebar-active-text"
                        : "font-normal text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {/* Vạch neo thị giác — nét dọc mảnh sát cạnh trái của mục đang chọn */}
                    {childActive && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-sidebar-active-border"
                      />
                    )}
                    {child.label}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    // ----- Mục thường -----
    // "/" và "/admin" là CHA của các route khác cùng tiền tố → phải khớp
    // tuyệt đối, không thì "Tổng quan" sáng đèn cả khi đang ở /admin/finance.
    const active =
      item.exact || item.href === "/" || item.href === "/admin"
        ? pathname === item.href
        : pathname.startsWith(item.href!);
    return (
      <Link
        key={item.href}
        href={item.href!}
        onMouseEnter={() => prefetch(item.href!)}
        onFocus={() => prefetch(item.href!)}
        className={cn(
          NAV_ITEM_BASE,
          active
            ? cn("bg-sidebar-active-bg", NAV_ITEM_ACTIVE_TEXT)
            : NAV_ITEM_IDLE
        )}
      >
        {/* Kiểu YouTube Studio: mục active = pill nền + icon FILLED
            (glyph filled thật của Material Symbols — chi tiết trong
            icon vẫn khoét trắng, không phải silhouette). Vạch neo bỏ
            ở tầng này — icon filled là tín hiệu chính; menu con
            (không có icon) vẫn giữ vạch neo. */}
        <NavIcon name={item.icon} filled={active} />
        {item.label}
      </Link>
    );
  };

  // Ruột sidebar (logo + menu + chân) — desktop và drawer mobile dùng chung
  // một khối để hai bên không bao giờ lệch nhau khi thêm mục mới
  const sidebarInner = (
    <>
        <Link
          href={homePathFor(user)}
          className="flex items-center gap-3 border-b px-5 py-4"
        >
          {/* unoptimized: giữ độ nét từ bản gốc 417px (xem chú thích ở /login) */}
          <Image
            src={brandLogo.src}
            alt={brandLogo.alt}
            width={brandLogo.size}
            height={brandLogo.size}
            unoptimized
            className="size-10 shrink-0 rounded-xl"
          />
          <div className="min-w-0">
            <p className="text-base font-bold leading-tight tracking-tight">
              {packingOnly ? "Hubsell Packing" : "Hubsell"}
            </p>
            <p className="truncate text-xs leading-tight text-muted-foreground">
              {hqWorkspace ? "Điều hành Hubsell" : packingOnly ? "Quay video đóng hàng" : "Trợ lý quảng cáo đa sàn"}
            </p>
          </div>
        </Link>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {items.map(renderNavItem)}
        </nav>

        {/* Khu CHÂN SIDEBAR: Cấu hình & Hệ thống ghim sát đáy (nav flex-1 bên
            trên đẩy khối này xuống), kẻ phân cách tách hẳn khỏi khu làm việc.
            Vai trò không thấy mục nào (SALES/WAREHOUSE) thì ẩn luôn đường kẻ. */}
        {bottomItems.length > 0 && (
          <div className="space-y-0.5 border-t px-3 py-3">
            {bottomItems.map(renderNavItem)}
          </div>
        )}

        {/* Tài khoản ở giao diện gọn: lối sang Hubsell đầy đủ (lát 2, components/packing/product-switch.tsx) — "Mở Hubsell"
            cho tài khoản chỉ quay video, "Gia hạn Hubsell" cho tài khoản Hubsell hết hạn. Chỉ chủ shop: nhân viên không
            quyết việc này. */}
        {packingOnly && user && isAdmin(user) && !user.staffUsername && <PackingSidebarCta user={user} />}

        <div className="border-t p-4">
          <p className="text-center text-xs text-muted-foreground">
            Hubsell © 2026
          </p>
        </div>
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      {/* ===== SIDEBAR DỌC BÊN TRÁI (desktop) ===== */}
      {/* Nền trắng của sidebar tự tách khỏi nền slate-50 của trang; viền phải
          làm mờ đi để ranh giới tinh tế thay vì một nét xám cứng. */}
      {/* Màn bán tại quầy (posFocus): không có sidebar cố định — mở bằng nút ☰ như trên điện thoại. */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-slate-200/60 bg-card",
          !posFocus && "md:flex"
        )}
      >
        {sidebarInner}
      </aside>

      {/* ===== DRAWER ĐIỀU HƯỚNG (mobile, dưới md; màn bán tại quầy: mọi cỡ màn) ===== */}
      {mobileOpen && (
        <div className={cn("fixed inset-0 z-50", !posFocus && "md:hidden")}>
          {/* Lớp phủ mờ — chạm ra ngoài để đóng */}
          <div
            className="absolute inset-0 bg-foreground/30"
            aria-hidden
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-slate-200/60 bg-card shadow-xl">
            {sidebarInner}
          </aside>
        </div>
      )}

      {/* ===== KHU VỰC BÊN PHẢI: HEADER + NỘI DUNG ===== */}
      <div className={cn("flex flex-col", posFocus ? "h-dvh overflow-hidden" : "min-h-screen md:pl-64")}>
        {/* Màn bán tại quầy: thanh đầu thấp hơn (48 px) để nhường chiều cao cho danh sách hàng của hóa đơn. */}
        <header
          className={cn(
            "sticky top-0 z-30 flex items-center justify-between gap-3 border-b bg-card/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-card/80 md:px-6",
            posFocus ? "h-12" : "h-16"
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="outline"
              size="icon-sm"
              className={cn("shrink-0", !posFocus && "md:hidden")}
              aria-label="Mở menu điều hướng"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="size-5" />
            </Button>
            <h1 className={cn(TEXT_PAGE_TITLE, "truncate")}>
              {getPageTitle(pathname)}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            {/* Nút mở command palette — bản pill kèm phím tắt trên desktop,
                thu về icon kính lúp trên màn hẹp */}
            <Button
              variant="outline"
              size="sm"
              className="hidden font-normal text-muted-foreground sm:flex"
              onClick={() => setPaletteOpen(true)}
            >
              <SearchIcon className="size-4" />
              Tìm nhanh
              <kbd className="ml-1 rounded border bg-muted px-1.5 py-px font-mono text-[10px]">
                Ctrl K
              </kbd>
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className="sm:hidden"
              aria-label="Tìm nhanh (Ctrl+K)"
              onClick={() => setPaletteOpen(true)}
            >
              <SearchIcon className="size-5" />
            </Button>
            {/* Chuông thông báo (Tầng 3) — GĐ1 chỉ chủ shop; khu điều hành HQ
                không có (sự kiện toàn là nghiệp vụ shop) */}
            {user && isAdmin(user) && !hqWorkspace && <NotificationBell light={packingOnly} />}
            {/* Chuyển nhanh sáng ↔ tối; chỉnh chi tiết (kèm "Theo hệ thống")
                nằm ở Cấu hình chung → Giao diện */}
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={isDark ? "Chuyển giao diện sáng" : "Chuyển giao diện tối"}
              onClick={toggleDisplayMode}
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            {/* Đăng xuất nằm TRONG menu avatar (và trong command palette) —
                header không bày nút trần cho gọn */}
            {user && (
              <UserAvatarMenu
                user={user}
                onUserChange={(u) => {
                  setStoredUser(u);
                  setUser(u);
                }}
                onLogout={handleLogout}
              />
            )}
          </div>
        </header>

        {/* Dải cảnh báo gian mất kết nối — bám TRẠNG THÁI nên không trôi như
            chuông; chỉ chủ shop (nhân viên không nối lại được), khu HQ không
            có gian sàn. Không sticky: đầu trang nào cũng thấy nhưng cuộn
            xuống làm việc thì không án ngữ. */}
        {user && isAdmin(user) && !hqWorkspace && !posFocus && !packingOnly && <ChannelDisconnectedBanner />}
        {/* Gói Hubsell hết hạn → giao diện gọn: nói rõ vì sao và đường gia hạn, ở mọi trang (lát 2). */}
        {hubsellExpired && user && <HubsellExpiredBanner staff={!isAdmin(user) || !!user.staffUsername} />}

        {/* Dải cảnh báo trần gói (GĐ2) — cùng triết lý bám trạng thái; chỉ
            chủ shop vì nhân viên không nâng gói được. */}
        {/* Tài khoản Hubsell hết hạn đang ở giao diện gọn (lát 2) có dải báo riêng ngay dưới — nói rõ video vẫn dùng được
            và đường gia hạn; không hiện thêm dải "gói đã hết hạn" chung để khỏi hai dải cùng một ý. */}
        {user && isAdmin(user) && !hqWorkspace && !posFocus && !hubsellExpired && <PlanQuotaBanner />}

        {/* Shop CHỈ bán tại quầy (đã bật quầy, chưa nối sàn nào): dải mời nối sàn thay cho màn chặn toàn trang —
            03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22. Gạt đi là thôi hẳn. */}
        {user && isAdmin(user) && !hqWorkspace && !posFocus && hasChannels && !hasMarketplaceChannel && (
          <PosOnlyShopBand userId={user.id} />
        )}

        {/* Dải mời bổ sung SĐT (anh Trung 27/09): chủ shop vào bằng Google
            chưa có số → mời nhập ngay trên dải; lưu hoặc X là hết. CHỈ hiện
            trong khu Cấu hình / Gói / Kiếm Tiền Cùng Hubsell (nơi khách đi tìm
            hỗ trợ), tự ẩn ở /settings/general và khu HQ. */}
        {user && !posFocus && (
          <PhoneNudgeBand
            user={user}
            hqWorkspace={hqWorkspace}
            onUserChange={(u) => {
              setStoredUser(u);
              setUser(u);
            }}
            onStateChange={setPhoneNudge}
          />
        )}

        {/* Thông báo app điện thoại (anh Trung 25/09; 14/10 đổi sang "đã có
            trên Google Play", iPhone chờ Apple): khách cần biết tải ở đâu / làm được gì.
            Mọi tài khoản shop (kho cũng có màn quét), tự tắt bằng ô tích.
            Nhường chỗ khi dải SĐT đang hiện. */}
        {user && !hqWorkspace && !posFocus && phoneNudge === "hidden" && <MobileAppLaunchNotice />}

        {/* Bung rộng theo màn hình (không khoá max-width) để các bảng dữ liệu
            tận dụng tối đa không gian — chuẩn layout ERP như Salework. */}
        <main className={cn("w-full flex-1", posFocus ? "flex min-h-0 flex-col" : "px-4 py-5 md:px-6 md:py-6 lg:px-8")}>
          {/* key={pathname}: mỗi lần điều hướng remount khối này để chạy lại
              page-enter (mờ dần + trồi nhẹ) — đổi query string không kích hoạt
              vì pathname không chứa query, bộ lọc trên cùng trang không nháy */}
          <div
            key={pathname}
            className={cn("animate-page-enter motion-reduce:animate-none", posFocus && "flex min-h-0 flex-1 flex-col")}
          >
            {/* Màn khóa tầng giá trị gia tăng (GĐ2): backend đã chặn 403 ở
                mount — lớp này chỉ để trang khóa hiện màn tử tế thay vì lỗi.
                planState chưa về / lỗi mạng → render bình thường (fail-open,
                cùng triết lý backend). */}
            {planState && planLocked && !hqWorkspace && isPlanGatedPath(pathname) ? (
              <PlanLockedScreen
                data={planState}
                isShopAdmin={user !== null && isAdmin(user)}
              />
            ) : (
              children
            )}
          </div>
        </main>
      </div>

      {/* Video đóng hàng: vào trang nào cũng gửi tiếp video đang chờ + cứu clip quay dở (không vẽ gì; chỉ chạy
          khi tài khoản đã mở tính năng) */}
      <PackVideoQueueResume />

      {/* Command palette Ctrl+K — nhận đúng cây menu ĐÃ lọc quyền ở trên */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        items={[...items, ...bottomItems]}
        onLogout={handleLogout}
      />

      {/* Trợ lý Hubsell — bong bóng chat nổi mọi trang, sống xuyên chuyển trang
          (nằm NGOÀI khối key={pathname}). GĐ1 chỉ CHỦ SHOP shop thường, cùng
          điều kiện với chuông thông báo. */}
      {/* planLocked: /api/assistant cũng bị khóa — giấu bong bóng thay vì để
          khách chat vào tường lỗi 403; banner + màn khóa đã giải thích đủ. */}
      {/* Màn bán tại quầy: bong bóng nằm đúng chỗ nút Thanh toán → giấu. */}
      {/* Tài khoản Hubsell Packing: trợ lý trả lời về đơn / quảng cáo / tài chính — không có gì để hỏi → giấu. */}
      {user && isAdmin(user) && !hqWorkspace && !packingOnly && !planLocked && !posFocus && <AssistantWidget />}
    </div>
  );
}
