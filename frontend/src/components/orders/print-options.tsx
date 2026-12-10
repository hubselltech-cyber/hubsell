"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2, Printer, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchPrintTemplateState } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { annotationOn, notesPrintingOn } from "@/lib/print-template";
import { qk } from "@/lib/query-keys";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/**
 * TÙY CHỌN IN — dùng chung cho nút "In vận đơn" và hộp thoại Chuẩn bị hàng.
 *
 * Anh Trung 04/09 (sau khi test đơn thật): đừng mặc định in kèm phiếu xuất
 * hàng — shop bán 1-2 món mỗi đơn thấy tốn giấy. Seller tự tích thứ mình cần:
 *   [x] Vận đơn của sàn      (dán kiện — shipper quét)
 *   [ ] Phiếu xuất hàng      (kho nhặt hàng — đơn nhiều SKU)
 * Lựa chọn nhớ trong localStorage của máy đó.
 */

export interface PrintOptions {
  labels: boolean;
  pickList: boolean;
}

const PREF_KEY = "hubsell.print.options";
const DEFAULTS: PrintOptions = { labels: true, pickList: false };

export function readPrintOptions(): PrintOptions {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULTS;
    const o = JSON.parse(raw) as Partial<PrintOptions>;
    return {
      labels: typeof o.labels === "boolean" ? o.labels : DEFAULTS.labels,
      pickList: typeof o.pickList === "boolean" ? o.pickList : DEFAULTS.pickList,
    };
  } catch {
    return DEFAULTS;
  }
}

function writePrintOptions(opts: PrintOptions) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(opts));
  } catch {
    // trình duyệt chặn storage — bỏ qua
  }
}

/** Hai ô tích: vận đơn / phiếu xuất hàng. */
export function PrintOptionsFields({
  value,
  onChange,
  disabled,
}: {
  value: PrintOptions;
  onChange: (next: PrintOptions) => void;
  disabled?: boolean;
}) {
  const row = (
    key: keyof PrintOptions,
    title: string,
    hint: string
  ) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
        value[key] ? "border-primary/40 bg-primary/5" : "border-border hover:bg-muted/50",
        disabled && "cursor-not-allowed opacity-60"
      )}
    >
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-primary"
        checked={value[key]}
        disabled={disabled}
        onChange={(e) => {
          const next = { ...value, [key]: e.target.checked };
          onChange(next);
          writePrintOptions(next);
        }}
      />
      <span className="grid gap-0.5 text-sm">
        <span>{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <div className="grid gap-2">
      {row("labels", "Vận đơn của sàn", "Tem A6 chính chủ có mã vạch/QR để dán kiện, shipper quét được.")}
      {row(
        "pickList",
        "Phiếu xuất hàng",
        "Phiếu A6 của Hubsell cho kho nhặt hàng: mã đơn có mã vạch, SKU và số lượng. Nên bật với đơn nhiều sản phẩm (vận đơn TikTok đã in sẵn danh sách sản phẩm)."
      )}
    </div>
  );
}

/**
 * Lối vào trang "Thiết lập phiếu in" — nút nhỏ nằm cạnh tiêu đề hộp In (anh Trung 10/12/2026: đưa
 * lên đầu hộp, đổi tên, làm rõ hơn dòng chữ nhỏ ở chân hộp). Chấm xanh + chữ "Đang bật" khi shop
 * đang in thêm thông tin đóng hàng lên vận đơn; "In ghi chú" khi chỉ còn công tắc in ghi chú của đơn
 * (mặc định của mọi shop từ 10/12/2026). Chưa tải xong / lỗi thì không vẽ gì — hộp in vẫn dùng bình thường.
 */
function PrintTemplateEntry({ enabled }: { enabled: boolean }) {
  const { data } = useApiQuery({ queryKey: qk.printTemplate(), queryFn: fetchPrintTemplateState, enabled });
  if (!data) return null;
  const full = annotationOn(data);
  const on = full || notesPrintingOn(data);
  return (
    <Link
      href="/orders/print-template"
      title={
        full
          ? "Đang in thêm thông tin đóng hàng lên vận đơn"
          : on
            ? "Đang in ghi chú của đơn lên vận đơn"
            : "Chưa bật in thêm lên vận đơn"
      }
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/5 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <SlidersHorizontal className="size-3.5" />
      {data.canEdit ? "Thiết lập phiếu in" : "Xem mẫu phiếu in"}
      <span
        className={cn(
          "ml-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-normal",
          on ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300" : "bg-muted text-muted-foreground"
        )}
      >
        <span className={cn("size-1.5 rounded-full", on ? "bg-emerald-500" : "bg-muted-foreground/50")} />
        {full ? "Đang bật" : on ? "In ghi chú" : "Đang tắt"}
      </span>
    </Link>
  );
}

/** Hộp thoại nhỏ khi bấm "In vận đơn" trên thanh xử lý hàng loạt. */
export function PrintOptionsDialog({
  open,
  onOpenChange,
  count,
  withoutLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Số đơn sẽ in. */
  count: number;
  /** Số đơn chưa chuẩn bị (không có vận đơn sàn). */
  withoutLabel: number;
  onConfirm: (opts: PrintOptions) => Promise<void>;
}) {
  const [opts, setOpts] = React.useState<PrintOptions>(DEFAULTS);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) setOpts(readPrintOptions());
  }, [open]);

  const nothing = !opts.labels && !opts.pickList;

  async function handle() {
    setBusy(true);
    try {
      await onConfirm(opts);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pr-6">
            <span>In {formatNumber(count)} đơn</span>
            <PrintTemplateEntry enabled={open} />
          </DialogTitle>
          <DialogDescription>
            Chọn loại phiếu cần in. Cả hai đều khổ A6, in liền một lượt.
            {withoutLabel > 0 &&
              ` ${formatNumber(withoutLabel)} đơn chưa chuẩn bị hàng nên chỉ có phiếu xuất hàng.`}
          </DialogDescription>
        </DialogHeader>
        <PrintOptionsFields value={opts} onChange={setOpts} disabled={busy} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Hủy
          </Button>
          <Button onClick={handle} disabled={busy || nothing}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            In
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
