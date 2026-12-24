"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { slotKey, slotLabel } from "@/components/operations/flash-sale/shared";
import { SlotPicker } from "@/components/operations/flash-sale/slot-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiErrorMessage, copyFlashSaleCampaign, type FlashSaleCampaignRow, type FlashSaleSlotPattern } from "@/lib/api";
import { formatNumber } from "@/lib/format";

/**
 * SAO CHÉP CHIẾN DỊCH SANG KHUNG GIỜ KHÁC (anh Trung 23/12/2026). Mỗi khung chọn thành một chiến dịch
 * riêng, cùng sản phẩm + giá + số lượng, sau đó sửa riêng được. Liệt kê cả khung ngày sale.
 */
export function CopyCampaignDialog({
  channelId,
  campaign,
  patterns,
  taken,
  onClose,
  onDone,
}: {
  channelId: string;
  campaign: FlashSaleCampaignRow;
  patterns: FlashSaleSlotPattern[];
  taken: Map<string, string>;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [picked, setPicked] = useState<Map<string, { startMin: number; endMin: number }>>(new Map());
  const [saving, setSaving] = useState(false);

  const toggle = (s: { startMin: number; endMin: number }) =>
    setPicked((prev) => {
      const next = new Map(prev);
      const k = slotKey(s);
      if (next.has(k)) next.delete(k);
      else next.set(k, s);
      return next;
    });

  async function submit() {
    if (picked.size === 0 || saving) return;
    setSaving(true);
    try {
      const r = await copyFlashSaleCampaign(channelId, campaign.id, [...picked.values()]);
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
            Chép sản phẩm, giá và số lượng của “{campaign.name}” ({slotLabel(campaign.slotStartMin, campaign.slotEndMin)}). Mỗi khung chọn thành
            một chiến dịch riêng, sửa giá riêng được.
          </DialogDescription>
        </DialogHeader>
        <SlotPicker patterns={patterns} selected={new Set(picked.keys())} taken={taken} onToggle={toggle} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button onClick={submit} disabled={picked.size === 0 || saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Tạo {picked.size > 0 ? `${formatNumber(picked.size)} bản sao` : "bản sao"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
