"use client";

import { PosSalesScreen } from "@/components/pos/sales/pos-sales-screen";
import { AppShell } from "@/components/shell/app-shell";

// LỊCH SỬ BÁN TẠI QUẦY — /pos/sales (lát 1c, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23). Trang thường của app
// (có sidebar), khác màn bán /pos là bố cục tập trung. Mọi khối nằm ở components/pos/sales.
export default function PosSalesPage() {
  return (
    <AppShell>
      <PosSalesScreen />
    </AppShell>
  );
}
