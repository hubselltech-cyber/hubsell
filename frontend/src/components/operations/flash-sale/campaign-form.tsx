"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronRight, Copy, Loader2, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { AddProductsDialog, Thumb } from "@/components/operations/flash-sale/add-products-dialog";
import { defaultCampaignName, shortDate, slotKey, slotLabel, vnDateKey } from "@/components/operations/flash-sale/shared";
import { SlotPicker } from "@/components/operations/flash-sale/slot-picker";
import { defaultTimeRange, TimeRangePicker } from "@/components/operations/flash-sale/time-range-picker";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import {
  apiErrorMessage,
  fetchFlashSaleCampaign,
  previewFlashSale,
  saveFlashSaleCampaign,
  type FlashSaleCampaignRow,
  type FlashSaleChannelDetail,
  type FlashSaleDiscountMode,
  type FlashSaleLeafPlan,
  type FlashSaleProductDraft,
  type FlashSaleProductPlan,
  type FlashSaleStockMode,
} from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { PRODUCT_NAME_CLAMP, TEXT_SUB, TEXT_TABLE_HEAD } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * TẠO / SỬA CHIẾN DỊCH — TRỌN TRÊN MỘT MÀN (anh Trung 23/12/2026):
 *   1 chọn khung giờ → 2 tên chiến dịch (mặc định theo ngày giờ, sửa được) → 3 chọn sản phẩm →
 *   4 cài đặt giá và số lượng → Lưu.
 * Một chiến dịch = MỘT khung giờ. Giảm theo % hoặc theo số tiền, áp cho nhiều sản phẩm cùng lúc, và
 * tùy chỉnh riêng từng sản phẩm; bấm dòng sản phẩm để chỉnh từng phân loại.
 *
 * Hai sàn khác nhau ở đâu thì đọc từ `data.traits` + `data.limits` (máy chủ trả), không rẽ theo tên sàn:
 *   · khung giờ do sàn định → chọn trong bộ khung của sàn; shop tự đặt giờ → bốn ô chọn giờ phút;
 *   · sàn cho bỏ trống số lượng → ô trống nghĩa là không giới hạn số bán ở giá Flash Sale.
 *
 * SỐ LƯỢNG đặt theo số cái hoặc theo % TỒN (anh Trung 29/12/2026): % tính trên số còn bán được của từng
 * phân loại lúc đưa lên sàn, lấy phần nguyên, ra dưới 1 cái thì phân loại không vào đợt. Số riêng gõ ở
 * từng phân loại luôn là số cái.
 *
 * Form chỉ giữ CÁC Ô KHÁCH ĐẶT (bản nháp). Giá Flash Sale, số lượng thật, lãi, cảnh báo dưới hòa vốn do
 * máy chủ tính (cùng hàm với lúc gửi sàn) và trả về sau mỗi lần sửa — màn hình không tự tính.
 */

/**
 * Lưới của bảng sản phẩm. Cột Số lượng: ô số + ô đơn vị (cái / %), dưới ô có dòng chữ ("không giới hạn" hoặc
 * số cái tính ra từ %). Xếp thành bảng từ 1280 (xl): hẹp hơn thì cột tên sản phẩm không còn chỗ (đo 29/12/2026:
 * ở 1024 cột tên về 0) → dưới 1280 mỗi sản phẩm xếp dọc từng dòng như trên điện thoại. Cột Lãi hẹp hơn một nấc
 * ở 1280–1535 để trả chỗ cho tên.
 */
const GRID = "grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 xl:grid-cols-[1.25rem_minmax(0,1fr)_9.5rem_9rem_7.25rem_9rem_2rem] 2xl:grid-cols-[1.25rem_minmax(0,1fr)_9.5rem_9rem_7.25rem_10rem_2rem]";

/**
 * Mức % tồn điền sẵn khi khách chuyển sang đặt theo %. SỐ TỰ CHỌN, có căn cứ: đo 29/12/2026 trên 256 phân
 * loại đang chạy của bốn gian, 20 % đưa vào đợt gần bằng tổng số cái các shop đang đặt tay (2.182 so với
 * 2.108), còn 10 % làm 55 phân loại ít hàng ra 0 (docs/FLASH-SALE-TU-DONG.md mục 8c).
 */
const STOCK_PERCENT_DEFAULT = 20;
/** Số cái điền sẵn ở sàn bắt buộc có số lượng. */
const STOCK_COUNT_DEFAULT = 10;

/** Thanh áp hàng loạt: hai nút chọn của một hàng chia đôi bề ngang cột → nút chọn của hai hàng rộng bằng nhau. */
const BULK_TOGGLE = "grid grid-cols-2 overflow-hidden rounded-md border bg-card sm:w-full";
const bulkToggleButton = (on: boolean) => cn("px-2.5 py-1 text-center text-sm whitespace-nowrap", on ? "bg-primary font-medium text-primary-foreground" : "text-slate-900 hover:bg-slate-50");
/** Ô nhập của hai hàng cùng một bề ngang (đủ cho số tiền giảm như 1.000.000) để thẳng cột. */
const BULK_INPUT = "h-8 w-28 bg-card text-right tabular-nums";

/** Chữ dưới ô số lượng đang để trống ở sàn cho bỏ trống. */
const UNLIMITED = "không giới hạn";

