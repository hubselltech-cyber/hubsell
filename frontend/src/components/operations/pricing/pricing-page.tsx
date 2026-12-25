"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";

import { OperationsFrame } from "@/components/operations/operations-frame";
import { PercentField } from "@/components/operations/pricing/percent-field";
import { PlatformCard } from "@/components/operations/pricing/platform-card";
import { loadState, saveState, type PricingState } from "@/components/operations/pricing/shared";
import { Card } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Switch } from "@/components/ui/switch";
import { CHANNEL_META } from "@/lib/channel-meta";
import { HOUSEHOLD_TAX_PERCENT, PRICING_PLATFORMS, scheduleFor, type PricingPlatform } from "@/lib/pricing/fee-schedule";
import { formatPercent } from "@/lib/pricing/price-calc";

/**
 * TÍNH GIÁ BÁN — mục con của Trợ lý vận hành (anh Trung 25/12/2026). docs/TINH-GIA-BAN.md.
 *
 * MỘT MÀN: khách nhập giá vốn một lần ở trên; dưới là ba thẻ Shopee · TikTok · Lazada, mỗi thẻ chọn
 * ngành + bật gói shop đang tham gia → ra ngay lãi mỗi đơn, giá hòa vốn, giá để đạt mức lãi muốn.
 *
 * Không gọi máy chủ, không gọi sàn: bảng phí nằm trong mã (lib/pricing/fee-schedule.ts + cây phí theo
 * ngành ở lib/pricing/data), phép tính chạy trong trình duyệt, những gì khách chọn lưu trên máy khách.
 */

const dmy = (iso: string) => iso.split("-").reverse().join("/");

function MoneyField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (digits: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm text-slate-500">
        {label}
      </label>
      <div className="relative">
        <CurrencyInput id={id} value={value} onValueChange={onChange} placeholder="0" className="h-11 bg-card pr-8 text-base tabular-nums md:text-base" />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-400" aria-hidden>
          ₫
        </span>
      </div>
    </div>
  );
}

