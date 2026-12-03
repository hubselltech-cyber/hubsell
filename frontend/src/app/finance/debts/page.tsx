"use client";

import { Suspense } from "react";

import { DebtsPage } from "@/components/finance/debts/debts-page";
import { AppShell } from "@/components/shell/app-shell";

// CÔNG NỢ — /finance/debts (lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24). Trang chỉ gắn màn vào khung app;
// mọi khối nằm ở components/finance/debts.
// Suspense: DebtsPage đọc useSearchParams (?tab=, ?customer=).
export default function FinanceDebtsPage() {
  return (
    <AppShell>
      <Suspense>
        <DebtsPage />
      </Suspense>
    </AppShell>
  );
}
