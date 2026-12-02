"use client";

import { PosScreen } from "@/components/pos/pos-screen";
import { AppShell } from "@/components/shell/app-shell";

// BÁN TẠI QUẦY — /pos (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md). Trang chỉ gắn màn bán vào khung app; AppShell nhận
// ra đường dẫn này và chuyển sang bố cục tập trung (sidebar thu thành ngăn kéo, không cuộn cả trang).
// Mọi khối giao diện nằm ở components/pos, phép tính ở lib/pos-*.
export default function PosPage() {
  return (
    <AppShell>
      <PosScreen />
    </AppShell>
  );
}
