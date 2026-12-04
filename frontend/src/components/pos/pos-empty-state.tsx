"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2, PackagePlus, Store } from "lucide-react";
import { toast } from "sonner";

import { CHANNELS_CHANGED_EVENT } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { apiErrorMessage, enablePos, type PosContext } from "@/lib/api";

/**
 * MÀN CHỜ của Bán tại quầy khi chưa bán được (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 22):
 *  · chủ shop CHƯA có gian nào → một nút "Bật Bán tại quầy" (tạo gian "Cửa hàng", mở khóa Tổng kho để thêm hàng);
 *  · đã có gian nhưng chưa có sản phẩm đang bán → mời thêm sản phẩm;
 *  · thu ngân → nói rõ phải nhờ chủ shop, không bày nút mình không bấm được.
 */
export function PosEmptyState({ ctx, onChanged }: { ctx: PosContext; onChanged: () => void }) {
  const [enabling, setEnabling] = React.useState(false);

  async function enable() {
    setEnabling(true);
    try {
      await enablePos();
      // Shell đọc lại /me: màn chặn "kết nối gian hàng" thôi hiện, sidebar mở Tổng kho.
      window.dispatchEvent(new Event(CHANNELS_CHANGED_EVENT));
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa bật được Bán tại quầy."));
    } finally {
      setEnabling(false);
    }
  }

  let icon = <Store className="size-7 text-primary" />;
  let title: string;
  let text: string;
  let actions: React.ReactNode;

  if (!ctx.isOwner) {
    title = "Cửa hàng chưa có sản phẩm để bán";
    text = "Nhờ chủ shop thêm sản phẩm ở Tổng kho. Thêm xong, bấm Tải lại là bán được.";
    actions = (
      <Button variant="outline" onClick={onChanged}>
        Tải lại
      </Button>
    );
  } else if (!ctx.hasAnyChannel) {
    title = "Bán tại quầy cho cửa hàng của bạn";
    text =
      "Bật một lần để tạo gian “Cửa hàng”. Sau đó thêm sản phẩm ở Tổng kho là bán được ngay: hóa đơn tự trừ tồn kho và vào báo cáo Lãi/Lỗ. Chưa cần nối sàn nào.";
    actions = (
      <Button size="lg" onClick={() => void enable()} disabled={enabling}>
        {enabling ? <Loader2 className="size-4 animate-spin" /> : <Store className="size-4" />}
        Bật Bán tại quầy
      </Button>
    );
  } else {
    icon = <PackagePlus className="size-7 text-primary" />;
    title = "Chưa có sản phẩm đang bán";
    text = "Thêm sản phẩm ở Tổng kho (tên, mã SKU, giá bán, số lượng) rồi quay lại đây để bán.";
    actions = (
      <>
        <Button size="lg" nativeButton={false} render={<Link href="/products/new" />}>
          <PackagePlus className="size-4" />
          Thêm sản phẩm
        </Button>
        <Button size="lg" variant="outline" nativeButton={false} render={<Link href="/products" />}>
          Mở Tổng kho
        </Button>
      </>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary/10">{icon}</div>
        <p className="text-lg font-semibold text-slate-900">{title}</p>
        <p className="mx-auto mt-2 text-sm text-muted-foreground">{text}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">{actions}</div>
      </div>
    </div>
  );
}
