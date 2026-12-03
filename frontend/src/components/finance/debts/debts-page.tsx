"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { CustomerDebtsTab } from "@/components/finance/debts/customer-debts-tab";
import { CustomerLedger } from "@/components/finance/debts/customer-ledger";
import { SupplierDebtsTab } from "@/components/finance/debts/supplier-debts-tab";
import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { getStoredUser } from "@/lib/api";
import { can } from "@/lib/permissions";

type Tab = "customers" | "suppliers";

/**
 * MÀN CÔNG NỢ — /finance/debts (lát 2, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24), mục con của
 * Quản lý Tài chính, lá quyền `finance.debts`. Hai tab: Khách hàng (phải thu — sổ nợ từ Bán tại quầy) và Nhà cung
 * cấp (phải trả — đọc lại số còn nợ trên phiếu nhập của Tổng kho).
 *
 * Tab và khách đang mở nằm trên ĐỊA CHỈ (?tab=suppliers, ?customer=<id>): gửi được đường dẫn cho kế toán, bấm Back
 * của trình duyệt quay đúng về danh sách.
 */
export function DebtsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "suppliers" ? "suppliers" : "customers";
  const customerId = tab === "customers" ? params.get("customer") : null;

  // Quyền đọc sau khi gắn vào trang (localStorage không có lúc dựng phía máy chủ).
  const [allowed, setAllowed] = React.useState<boolean | null>(null);
  React.useEffect(() => setAllowed(can(getStoredUser(), "finance.debts")), []);

  const go = React.useCallback(
    (next: { tab?: Tab; customer?: string | null }, replace = false) => {
      const qs = new URLSearchParams();
      const t = next.tab ?? tab;
      if (t === "suppliers") qs.set("tab", "suppliers");
      if (t === "customers" && next.customer) qs.set("customer", next.customer);
      const url = qs.toString() ? `${pathname}?${qs.toString()}` : pathname;
      if (replace) router.replace(url);
      else router.push(url);
    },
    [router, pathname, tab]
  );

  if (allowed === false) return <AccessDenied />;

  return (
    <div className="space-y-5 pb-10">
      <PageHeaderBand>
        <p className="text-sm text-muted-foreground">Khách đang nợ shop bao nhiêu, shop đang nợ nhà cung cấp bao nhiêu — thu và trả ngay tại đây.</p>
        <PageTabs<Tab>
          ariaLabel="Loại công nợ"
          className="mt-2 border-b-0"
          tabs={[
            { key: "customers", label: "Khách hàng nợ" },
            { key: "suppliers", label: "Nợ nhà cung cấp" },
          ]}
          value={tab}
          onChange={(t) => go({ tab: t, customer: null }, true)}
        />
      </PageHeaderBand>

      {allowed === null ? null : tab === "suppliers" ? (
        <SupplierDebtsTab />
      ) : customerId ? (
        <CustomerLedger key={customerId} customerId={customerId} onBack={() => go({ customer: null })} />
      ) : (
        <CustomerDebtsTab onOpen={(id) => go({ customer: id })} />
      )}
    </div>
  );
}