export function PricingPage() {
  // null tới khi đọc xong phần đã lưu trên máy: bảng phí theo ngày và dữ liệu lưu chỉ có ở trình duyệt,
  // dựng sớm hơn thì khung dựng sẵn lúc build lệch với khung thật.
  const [state, setState] = useState<PricingState | null>(null);

  useEffect(() => {
    setState(loadState());
  }, []);

  useEffect(() => {
    if (state) saveState(state);
  }, [state]);

  const schedules = useMemo(() => PRICING_PLATFORMS.map((p) => scheduleFor(p)), []);
  const upcoming = schedules.filter((s) => s.upcoming);

  const patch = (next: Partial<PricingState>) => setState((s) => (s ? { ...s, ...next } : s));
  const patchShop = (p: PricingPlatform, next: Partial<PricingState["shops"][PricingPlatform]>) =>
    setState((s) => (s ? { ...s, shops: { ...s.shops, [p]: { ...s.shops[p], ...next } } } : s));
  const patchListing = (p: PricingPlatform, next: Partial<PricingState["listings"][PricingPlatform]>) =>
    setState((s) => (s ? { ...s, listings: { ...s.listings, [p]: { ...s.listings[p], ...next } } } : s));

  return (
    <OperationsFrame>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Nhập giá vốn, chọn ngành hàng và bật các gói shop đang tham gia. Hubsell tính theo bảng phí của từng sàn, cho biết giá hòa vốn và giá nên bán để
        đạt mức lãi bạn muốn.
      </p>

      {!state ? (
        <Card className="min-h-[420px] animate-pulse hover:translate-y-0 hover:shadow-none" aria-busy />
      ) : (
        <>
          {/* BĂNG ĐẦU VÀO CHUNG: nền xám nhạt, lõm hơn ba thẻ sàn trắng bên dưới — nhìn là biết đây là phần
              nhập một lần cho cả ba sàn, còn ba thẻ là kết quả từng sàn (anh Trung 25/12/2026 chê màn phẳng). */}
          <section aria-label="Đầu vào dùng chung cho cả ba sàn" className="rounded-xl border border-slate-200 bg-slate-100/70">
            <p className="px-4 pt-3 text-xs font-medium text-slate-500">Dùng chung cho cả ba sàn</p>
            <div className="grid items-end gap-4 px-4 pt-2 pb-4 sm:grid-cols-3">
              <MoneyField id="pricing-cost" label="Giá vốn" value={state.cost} onChange={(cost) => patch({ cost })} />
              <MoneyField id="pricing-extra" label="Đóng gói, chi phí khác mỗi đơn" value={state.extraCost} onChange={(extraCost) => patch({ extraCost })} />
              <div>
                <p className="mb-1.5 text-sm text-slate-500">Mức lãi muốn đạt</p>
                <div className="flex h-11 items-center gap-2">
                  <PercentField className="h-11 bg-card" value={state.margin} onChange={(margin) => patch({ margin })} ariaLabel="Mức lãi muốn đạt, phần trăm giá bán" />
                  <span className="text-sm text-slate-500">giá bán</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-x-8 gap-y-1 border-t border-slate-200 px-4 py-2">
              <label className="flex min-h-11 items-center gap-2.5 text-sm text-slate-900">
                <Switch checked={state.tax} onCheckedChange={(tax) => patch({ tax })} />
                <span>
                  Sàn khấu trừ thuế {formatPercent(HOUSEHOLD_TAX_PERCENT)} <span className="text-slate-500">(hộ, cá nhân kinh doanh)</span>
                </span>
              </label>
              <div className="flex min-h-11 items-center gap-2.5 text-sm text-slate-900">
                <label className="flex items-center gap-2.5">
                  <Switch checked={state.affiliateOn} onCheckedChange={(affiliateOn) => patch({ affiliateOn })} />
                  Hoa hồng tiếp thị liên kết
                </label>
                <PercentField className="bg-card" value={state.affiliate} onChange={(affiliate) => patch({ affiliate })} ariaLabel="Hoa hồng tiếp thị liên kết, phần trăm giá bán" disabled={!state.affiliateOn} />
              </div>
              <div className="flex min-h-11 items-center gap-2.5 text-sm text-slate-900">
                <label className="flex items-center gap-2.5">
                  <Switch checked={state.adsOn} onCheckedChange={(adsOn) => patch({ adsOn })} />
                  Quảng cáo
                </label>
                <PercentField className="bg-card" value={state.ads} onChange={(ads) => patch({ ads })} ariaLabel="Chi phí quảng cáo, phần trăm giá bán" disabled={!state.adsOn} />
              </div>
            </div>
          </section>

          <div className="grid items-start gap-4 xl:grid-cols-3">
            {schedules.map(({ schedule }) => (
              <PlatformCard
                key={schedule.platform}
                schedule={schedule}
                state={state}
                onShopChange={(next) => patchShop(schedule.platform, next)}
                onListingChange={(next) => patchListing(schedule.platform, next)}
              />
            ))}
          </div>

          <div className="max-w-3xl space-y-1.5 text-xs text-slate-500">
            {upcoming.length > 0 && (
              <p>
                {upcoming.map((s) => CHANNEL_META[s.schedule.platform].label).join(", ")} đang tính theo mức phí áp dụng từ {dmy(upcoming[0].schedule.effectiveFrom)} (thuế GTGT
                trên phí sàn tăng từ 8 % lên 10 %): giá đặt hôm nay sẽ bán sang kỳ phí mới.
              </p>
            )}
            <p>
              Tính cho đơn một sản phẩm, giá bán là giá sau khi trừ giảm giá của shop. Phí xử lý giao dịch của sàn còn tính trên tiền vận chuyển khách trả, màn này
              chưa gồm phần đó. Kết quả là ước tính, số chính xác xem ở đối soát của từng đơn.
            </p>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <span>Bảng phí soát ngày {dmy(schedules[0].schedule.checkedOn)}. Nguồn:</span>
              {schedules.map(({ schedule }) => (
                <a
                  key={schedule.platform}
                  href={schedule.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-700 underline decoration-dotted underline-offset-2 hover:decoration-solid"
                >
                  {schedule.sourceLabel}
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              ))}
            </p>
          </div>
        </>
      )}
    </OperationsFrame>
  );
}
