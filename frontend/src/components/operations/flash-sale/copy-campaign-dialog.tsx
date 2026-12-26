"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { slotKey, slotLabel } from "@/components/operations/flash-sale/shared";
import { SlotPicker } from "@/components/operations/flash-sale/slot-picker";
import { TimeRangePicker, type TimeRange } from "@/components/operations/flash-sale/time-range-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiErrorMessage, copyFlashSaleCampaign, type FlashSaleCampaignRow, type FlashSaleSlotPattern } from "@/lib/api";
import { formatNumber } from "@/lib/format";

/**
 * SAO CHÉP CHIẾN DỊCH SANG KHUNG GIỜ KHÁC (anh Trung 23/12/2026). Mỗi khung chọn thành một chiến dịch
 * riêng, cùng sản phẩm + giá + số lượng, sau đó sửa riêng được. Liệt kê cả khung ngày sale.
 * Sàn cho shop tự đặt giờ (`freeSlot`): đặt MỘT khoảng giờ mới; giờ đó phải không chồng với chiến dịch gốc
 * vì bản sao mang cùng sản phẩm (máy chủ bỏ qua khung chồng giờ).
 */
export function CopyCampaignDialog({
  channelId,
  campaign,
  patterns,
  freeSlot,
  taken,
  onClose,
  onDone,
}: {
  channelId: string;
  campaign: FlashSaleCampaignRow;
  patterns: FlashSaleSlotPattern[];
  /** Sàn cho shop tự đặt giờ: không có bộ khung để chọn. */
  freeSlot: boolean;
  taken: Map<string, string>;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [picked, setPicked] = useState<Map<string, { startMin: number; endMin: number }>>(new Map());
  const [saving, setSaving] = useState(false);
  // Giờ điền sẵn cho bản sao: ngay sau chiến dịch gốc, cùng độ dài (kẹp trong ngày); gốc kết thúc 24:00 thì để trống.
  const [range, setRange] = useState<TimeRange | null>(() => {
    const length = campaign.slotEndMin - campaign.slotStartMin;
    return campaign.slotEndMin < 1440 ? { startMin: campaign.slotEndMin, endMin: Math.min(1440, campaign.slotEndMin + length) } : null;
  });
  const overlapsSource = range !== null && range.startMin < campaign.slotEndMin && campaign.slotStartMin < range.endMin;
  const targets = freeSlot ? (range && !overlapsSource ? [range] : []) : [...picked.values()];

  const toggle = (s: { startMin: number; endMin: number }) =>
    setPicked((prev) => {
      const next = new Map(prev);
      const k = slotKey(s);
      if (next.has(k)) next.delete(k);
      else next.set(k, s);
      return next;
    });

  async function submit() {
    if (targets.length === 0 || saving) return;
    setSaving(true);
    try {
      const r = await copyFlashSaleCampaign(channelId, campaign.id, targets);
      if (r.created === 0) {
        // Shop tự đặt giờ: giờ mới trùng một chiến dịch khác có chung sản phẩm → không tạo gì, nói rõ thay vì báo thành công.
        toast.error(freeSlot ? "Chưa tạo được bản sao: giờ này trùng với một chiến dịch khác có chung sản phẩm. Đặt giờ khác." : "Chưa tạo được bản sao: các khung đã chọn đều có chiến dịch.");
        return;
      }
      toast.success(`Đã tạo ${formatNumber(r.created)} chiến dịch mới.${r.skipped > 0 ? ` Bỏ qua ${formatNumber(r.skipped)} khung đã có chiến dịch.` : ""}`);
      await onDone();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Sao chép không thành công"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[min(40rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Sao chép sang khung giờ khác</DialogTitle>
          <DialogDescription>
            Chép sản phẩm, giá và số lượng của “{campaign.name}” ({slotLabel(campaign.slotStartMin, campaign.slotEndMin)}).{" "}
            {freeSlot ? "Bản sao là một chiến dịch riêng, sửa giá riêng được." : "Mỗi khung chọn thành một chiến dịch riêng, sửa giá riêng được."}
          </DialogDescription>
        </DialogHeader>
        {freeSlot ? (
          <div>
            <TimeRangePicker value={range} onChange={setRange} />
            {overlapsSource && (
              <p className="mt-1.5 text-xs text-red-600">
                Giờ này chồng với chiến dịch gốc ({slotLabel(campaign.slotStartMin, campaign.slotEndMin)}). Bản sao mang cùng sản phẩm nên phải chạy giờ khác.
              </p>
            )}
            {range && !overlapsSource && taken.has(slotKey(range)) && <p className="mt-1.5 text-xs text-red-600">Gian này đã có chiến dịch “{taken.get(slotKey(range))}” đúng giờ này.</p>}
          </div>
        ) : (
          <SlotPicker patterns={patterns} selected={new Set(picked.keys())} taken={taken} onToggle={toggle} />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button onClick={submit} disabled={targets.length === 0 || saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Tạo {targets.length > 0 ? `${formatNumber(targets.length)} bản sao` : "bản sao"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
