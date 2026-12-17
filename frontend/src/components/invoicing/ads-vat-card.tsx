"use client";

import { useState } from "react";
import { Loader2, Megaphone } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ApiError, saveAdsVatSetting, type AdsVatPlatformDTO } from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * THUẾ GTGT QUẢNG CÁO theo từng sàn (26/11/2026, tách sàn + nhập % 17/12/2026) — sàn cộng thêm
 * lúc nạp tiền quảng cáo. Công tắc lưu ngay khi gạt; ô % chỉ lưu khi bấm Lưu / Enter vì mỗi lần
 * đổi là lợi nhuận mọi báo cáo đổi theo.
 */

/** Thuế suất GTGT phổ thông — mức cao nhất của Luật Thuế GTGT 48/2024/QH15, Điều 9. */
const MAX_LEGAL_VAT_PERCENT = 10;

/** 5.5 → "5,5" */
const formatPercent = (n: number) => String(n).replace(".", ",");

/** "5,5" → 5.5; trống / không phải số / ngoài 0–99,99 → null. */
function parsePercent(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d*)?$/.test(t)) return null;
  const n = Number(t);
  return n <= 99.99 ? n : null;
}

/** "2027-01-01" → "01/01/2027", lùi `back` ngày. */
function dayLabel(key: string, back = 0): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - back);
  const [y, m, day] = d.toISOString().slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
}

export function AdsVatCard({
  items,
  onSaved,
}: {
  items: AdsVatPlatformDTO[];
  /** Một sàn vừa lưu xong — chỉ thay đúng sàn đó, để hai lệnh lưu gần nhau về lệch thứ tự không đè nhau. */
  onSaved: (item: AdsVatPlatformDTO) => void;
}) {
  return (
    <Card className="max-w-2xl shadow-sm">
      <CardHeader className="border-b pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Megaphone className="size-5 text-slate-500" />
          Thuế GTGT quảng cáo
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 pt-5">
        <p className={TEXT_SUB}>
          Khi bạn nạp tiền quảng cáo, sàn cộng thêm thuế GTGT ngoài số tiền quảng cáo. Sàn nào
          bật thì Báo cáo dòng tiền, Tổng quan và Lãi/Lỗ cộng khoản thuế này vào chi phí, kể cả
          khi xem lại các kỳ cũ.
        </p>
        <div className="divide-y rounded-lg border">
          {items.map((item) => (
            <AdsVatRow
              // Mức đang lưu đổi (lưu xong / về mặc định) → dựng lại hàng để ô nhập theo số mới.
              key={`${item.platform}:${item.ratePercent}`}
              item={item}
              onSaved={onSaved}
            />
          ))}
        </div>
        <p className={TEXT_SUB}>
          Shop là công ty kê khai khấu trừ thuế GTGT: tắt ở sàn mà bạn được khấu trừ lại thuế này.
        </p>
      </CardContent>
    </Card>
  );
}