function Step({ n, title, children, aside }: { n: number; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-t px-4 py-4 first:border-t-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-medium text-slate-900">{n}</span>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** "369.000 – 389.000" (một giá thì một số). */
function rangeText(values: number[]): string {
  if (values.length === 0) return "—";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return lo === hi ? formatNumber(lo) : `${formatNumber(lo)} – ${formatNumber(hi)}`;
}

const digits = (v: string, max: number) => v.replace(/\D/g, "").slice(0, max);

export function CampaignForm({
  data,
  editing,
  taken,
  onClose,
  onSaved,
  onCopy,
}: {
  data: FlashSaleChannelDetail;
  /** Chiến dịch đang sửa; null = tạo mới. */
  editing: FlashSaleCampaignRow | null;
  /** Khung đã có chiến dịch KHÁC: slotKey → tên. */
  taken: Map<string, string>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onCopy: (c: FlashSaleCampaignRow) => void;
}) {
  const { limits, seesCost, traits } = data;
  const channelId = data.channel.id;
  const patterns = data.slots.patterns;
  const freeSlot = traits.slotMode === "free";
  const optionalQty = traits.stockLimitOptional;
  // Hôm nay theo giờ Việt Nam, lấy một lần lúc mở form (ngày chạy sớm nhất của chiến dịch một ngày).
  const [today] = useState(vnDateKey);

  const [loading, setLoading] = useState(Boolean(editing));
  // Shop tự đặt giờ: form mới điền sẵn một khoảng giờ hợp lệ (ô chọn giờ luôn có giá trị). Sàn tự định khung: chưa chọn gì.
  const [slot, setSlot] = useState<{ startMin: number; endMin: number } | null>(editing ? { startMin: editing.slotStartMin, endMin: editing.slotEndMin } : freeSlot ? defaultTimeRange((r) => taken.has(slotKey(r))) : null
  );
  const [repeatDaily, setRepeatDaily] = useState(editing?.repeatDaily ?? true);
  const [runDate, setRunDate] = useState<string | null>(editing?.runDate ?? null);
  const [leadMinutes, setLeadMinutes] = useState(editing?.leadMinutes ?? limits.leadMinutesDefault);
  const [purchaseLimit, setPurchaseLimit] = useState(String(editing?.purchaseLimit ?? 0));
  const [name, setName] = useState(editing?.name ?? "");
  // Tên tự đổi theo khung / ngày cho tới khi khách tự gõ; chiến dịch đang sửa thì giữ tên đã lưu.
  const [nameTouched, setNameTouched] = useState(Boolean(editing));
  const [drafts, setDrafts] = useState<FlashSaleProductDraft[]>([]);
  const [plans, setPlans] = useState<Map<string, FlashSaleProductPlan>>(new Map());
  const [feeRate, setFeeRate] = useState(data.fee.rate);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<FlashSaleDiscountMode>("PERCENT");
  const [bulkValue, setBulkValue] = useState("10");
  // Sàn cho bỏ trống số lượng: mặc định để trống (không giới hạn) — đó là cách gần hết shop đang đặt trên TikTok.
  const [bulkQty, setBulkQty] = useState(optionalQty ? "" : String(STOCK_COUNT_DEFAULT));
  const [bulkStockMode, setBulkStockMode] = useState<FlashSaleStockMode>("COUNT");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  // Nạp chiến dịch đang sửa.
  useEffect(() => {
    if (!editing) return;
    let alive = true;
    fetchFlashSaleCampaign(channelId, editing.id)
      .then((c) => {
        if (!alive) return;
        setDrafts(c.drafts);
        setPlans(new Map(c.products.map((p) => [p.itemId, p])));
        setFeeRate(c.feeRate);
        setSelected(new Set(c.drafts.map((d) => d.itemId)));
        // Chiến dịch đang đặt theo % tồn: thanh hàng loạt mở sẵn ở % với đúng mức đã lưu — để bấm "Áp dụng"
        // (đổi mức giảm) không lặng lẽ đưa số lượng về "10 cái".
        if (c.drafts.length > 0 && c.drafts.every((d) => d.stockMode === "PERCENT")) {
          setBulkStockMode("PERCENT");
          setBulkQty(String(c.drafts[0].promoStock));
        }
      })
      .catch((err) => alive && toast.error(apiErrorMessage(err, "Không tải được chiến dịch")))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [channelId, editing]);

  // Mỗi lần bản nháp đổi: nhờ máy chủ tính lại (chờ 350 ms sau phím cuối).
  const draftsKey = JSON.stringify(drafts);
  useEffect(() => {
    if (loading || drafts.length === 0) return;
    let alive = true;
    const t = setTimeout(() => {
      previewFlashSale(channelId, drafts)
        .then((r) => {
          if (!alive) return;
          setPlans(new Map(r.products.map((p) => [p.itemId, p])));
          setFeeRate(r.feeRate);
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // draftsKey thay cho drafts: chỉ tính lại khi NỘI DUNG đổi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, draftsKey, loading]);

  // Các ngày sàn mở đúng khung đang chọn (cho chiến dịch không lặp lại).
  const slotDates = useMemo(
    () => (slot ? patterns.filter((p) => p.slots.some((s) => s.startMin === slot.startMin && s.endMin === slot.endMin)).flatMap((p) => p.dates) : []).sort(),
    [patterns, slot]
  );
  // Sàn tự định khung: chỉ những ngày sàn mở đúng khung đó. Shop tự đặt giờ: ngày nào từ hôm nay cũng được.
  const effectiveDate = repeatDaily ? null : freeSlot ? (runDate && runDate >= today ? runDate : today) : runDate && slotDates.includes(runDate) ? runDate : (slotDates[0] ?? null);
  const shownName = nameTouched ? name : slot ? defaultCampaignName(slot.startMin, slot.endMin, effectiveDate) : "";

  const patch = (itemId: string, change: Partial<FlashSaleProductDraft>) => setDrafts((prev) => prev.map((d) => (d.itemId === itemId ? { ...d, ...change } : d)));

  /** Số lượng điền sẵn khi đổi cách đặt: % → mức mặc định; số cái → 10, hoặc bỏ trống ở sàn cho không giới hạn. */
  const defaultStock = (mode: FlashSaleStockMode) => (mode === "PERCENT" ? STOCK_PERCENT_DEFAULT : optionalQty ? 0 : STOCK_COUNT_DEFAULT);
  /** Ô số lượng chỉ nhận chữ số; theo % thì không vượt mức tối đa. */
  const stockInput = (mode: FlashSaleStockMode, raw: string) => (mode === "PERCENT" ? Math.min(limits.stockPercentMax ?? 100, Number(digits(raw, 3))) : Number(digits(raw, 4)));

  /** Ghi đè một phân loại; ghi đè trống hết thì bỏ dòng (phân loại về mức của sản phẩm). */
  function patchLeaf(itemId: string, externalId: string, change: Partial<FlashSaleProductDraft["leaves"][number]>) {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.itemId !== itemId) return d;
        const cur = d.leaves.find((l) => l.externalId === externalId) ?? { externalId, promoPrice: null, promoStock: null, excluded: false };
        const next = { ...cur, ...change };
        const rest = d.leaves.filter((l) => l.externalId !== externalId);
        return { ...d, leaves: next.promoPrice === null && next.promoStock === null && !next.excluded ? rest : [...rest, next] };
      })
    );
  }

  function addProducts(itemIds: string[]) {
    const mode = bulkMode;
    const value = Number(bulkValue) > 0 ? Number(bulkValue) : 10;
    const qty = Number(bulkQty) > 0 ? Number(bulkQty) : defaultStock(bulkStockMode);
    setDrafts((prev) => [
      ...prev,
      ...itemIds
        .filter((id) => !prev.some((d) => d.itemId === id))
        .map((itemId) => ({ itemId, discountMode: mode, discountValue: value, stockMode: bulkStockMode, promoStock: qty, allowLoss: false, leaves: [] })),
    ]);
    setSelected((prev) => new Set([...prev, ...itemIds]));
  }

  function applyBulk() {
    const value = Number(bulkValue);
    const qty = Number(bulkQty);
    // Theo % tồn thì luôn phải có số; theo số cái thì chỉ sàn cho bỏ trống mới được để trống.
    const qtyOptional = optionalQty && bulkStockMode === "COUNT";
    if (!(value > 0) || (!qtyOptional && !(qty > 0))) {
      toast.error(qtyOptional ? "Nhập mức giảm trước khi áp dụng." : "Nhập mức giảm và số lượng trước khi áp dụng.");
      return;
    }
    if (selected.size === 0) {
      toast.error("Tích ít nhất một sản phẩm để áp dụng.");
      return;
    }
    // Áp mức chung thì bỏ giá riêng của từng phân loại (giữ lựa chọn tắt phân loại) — không để giá cũ đè mức mới.
    setDrafts((prev) =>
      prev.map((d) =>
        selected.has(d.itemId)
          ? { ...d, discountMode: bulkMode, discountValue: value, stockMode: bulkStockMode, promoStock: qty > 0 ? qty : 0, leaves: d.leaves.filter((l) => l.excluded).map((l) => ({ ...l, promoPrice: null, promoStock: null })) }
          : d
      )
    );
  }

  function remove(itemId: string) {
    setDrafts((prev) => prev.filter((d) => d.itemId !== itemId));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }

  const toggleSet = (set: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) =>
    set((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function save() {
    if (!slot) {
      toast.error(freeSlot ? "Đặt giờ chạy hợp lệ trước." : "Chọn khung giờ trước.");
      return;
    }
    if (!repeatDaily && !effectiveDate) {
      toast.error("Sàn chưa mở khung này trong những ngày tới, chưa chọn được ngày chạy.");
      return;
    }
    if (drafts.length === 0) {
      toast.error("Chọn ít nhất một sản phẩm.");
      return;
    }
    setSaving(true);
    try {
      await saveFlashSaleCampaign(channelId, editing?.id ?? null, {
        name: shownName.trim(),
        slotStartMin: slot.startMin,
        slotEndMin: slot.endMin,
        repeatDaily,
        runDate: effectiveDate,
        leadMinutes,
        purchaseLimit: Number(purchaseLimit) || 0,
        enabled: editing?.enabled ?? true,
        products: drafts,
      });
      toast.success(editing ? "Đã lưu chiến dịch. Đợt chưa chạy được tạo lại theo cài đặt mới." : "Đã tạo chiến dịch. Tới giờ Hubsell tự đưa lên sàn.");
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Lưu chiến dịch không thành công"));
    } finally {
      setSaving(false);
    }
  }

  const lossCount = drafts.filter((d) => plans.get(d.itemId)?.needsLossConfirm).length;
  const outCount = drafts.filter((d) => plans.get(d.itemId)?.inSession === false).length;
  const room = limits.productsPerCampaign - drafts.length;
  const allSelected = drafts.length > 0 && drafts.every((d) => selected.has(d.itemId));

  if (loading) {
    return (
      <Card className="flex min-h-[200px] items-center justify-center">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Đang tải chiến dịch…
        </span>
      </Card>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <h2 className="text-base font-semibold text-slate-900">{editing ? "Sửa chiến dịch" : "Tạo chiến dịch"}</h2>
        <button type="button" onClick={onClose} className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Đóng form">
          <X className="size-4" />
        </button>
      </div>

      <Step n={1} title={freeSlot ? "Đặt giờ chạy" : "Chọn khung giờ"}>
        {freeSlot ? (
          <>
            <TimeRangePicker value={slot} onChange={setSlot} />
            {slot && taken.has(slotKey(slot)) && <p className="mt-1.5 text-xs text-red-600">Gian này đã có chiến dịch “{taken.get(slotKey(slot))}” đúng giờ này. Sửa chiến dịch đó, hoặc đặt giờ khác.</p>}
          </>
        ) : (
          <SlotPicker patterns={patterns} selected={new Set(slot ? [slotKey(slot)] : [])} taken={taken} onToggle={(s) => setSlot(s)} />
        )}
        {data.slots.synthetic && <p className={cn(TEXT_SUB, "mt-2")}>Khung giờ đang là dự kiến, Hubsell chưa hỏi được sàn.</p>}
        <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <Switch checked={repeatDaily} onCheckedChange={setRepeatDaily} aria-label="Lặp lại mỗi ngày" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">Lặp lại mỗi ngày</p>
              {repeatDaily ? (
                <p className={TEXT_SUB}>{freeSlot ? "Ngày nào Hubsell cũng tự tạo đợt đúng giờ này, cho tới khi bạn tắt." : "Ngày nào sàn mở khung này thì Hubsell tự tạo đợt, cho tới khi bạn tắt."}</p>
              ) : freeSlot ? (
                <div className="mt-1 flex items-center gap-2">
                  <span className={TEXT_SUB}>Chỉ chạy ngày</span>
                  <Input type="date" className="h-8 w-40" min={today} value={effectiveDate ?? today} onChange={(e) => setRunDate(e.target.value || null)} aria-label="Ngày chạy" />
                </div>
              ) : (
                <div className="mt-1 flex items-center gap-2">
                  <span className={TEXT_SUB}>Chỉ chạy ngày</span>
                  <NativeSelect className="h-8 w-28" value={effectiveDate ?? ""} onChange={(e) => setRunDate(e.target.value)} aria-label="Ngày chạy">
                    {slotDates.length === 0 && <option value="">chưa có</option>}
                    {slotDates.map((d) => (
                      <option key={d} value={d}>
                        {shortDate(d)}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </div>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-900">
              <span className="font-medium">Đưa lên sàn trước giờ chạy</span>
              <NativeSelect className="h-8 w-28" value={String(leadMinutes)} onChange={(e) => setLeadMinutes(Number(e.target.value))} aria-label="Đưa lên sàn trước giờ chạy">
                {limits.leadMinutesOptions.map((m) => (
                  <option key={m} value={m}>
                    {m} phút
                  </option>
                ))}
              </NativeSelect>
            </div>
            <p className={cn(TEXT_SUB, "mt-0.5")}>
              {traits.holdsStock
                ? "Sàn giữ riêng số lượng Flash Sale từ lúc đợt được tạo, nên càng sát giờ càng ít ôm tồn."
                : "Sàn không giữ riêng tồn cho đợt. Đưa lên sớm hơn nếu bạn muốn xem lại đợt trên sàn trước giờ chạy."}
            </p>
          </div>
        </div>
      </Step>

      <Step n={2} title="Tên chiến dịch">
        <Input
          value={shownName}
          maxLength={limits.nameMax}
          onChange={(e) => {
            setNameTouched(true);
            setName(e.target.value);
          }}
          placeholder="Chọn khung giờ để Hubsell đặt tên theo ngày giờ"
          className="max-w-xl"
          aria-label="Tên chiến dịch"
        />
        <p className={cn(TEXT_SUB, "mt-1")}>
          {freeSlot ? "Tự đặt theo ngày giờ, sửa được. Tên này kèm ngày chạy cũng là tên đợt hiện trên sàn." : "Tự đặt theo ngày giờ, sửa được. Tên chỉ để bạn nhận ra chiến dịch trong Hubsell."}
        </p>
      </Step>

      <Step
        n={3}
        title="Chọn sản phẩm"
        aside={
          <Button size="sm" variant="outline" onClick={() => setAdding(true)} disabled={room <= 0}>
            <Plus className="size-4" />
            Thêm sản phẩm
          </Button>
        }
      >
        <p className={TEXT_SUB}>
          Đã chọn {formatNumber(drafts.length)}/{formatNumber(limits.productsPerCampaign)} sản phẩm.{" "}
          {freeSlot
            ? `Mỗi chiến dịch tối đa ${formatNumber(limits.productsPerCampaign)} sản phẩm; một sản phẩm không nằm được trong hai chiến dịch trùng giờ.`
            : `Sàn nhận tối đa ${formatNumber(limits.productsPerCampaign)} sản phẩm mỗi khung giờ; cần nhiều hơn thì tạo chiến dịch cho khung khác.`}
        </p>
      </Step>

      <Step n={4} title="Cài đặt giá và số lượng">
        {drafts.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có sản phẩm nào. Bấm “Thêm sản phẩm” ở bước 3.</p>
        ) : (
          <>
            {/*
              ÁP HÀNG LOẠT cho các sản phẩm đang tích — HAI HÀNG THẲNG CỘT (anh Trung 29/12/2026): hàng mức giảm
              (theo % / theo số tiền) và hàng số lượng (theo số lượng / theo % tồn kho); nhãn, nút chọn, ô nhập
              của hai hàng cùng cột, nút Áp dụng đứng riêng bên phải cho cả hai. Dưới 640 mỗi hàng tự xuống dòng.
            */}
            <div className="mb-3 grid items-center gap-x-3 gap-y-2 rounded-lg bg-muted px-3 py-2.5 text-sm text-slate-900 sm:grid-cols-[auto_auto_auto_minmax(0,1fr)]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:contents">
                <span>
                  Giảm cho <b className="tabular-nums">{formatNumber(selected.size)}</b> sản phẩm đã tích
                </span>
                <span className={BULK_TOGGLE}>
                  {(["PERCENT", "AMOUNT"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={bulkMode === m}
                      onClick={() => {
                        setBulkMode(m);
                        setBulkValue(m === "PERCENT" ? "10" : "10000");
                      }}
                      className={bulkToggleButton(bulkMode === m)}
                    >
                      {m === "PERCENT" ? "Theo %" : "Theo số tiền"}
                    </button>
                  ))}
                </span>
                <span className="flex items-center gap-1.5">
                  {bulkMode === "PERCENT" ? (
                    <Input value={bulkValue} onChange={(e) => setBulkValue(digits(e.target.value, 2))} inputMode="numeric" className={BULK_INPUT} aria-label="Mức giảm hàng loạt, phần trăm" />
                  ) : (
                    <CurrencyInput value={bulkValue} onValueChange={setBulkValue} className={BULK_INPUT} aria-label="Mức giảm hàng loạt, số tiền" />
                  )}
                  <span>{bulkMode === "PERCENT" ? "%" : "đ"}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:contents">
                <span className="sm:col-start-1">Số lượng mỗi phân loại</span>
                <span className={BULK_TOGGLE}>
                  {(["COUNT", "PERCENT"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={bulkStockMode === m}
                      onClick={() => {
                        setBulkStockMode(m);
                        setBulkQty(defaultStock(m) > 0 ? String(defaultStock(m)) : "");
                      }}
                      className={bulkToggleButton(bulkStockMode === m)}
                    >
                      {m === "COUNT" ? "Theo số lượng" : "Theo % tồn kho"}
                    </button>
                  ))}
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Input
                    value={bulkQty}
                    onChange={(e) => setBulkQty(String(stockInput(bulkStockMode, e.target.value) || ""))}
                    inputMode="numeric"
                    placeholder={optionalQty && bulkStockMode === "COUNT" ? "∞" : undefined}
                    className={BULK_INPUT}
                    aria-label={bulkStockMode === "PERCENT" ? "Số lượng hàng loạt, phần trăm tồn kho" : optionalQty ? "Số lượng hàng loạt, bỏ trống là không giới hạn" : "Số lượng hàng loạt"}
                  />
                  <span>{bulkStockMode === "PERCENT" ? "%" : "cái"}</span>
                  {optionalQty && bulkStockMode === "COUNT" && <span className={TEXT_SUB}>bỏ trống = {UNLIMITED}</span>}
                </span>
              </div>
              <Button size="sm" variant="outline" className="justify-self-start bg-card sm:col-start-4 sm:row-span-2 sm:row-start-1 sm:self-center" onClick={applyBulk}>
                Áp dụng
              </Button>
            </div>
            {(bulkStockMode === "PERCENT" || drafts.some((d) => d.stockMode === "PERCENT")) && (
              <p className={cn(TEXT_SUB, "mb-3")}>
                Số lượng theo % tồn kho tính trên số còn bán được của từng phân loại lúc Hubsell đưa đợt lên sàn, lấy phần nguyên. Phân loại nào ra dưới 1 cái thì không vào đợt đó.
              </p>
            )}
            {traits.discountBase === "original" && (
              <p className={cn(TEXT_SUB, "mb-3")}>
                Mức giảm bạn đặt được trừ từ giá đang bán. Sàn yêu cầu giá Flash Sale thấp hơn giá gốc ít nhất {limits.discountMinPercent}%, nên sản phẩm đang giảm giá sẵn chỉ cần bớt thêm một ít.
              </p>
            )}

            <div className="overflow-hidden rounded-lg border">
              <div className={cn(TEXT_TABLE_HEAD, GRID, "hidden border-b py-2 xl:grid")}>
                <input
                  type="checkbox"
                  className="size-4 accent-slate-900"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(drafts.map((d) => d.itemId)))}
                  aria-label="Chọn tất cả sản phẩm"
                />
                <span>Sản phẩm</span>
                <span title="Mức giảm riêng của sản phẩm trong khung giờ này">Giảm riêng</span>
                <span className="text-right">Giá Flash Sale</span>
                <span
                  className="text-right"
                  title={
                    (optionalQty ? "Số cái tối đa mỗi phân loại được bán ở giá Flash Sale. Bỏ trống = không giới hạn, bán tới khi hết giờ hoặc hết hàng." : "Số lượng mỗi phân loại đưa vào đợt (không vượt số còn bán được).") +
                    " Chọn % để đặt theo phần trăm số còn bán được."
                  }
                >
                  Số lượng
                </span>
                <span className="text-right">{seesCost ? "Lãi mỗi cái" : ""}</span>
                <span />
              </div>
              <ul className="divide-y">
                {drafts.map((d) => {
                  const plan = plans.get(d.itemId);
                  const ok = plan?.leaves.filter((l) => l.ok) ?? [];
                  const priced = ok.length > 0 ? ok : (plan?.leaves ?? []);
                  const profits = ok.map((l) => l.profit).filter((v): v is number => v !== null);
                  const isOpen = open.has(d.itemId);
                  return (
                    <Fragment key={d.itemId}>
                      <li className={cn(GRID, plan && !plan.inSession && "bg-slate-50/60")}>
                        <input
                          type="checkbox"
                          className="size-4 accent-slate-900"
                          checked={selected.has(d.itemId)}
                          onChange={() => toggleSet(setSelected, d.itemId)}
                          aria-label={`Chọn ${plan?.name ?? d.itemId}`}
                        />
                        <button type="button" onClick={() => toggleSet(setOpen, d.itemId)} className="flex min-w-0 items-center gap-2 text-left" aria-expanded={isOpen}>
                          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} aria-hidden />
                          <Thumb src={plan?.imageUrl ?? null} alt={plan?.name ?? d.itemId} />
                          <span className="min-w-0">
                            <span className={cn(PRODUCT_NAME_CLAMP, "block text-sm font-medium text-slate-900")} title={plan?.name}>
                              {plan?.name ?? `Sản phẩm ${d.itemId}`}
                            </span>
                            <span className={cn(TEXT_SUB, "flex flex-wrap items-center gap-x-1")}>
                              <span className="font-mono">{d.itemId}</span>
                              {plan && (
                                <span className="whitespace-nowrap">
                                  · {formatNumber(plan.okLeaves)}/{formatNumber(plan.leaves.length)} phân loại chạy
                                </span>
                              )}
                              {plan && !plan.inSession && <span className="text-amber-700">· {plan.reason}</span>}
                              {plan?.needsLossConfirm && (
                                <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-amber-700">
                                  <AlertTriangle className="size-3" aria-hidden /> dưới hòa vốn
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(d.itemId)}
                          className="rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-600 xl:order-last"
                          title="Bỏ sản phẩm khỏi chiến dịch"
                          aria-label="Bỏ sản phẩm khỏi chiến dịch"
                        >
                          <Trash2 className="size-4" />
                        </button>

                        {/* GIẢM RIÊNG từng sản phẩm: mức + đơn vị (% hoặc đ). */}
                        <span className="col-span-3 flex items-center gap-1.5 xl:col-span-1">
                          <span className={cn(TEXT_SUB, "xl:hidden")}>Giảm</span>
                          {d.discountMode === "PERCENT" ? (
                            <Input
                              value={d.discountValue ? String(d.discountValue) : ""}
                              onChange={(e) => patch(d.itemId, { discountValue: Number(digits(e.target.value, 2)) })}
                              inputMode="numeric"
                              className="h-8 w-16 text-right tabular-nums"
                              aria-label="Mức giảm riêng, phần trăm"
                            />
                          ) : (
                            <CurrencyInput
                              value={d.discountValue ? String(d.discountValue) : ""}
                              onValueChange={(v) => patch(d.itemId, { discountValue: Number(v) || 0 })}
                              className="h-8 w-24 text-right tabular-nums"
                              aria-label="Mức giảm riêng, số tiền"
                            />
                          )}
                          <NativeSelect
                            className="h-8 w-16 [&_select]:h-8"
                            value={d.discountMode}
                            onChange={(e) => {
                              const m = e.target.value as FlashSaleDiscountMode;
                              // Đổi đơn vị thì đặt lại mức tương đương 10 % để không ra giá vô lý (10 đ hoặc 10.000 %).
                              const base = plan?.leaves[0]?.listPrice ?? 0;
                              patch(d.itemId, { discountMode: m, discountValue: m === "PERCENT" ? 10 : Math.max(1000, Math.round((base * 0.1) / 1000) * 1000) });
                            }}
                            aria-label="Đơn vị giảm"
                          >
                            <option value="PERCENT">%</option>
                            <option value="AMOUNT">đ</option>
                          </NativeSelect>
                        </span>
                        <span className="col-span-3 flex items-baseline justify-between gap-2 xl:col-span-1 xl:block xl:text-right">
                          <span className={cn(TEXT_SUB, "xl:hidden")}>Giá Flash Sale</span>
                          <span>
                            <span className="block text-sm font-semibold tabular-nums text-slate-900">{plan ? `${rangeText(priced.map((l) => l.promoPrice))} đ` : "…"}</span>
                            <span className={cn(TEXT_SUB, "block tabular-nums")}>{plan ? rangeText(priced.map((l) => l.listPrice)) : ""}</span>
                          </span>
                        </span>
                        <span className="col-span-3 flex items-center justify-between gap-2 xl:col-span-1 xl:justify-end">
                          <span className={cn(TEXT_SUB, "xl:hidden")}>Số lượng mỗi phân loại</span>
                          <span className="flex flex-col items-end">
                            <span className="flex items-center gap-1">
                              <Input
                                value={d.promoStock ? String(d.promoStock) : ""}
                                onChange={(e) => patch(d.itemId, { promoStock: stockInput(d.stockMode, e.target.value) })}
                                inputMode="numeric"
                                placeholder={optionalQty && d.stockMode === "COUNT" ? "∞" : undefined}
                                className="h-8 w-14 text-right tabular-nums"
                                aria-label={d.stockMode === "PERCENT" ? "Số lượng mỗi phân loại, phần trăm tồn kho" : optionalQty ? "Số lượng mỗi phân loại, bỏ trống là không giới hạn" : "Số lượng mỗi phân loại"}
                              />
                              <NativeSelect
                                className="h-8 w-14 [&_select]:h-8 [&_select]:pr-6 [&_select]:pl-2"
                                value={d.stockMode}
                                onChange={(e) => {
                                  const m = e.target.value as FlashSaleStockMode;
                                  // Đổi đơn vị thì đặt lại số: "20 cái" không được hiểu thành "20 %" hay ngược lại.
                                  patch(d.itemId, { stockMode: m, promoStock: defaultStock(m) });
                                }}
                                aria-label="Đơn vị số lượng"
                              >
                                <option value="COUNT">cái</option>
                                <option value="PERCENT">%</option>
                              </NativeSelect>
                            </span>
                            {/* Dòng dưới ô cách ô một khoảng (mt-1) — con số tính ra không được dính / khuất dưới ô chọn đơn vị. */}
                            {d.stockMode === "PERCENT" ? (
                              <span className={cn(TEXT_SUB, "mt-1 whitespace-nowrap tabular-nums")} title="Số lượng mỗi phân loại tính ra từ % tồn kho lúc này">
                                {plan ? (ok.length > 0 ? `= ${rangeText(ok.map((l) => l.promoStock))} cái` : "= 0 cái") : "…"}
                              </span>
                            ) : (
                              optionalQty && !d.promoStock && <span className={cn(TEXT_SUB, "mt-1 whitespace-nowrap")}>{UNLIMITED}</span>
                            )}
                          </span>
                        </span>
                        <span className="col-span-3 flex items-baseline justify-between gap-2 text-sm xl:col-span-1 xl:block xl:text-right">
                          {seesCost && <span className={cn(TEXT_SUB, "xl:hidden")}>Lãi mỗi cái</span>}
                          {!seesCost || !plan ? null : ok.length === 0 ? (
                            <span className={TEXT_SUB}>—</span>
                          ) : profits.length > 0 ? (
                            <span className={cn("tabular-nums", Math.min(...profits) < 0 ? "text-red-500" : "text-slate-900")}>{rangeText(profits)} đ</span>
                          ) : (
                            <span className={TEXT_SUB} title="Sản phẩm chưa có giá vốn nên chưa tính được lãi">
                              chưa có giá vốn
                            </span>
                          )}
                        </span>
                      </li>
                      {isOpen && plan && (
                        <li className="bg-slate-50/60 px-4 py-3">
                          <LeafTable
                            draft={d}
                            plan={plan}
                            seesCost={seesCost}
                            feeRate={feeRate}
                            onLeaf={(externalId, change) => patchLeaf(d.itemId, externalId, change)}
                            onAllowLoss={(v) => patch(d.itemId, { allowLoss: v })}
                          />
                        </li>
                      )}
                    </Fragment>
                  );
                })}
              </ul>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-900">
              <span>Giới hạn mua mỗi khách</span>
              <Input
                value={purchaseLimit}
                onChange={(e) => setPurchaseLimit(String(Math.min(limits.purchaseLimitMax, Number(digits(e.target.value, 3)) || 0)))}
                inputMode="numeric"
                className="h-8 w-16 text-right tabular-nums"
                aria-label="Giới hạn mua mỗi khách"
              />
              <span className={TEXT_SUB}>
                cái mỗi {freeSlot ? "phân loại" : "sản phẩm"} trong đợt, 0 = không giới hạn, tối đa {formatNumber(limits.purchaseLimitMax)}
              </span>
            </div>
          </>
        )}
      </Step>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3">
        <p className={cn(TEXT_SUB, "min-w-0 flex-1")}>
          {slot ? `${freeSlot ? "Chạy" : "Khung"} ${slotLabel(slot.startMin, slot.endMin)}${repeatDaily ? ", lặp lại mỗi ngày" : effectiveDate ? `, ngày ${shortDate(effectiveDate)}` : ""}` : freeSlot ? "Chưa đặt giờ chạy" : "Chưa chọn khung giờ"} ·{" "}
          {formatNumber(drafts.length)} sản phẩm
          {outCount > 0 ? ` · ${formatNumber(outCount)} sản phẩm chưa chạy được` : ""}
          {lossCount > 0 ? ` · ${formatNumber(lossCount)} sản phẩm có phân loại dưới hòa vốn` : ""}
        </p>
        {editing && (
          <Button variant="outline" onClick={() => onCopy(editing)} disabled={saving} title="Lưu trước nếu bạn vừa sửa: bản sao lấy theo bản đã lưu">
            <Copy className="size-4" />
            Sao chép sang khung giờ khác
          </Button>
        )}
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Hủy
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          Lưu chiến dịch
        </Button>
      </div>

      {adding && <AddProductsDialog channelId={channelId} chosen={new Set(drafts.map((d) => d.itemId))} room={room} onClose={() => setAdding(false)} onPick={addProducts} />}
    </Card>
  );
}

// ───────────────────────── Tầng lá: các phân loại của một sản phẩm ─────────────────────────

function LeafTable({
  draft,
  plan,
  seesCost,
  feeRate,
  onLeaf,
  onAllowLoss,
}: {
  draft: FlashSaleProductDraft;
  plan: FlashSaleProductPlan;
  seesCost: boolean;
  feeRate: number;
  onLeaf: (externalId: string, change: Partial<FlashSaleProductDraft["leaves"][number]>) => void;
  onAllowLoss: (v: boolean) => void;
}) {
  const lossLeaves = plan.leaves.filter((l) => l.belowFloor);
  const worst = lossLeaves.reduce<FlashSaleLeafPlan | null>((w, l) => (w === null || (l.profit ?? 0) < (w.profit ?? 0) ? l : w), null);
  const own = new Map(draft.leaves.map((l) => [l.externalId, l]));

  return (
    <div className="space-y-3">
      {/* CẢNH BÁO, KHÔNG KHÓA CỨNG: nêu số cũ → mới + lãi còn lại, nút "Vẫn chạy" là của khách. */}
      {worst && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <p className="flex items-start gap-2 font-medium">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {formatNumber(lossLeaves.length)} phân loại có giá Flash Sale thấp hơn giá hòa vốn
          </p>
          {seesCost && worst.floorPrice !== null && (
            <ul className="mt-1 list-disc space-y-0.5 pl-9">
              <li>
                {worst.variantName ?? "Sản phẩm"}: {formatNumber(worst.listPrice)} đ → {formatNumber(worst.promoPrice)} đ, giá hòa vốn {formatNumber(worst.floorPrice)} đ
              </li>
              {worst.profit !== null && (
                <li>
                  Lãi mỗi cái ở giá Flash Sale: {formatNumber(worst.profit)} đ (giá vốn {formatNumber(worst.cost ?? 0)} đ, phí sàn {(feeRate * 100).toFixed(1).replace(".", ",")}%)
                </li>
              )}
            </ul>
          )}
          <p className="mt-1 pl-6">{draft.allowLoss ? "Bạn đã chọn vẫn chạy các phân loại này." : "Các phân loại này đang được loại khỏi đợt; phân loại khác vẫn chạy."}</p>
          <div className="mt-2 pl-6">
            <Button size="sm" variant="outline" className="bg-card" onClick={() => onAllowLoss(!draft.allowLoss)}>
              {draft.allowLoss ? "Loại khỏi đợt" : "Vẫn chạy"}
            </Button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className={cn(TEXT_TABLE_HEAD, "border-b text-left whitespace-nowrap")}>
              <th className="min-w-[11rem] px-3 py-2 font-medium">Phân loại</th>
              <th className="px-3 py-2 text-right font-medium">Giá đang bán</th>
              <th className="px-3 py-2 text-right font-medium" title="Gõ giá riêng cho phân loại; bỏ trống = theo mức giảm của sản phẩm">
                Giá Flash Sale
              </th>
              <th className="px-3 py-2 text-right font-medium" title="Gõ số lượng riêng cho phân loại; bỏ trống = theo số lượng của sản phẩm">
                Số lượng
              </th>
              {seesCost && <th className="px-3 py-2 text-right font-medium">Lãi mỗi cái</th>}
              <th className="min-w-[9rem] px-3 py-2 font-medium">Tình trạng</th>
              <th className="px-3 py-2 text-right font-medium">Chạy</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {plan.leaves.map((l) => {
              const o = own.get(l.externalId);
              const excluded = o?.excluded ?? false;
              return (
                <tr key={l.externalId} className={cn(!l.ok && "bg-slate-50/60")}>
                  <td className="px-3 py-2">
                    <span className="block text-slate-900 [overflow-wrap:anywhere]">{l.variantName ?? "Không phân loại"}</span>
                    <span className="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{l.channelSku}</span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap text-slate-700">
                    <Money value={l.listPrice} />
                    {l.basePrice > l.listPrice && (
                      <span className={cn(TEXT_SUB, "block tabular-nums")}>
                        giá gốc <span className="line-through">{formatNumber(l.basePrice)}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1.5">
                      <span
                        className={cn(TEXT_SUB, "tabular-nums whitespace-nowrap")}
                        title={l.basePrice > l.listPrice ? `So với giá gốc ${formatNumber(l.basePrice)} đ` : "So với giá đang bán"}
                      >
                        −{String(l.discountPercent).replace(".", ",")}%
                      </span>
                      <CurrencyInput
                        value={String(o?.promoPrice ?? l.promoPrice)}
                        onValueChange={(v) => onLeaf(l.externalId, { promoPrice: Number(v) > 0 ? Number(v) : null })}
                        disabled={excluded}
                        className={cn("h-8 w-28 text-right tabular-nums", l.belowFloor && "border-amber-400")}
                        aria-label={`Giá Flash Sale của ${l.variantName ?? l.channelSku}`}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col items-end">
                      <Input
                        // Phân loại không giới hạn và chưa có số riêng: để trống, không hiện "0".
                        value={o?.promoStock ? String(o.promoStock) : l.unlimited ? "" : String(l.promoStock)}
                        onChange={(e) => onLeaf(l.externalId, { promoStock: Number(digits(e.target.value, 4)) || null })}
                        inputMode="numeric"
                        disabled={excluded}
                        placeholder={l.unlimited ? "∞" : undefined}
                        className="h-8 w-16 text-right tabular-nums"
                        title={`${l.unlimited ? "Không giới hạn. " : ""}Còn bán được ${formatNumber(l.available)}`}
                        aria-label={`Số lượng của ${l.variantName ?? l.channelSku}${l.unlimited ? ", đang không giới hạn" : ""}`}
                      />
                      {/* Đặt theo % tồn và chưa gõ số riêng: nói rõ số cái này từ đâu ra. */}
                      {draft.stockMode === "PERCENT" && !o?.promoStock && !excluded && (
                        <span className={cn(TEXT_SUB, "mt-1 whitespace-nowrap tabular-nums")}>
                          {formatNumber(draft.promoStock)}% của {formatNumber(Math.max(0, l.available))}
                        </span>
                      )}
                    </div>
                  </td>
                  {seesCost && (
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {l.profit === null ? (
                        <span className={TEXT_SUB}>chưa có giá vốn</span>
                      ) : (
                        <span className={cn("tabular-nums", l.profit < 0 ? "text-red-500" : "text-slate-900")} title={l.floorPrice !== null ? `Giá hòa vốn ${formatNumber(l.floorPrice)} đ` : undefined}>
                          <Money value={l.profit} />
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 text-xs">
                    {l.ok ? (
                      <span className="text-emerald-700">
                        Chạy{l.belowFloor ? " (dưới hòa vốn)" : ""}
                        {!l.linked && (
                          <span className={cn(TEXT_SUB, "block")} title="Phân loại chưa nối Tổng kho hoặc chưa bật đồng bộ tồn nên số lượng tính theo tồn trên sàn">
                            tồn theo sàn
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-amber-700">{l.reasonText}</span>
                    )}
                    {o && (o.promoPrice !== null || o.promoStock !== null) && (
                      <button type="button" className="mt-0.5 block text-muted-foreground underline hover:text-foreground" onClick={() => onLeaf(l.externalId, { promoPrice: null, promoStock: null })}>
                        bỏ số riêng
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end">
                      <Switch checked={!excluded} onCheckedChange={(v) => onLeaf(l.externalId, { excluded: !v })} aria-label={`Cho phân loại ${l.variantName ?? l.channelSku} chạy Flash Sale`} />
                    </div>
                  </td>
                </tr>
              );
            })}
            {plan.leaves.length === 0 && (
              <tr>
                <td colSpan={seesCost ? 7 : 6} className="px-3 py-6 text-center text-muted-foreground">
                  Sản phẩm không còn phân loại nào đang bán trên sàn.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
