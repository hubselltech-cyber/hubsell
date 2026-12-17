import type { Metadata } from "next";
import { ThemeProvider } from "next-themes";
import { QueryProvider } from "@/components/shell/query-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";
import "@/styles/fonts.css";
// Bộ icon Material Symbols (Rounded) — variable font có trục FILL: sidebar
// đổi icon outline ↔ filled khi active đúng kiểu YouTube Studio.
import "material-symbols/rounded.css";

// Inter có bộ ký tự TIẾNG VIỆT đầy đủ; Geist (dùng trước đó) thiếu nên chữ có dấu rơi về font hệ
// thống, hai font trộn trên cùng một dòng. Geist Mono chỉ dùng cho mã SKU / token / mã vận đơn.
// Font nằm trong public/fonts (khai báo ở styles/fonts.css); các tệp dưới đây tải trước để chữ không nháy.
const PRELOAD_FONTS = ["inter-latin", "inter-vietnamese", "inter-latin-ext", "geist-mono-latin"];

export const metadata: Metadata = {
  // 15/10/2026 anh Trung chốt định vị lại: Trợ lý quảng cáo đa sàn.
  title: "Hubsell — Trợ lý quảng cáo đa sàn",
  description: "Trợ lý quảng cáo đa sàn Shopee, Lazada, TikTok Shop — trên nền đơn, kho, dòng tiền trọn bộ",
};

// Áp theme TRƯỚC KHI render (chống nháy màu mặc định khi F5): đọc lựa chọn từ
// localStorage, hợp lệ thì gắn lên <html data-theme>, rác/không có → monochrome.
// Phải là script inline chứ không phải useEffect — effect chạy SAU paint đầu
// tiên, người dùng theme indigo sẽ thấy giao diện chớp đen/trắng một nhịp.
// Danh sách id hợp lệ phải khớp ThemeId trong lib/theme.ts.
const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem("hubsell-theme");document.documentElement.setAttribute("data-theme",t==="indigo"||t==="emerald"?t:"monochrome")}catch(e){document.documentElement.setAttribute("data-theme","monochrome")}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: data-theme được script gắn trước khi React
    // hydrate nên khác markup server — khác biệt này là chủ đích, không phải bug.
    <html
      lang="vi"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        {PRELOAD_FONTS.map((name) => (
          <link key={name} rel="preload" href={`/fonts/v1/${name}.woff2`} as="font" type="font/woff2" crossOrigin="anonymous" />
        ))}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {/* Dark mode do next-themes quản lý: gắn class `dark` lên <html> trước
            paint (script tự chèn, chống nháy trắng), lưu localStorage
            "hubsell-theme-mode". Mặc định SÁNG để khách cũ không bị đổi bất
            ngờ; "system" là lựa chọn chủ động trong Cấu hình chung. KHÁC với
            data-theme (accent monochrome/indigo/emerald) do script phía trên
            quản lý — hai trục độc lập, phối tự do. */}
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          storageKey="hubsell-theme-mode"
          disableTransitionOnChange
        >
          {/* Tầng cache dữ liệu React Query (Tầng 1 kế hoạch UI): quay lại
              trang cũ hiện ngay số trong cache rồi âm thầm refetch. */}
          <QueryProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </QueryProvider>
          <Toaster richColors position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