function AdsVatRow({
  item,
  onSaved,
}: {
  item: AdsVatPlatformDTO;
  onSaved: (item: AdsVatPlatformDTO) => void;
}) {
  const { label, className: badgeClass } = CHANNEL_META[item.platform];
  const [draft, setDraft] = useState(formatPercent(item.ratePercent));
  const [busy, setBusy] = useState(false);

  const value = parsePercent(draft);
  const dirty = item.enabled && value !== item.ratePercent;

  async function save(
    patch: { enabled?: boolean; ratePercent?: number | null },
    done: (saved: AdsVatPlatformDTO) => string
  ) {
    setBusy(true);
    try {
      const { adsVat } = await saveAdsVatSetting({ platform: item.platform, ...patch });
      const saved = adsVat.find((x) => x.platform === item.platform) ?? item;
      onSaved(saved);
      toast.success(done(saved));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không lưu được thuế quảng cáo");
    } finally {
      setBusy(false);
    }
  }

  const saveRate = (ratePercent: number | null) =>
    save({ ratePercent }, (s) => `Đã lưu: thuế quảng cáo ${label} ${formatPercent(s.ratePercent)}%`);

  function handleToggle(enabled: boolean) {
    setDraft(formatPercent(item.ratePercent)); // bỏ số đang gõ dở, không lưu kèm
    void save({ enabled }, () =>
      enabled
        ? `Đã bật: báo cáo cộng thuế quảng cáo ${label} vào chi phí`
        : `Đã tắt: báo cáo không cộng thuế quảng cáo ${label}`
    );
  }

  return (
    <div className="space-y-1.5 p-4">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
            badgeClass
          )}
        >
          {label}
        </span>

        <form
          className="flex shrink-0 items-center gap-2 sm:gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty && value !== null && !busy) void saveRate(value);
          }}
        >
          {dirty && (
            <Button type="submit" size="sm" disabled={busy || value === null}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Lưu
            </Button>
          )}
          <div className="relative w-20">
            <Input
              inputMode="decimal"
              autoComplete="off"
              maxLength={5}
              aria-label={`% thuế GTGT quảng cáo ${label}`}
              aria-invalid={item.enabled && value === null}
              disabled={!item.enabled || busy}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setDraft(formatPercent(item.ratePercent));
              }}
              className="pr-7 text-right tabular-nums"
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">
              %
            </span>
          </div>
          <Switch
            aria-label={`Tính thuế GTGT quảng cáo ${label} vào chi phí`}
            checked={item.enabled}
            disabled={busy}
            onCheckedChange={handleToggle}
          />
        </form>
      </div>
      <RowNote item={item} value={value} dirty={dirty} busy={busy} onReset={() => saveRate(null)} />
    </div>
  );
}

/** Một câu dưới tên sàn: đang tắt / gõ sai / gõ lạ / mức tự nhập / mức mặc định. */
function RowNote({
  item,
  value,
  dirty,
  busy,
  onReset,
}: {
  item: AdsVatPlatformDTO;
  value: number | null;
  dirty: boolean;
  busy: boolean;
  onReset: () => void;
}) {
  if (!item.enabled) return <p className={TEXT_SUB}>Đang tắt, báo cáo không cộng khoản thuế này.</p>;
  if (value === null) {
    return <p className="text-xs text-rose-600">Nhập số từ 0 đến 99,99.</p>;
  }
  if (dirty && value > MAX_LEGAL_VAT_PERCENT) {
    return (
      <p className="text-xs text-amber-700">
        Thuế GTGT cao nhất hiện nay là {MAX_LEGAL_VAT_PERCENT}%. Bạn xem lại hóa đơn trước khi lưu.
      </p>
    );
  }
  if (item.isCustom) {
    return (
      <p className={TEXT_SUB}>
        Mức bạn tự nhập.{" "}
        <button
          type="button"
          disabled={busy}
          onClick={onReset}
          className="font-medium text-primary hover:underline disabled:opacity-50"
        >
          Về mặc định {formatPercent(item.defaultPercent)}%
        </button>
      </p>
    );
  }
  if (item.nextDefault) {
    return (
      <p className={TEXT_SUB}>
        Mức mặc định {formatPercent(item.defaultPercent)}% tới hết {dayLabel(item.nextDefault.from, 1)},
        sau đó tự đổi thành {formatPercent(item.nextDefault.percent)}% theo luật.
      </p>
    );
  }
  if (item.defaultPercent === 0) {
    return (
      <p className={TEXT_SUB}>
        {CHANNEL_META[item.platform].label} chưa công bố mức thuế. Hóa đơn quảng cáo của bạn có thuế
        thì nhập mức đó vào đây.
      </p>
    );
  }
  return <p className={TEXT_SUB}>Mức mặc định {formatPercent(item.defaultPercent)}%.</p>;
}
