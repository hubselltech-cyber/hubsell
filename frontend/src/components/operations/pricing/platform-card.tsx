"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";

import { CategoryPicker } from "@/components/operations/pricing/category-picker";
import { PercentField } from "@/components/operations/pricing/percent-field";
import { buildDeductions, isEditable, OTHER_FEE_ID, programPercent, programRateText, toNumber, type ListingSetup, type PricingState, type ShopSetup } from "@/components/operations/pricing/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Money } from "@/components/ui/money";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { CHANNEL_META } from "@/lib/channel-meta";
import { CHANNEL_COLORS } from "@/lib/chart-colors";
import { formatNumber } from "@/lib/format";
import { categoryRate, flattenCategories, type CategoryLeaf } from "@/lib/pricing/category-fees";
import type { FeeLine, FeeSchedule, ShopType } from "@/lib/pricing/fee-schedule";
import { breakdownAt, deductionAmount, formatPercent, parsePercent, suggestPrice, type PriceBreakdown } from "@/lib/pricing/price-calc";
import { cn } from "@/lib/utils";

const SHOP_TYPES: { key: ShopType; label: string }[] = [
  { key: "normal", label: "Shop thường" },
  { key: "mall", label: "Mall" },
];

/** Nạp cây phí theo ngành của một bản bảng phí (tệp tách riêng, tải một lần khi thẻ hiện). */
function useCategoryLeaves(schedule: FeeSchedule) {
  const [leaves, setLeaves] = useState<CategoryLeaf[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    schedule
      .loadCategories()
      .then((file) => alive && setLeaves(flattenCategories(file)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [schedule, attempt]);
  return {
    leaves,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}

/** "5,6 %, tối đa 50.000 ₫" / "2.750 ₫ mỗi đơn": mức của một khoản phí viết thành chữ. */
function rateText(percent: number | null, perOrder: number, cap: number | null): string {
  const parts: string[] = [];
  if (percent) parts.push(formatPercent(percent));
  if (perOrder) parts.push(`${formatNumber(perOrder)} ₫ mỗi đơn`);
  if (cap) parts.push(`tối đa ${formatNumber(cap)} ₫`);
  return parts.join(", ");
}

/** Thanh chia tiền của một đơn. Chỉ phần LÃI mang màu tín hiệu; ba phần chi là ba bậc xám. */
function SplitBar({ b }: { b: PriceBreakdown }) {
  const fees = b.byGroup.category + b.byGroup.required + b.byGroup.program;
  const others = b.byGroup.tax + b.byGroup.marketing;
  const parts = [
    { label: "Vốn, đóng gói", value: b.baseCost, className: "bg-slate-300" },
    { label: "Phí sàn", value: fees, className: "bg-slate-500" },
    { label: "Thuế, tiếp thị", value: others, className: "bg-slate-400" },
    { label: "Lãi", value: Math.max(b.profit, 0), className: "bg-emerald-500" },
  ].filter((p) => p.value > 0);
  // Lỗ thì tổng chi vượt giá bán: chia theo tổng chi để thanh vẫn kín, không tràn.
  const total = Math.max(b.price, b.baseCost + b.deducted) || 1;
  return (
    <div>
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-slate-100" aria-hidden>
        {parts.map((p) => (
          <span key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5 whitespace-nowrap">
            <span className={cn("size-2 rounded-sm", p.className)} aria-hidden />
            {p.label} <span className="tabular-nums text-slate-700">{formatNumber(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Một dòng khoản trừ: tên + mức ở trái, số tiền ở phải. */
function FeeRow({
  label,
  hint,
  amount,
  muted,
  toggle,
  field,
}: {
  label: string;
  hint?: string;
  amount: number | null;
  muted?: boolean;
  /** Công tắc bật tắt, đứng đầu dòng. */
  toggle?: React.ReactNode;
  /** Ô nhập mức %, nằm ở dòng dưới tên: thẻ hẹp nhất (cột 300 px) không đủ chỗ cho ô này cùng dòng với số tiền. */
  field?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-start gap-3 py-2">
      {toggle && <span className="flex h-5 items-center">{toggle}</span>}
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm leading-5", muted ? "text-slate-500" : "text-slate-900")}>{label}</p>
        {field ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {field}
            {hint && <span className="text-xs text-slate-500">{hint}</span>}
          </div>
        ) : (
          hint && <p className="text-xs text-slate-500">{hint}</p>
        )}
      </div>
      <span className={cn("shrink-0 text-right text-sm leading-5 tabular-nums", muted ? "text-slate-400" : "text-slate-700")}>{amount === null ? "–" : <Money value={amount} negative={amount > 0} />}</span>
    </div>
  );
}

/**
 * THẺ MỘT SÀN của màn Tính giá bán: loại shop + ngành hàng + giá bán → lãi mỗi đơn, giá hòa vốn, giá để
 * đạt mức lãi, các gói bật tắt. Tự nạp bảng phí theo ngành của sàn mình; mọi phép tính chạy trong trình duyệt.
 */
export function PlatformCard({
  schedule,
  state,
  onShopChange,
  onListingChange,
}: {
  schedule: FeeSchedule;
  state: PricingState;
  onShopChange: (patch: Partial<ShopSetup>) => void;
  onListingChange: (patch: Partial<ListingSetup>) => void;
}) {
  const platform = schedule.platform;
  const shop = state.shops[platform];
  const listing = state.listings[platform];
  const name = CHANNEL_META[platform].label;
  const { leaves, failed, retry } = useCategoryLeaves(schedule);

  const leaf = useMemo(() => leaves?.find((l) => l.key === listing.categoryKey) ?? null, [leaves, listing.categoryKey]);
  const categoryPercent = leaf ? categoryRate(leaf, shop.shopType) : null;
  const hasCost = state.cost !== "";
  const margin = parsePercent(state.margin) ?? 0;
  const price = toNumber(listing.price);

  const calc = useMemo(() => {
    if (!hasCost || categoryPercent === null) return null;
    const input = { cost: toNumber(state.cost), extraCost: toNumber(state.extraCost), deductions: buildDeductions(state, schedule, categoryPercent) };
    return { input, breakEven: suggestPrice(input, 0), target: suggestPrice(input, margin), at: price > 0 ? breakdownAt(input, price) : null };
  }, [hasCost, categoryPercent, state, schedule, margin, price]);

  const at = calc?.at ?? null;
  const status = !at ? null : at.profit < 0 ? "loss" : at.marginPercent + 1e-9 < margin ? "below" : "ok";
  const otherLines = at?.lines.filter((l) => l.deduction.group !== "program") ?? [];

  const setProgram = (line: FeeLine, on: boolean) => onShopChange({ programs: { ...shop.programs, [line.id]: on } });

  return (
    <Card className="@container gap-0 py-0 hover:translate-y-0 hover:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: CHANNEL_COLORS[platform] }} aria-hidden />
          {name}
        </h2>
        <Segmented ariaLabel={`Loại shop trên ${name}`} value={shop.shopType} items={SHOP_TYPES} onChange={(shopType) => onShopChange({ shopType })} />
      </div>

      <div className="grid gap-x-6 @2xl:grid-cols-2">
        <div className="space-y-3 p-4">
          <div>
            <p className="mb-1.5 text-sm text-slate-500">Ngành hàng</p>
            <CategoryPicker
              leaves={leaves}
              failed={failed}
              onRetry={retry}
              shopType={shop.shopType}
              value={categoryPercent === null ? null : leaf}
              onChange={(next) => onListingChange({ categoryKey: next.key })}
              ariaLabel={`Ngành hàng trên ${name}`}
            />
          </div>

          <div>
            <label htmlFor={`price-${platform}`} className="mb-1.5 block text-sm text-slate-500">
              Giá bán
            </label>
            <div className="relative">
              <CurrencyInput
                id={`price-${platform}`}
                value={listing.price}
                onValueChange={(price) => onListingChange({ price })}
                placeholder="0"
                className="h-11 pr-8 text-base tabular-nums md:text-base"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-400" aria-hidden>
                ₫
              </span>
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 p-3" aria-live="polite">
            {!calc ? (
              <p className="py-3 text-sm text-slate-500">{!hasCost ? "Nhập giá vốn ở trên để bắt đầu." : "Chọn ngành hàng để tính phí của sàn."}</p>
            ) : (
              <>
                {at ? (
                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm text-slate-500">{at.profit < 0 ? "Lỗ mỗi đơn" : "Lãi mỗi đơn"}</p>
                        <span
                          className={cn(
                            "rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                            status === "loss" && "bg-red-50 text-red-600",
                            status === "below" && "bg-amber-50 text-amber-700",
                            status === "ok" && "bg-emerald-50 text-emerald-700"
                          )}
                        >
                          {status === "loss" ? "Đang lỗ" : status === "below" ? "Dưới mức muốn" : "Đạt mức muốn"}
                        </span>
                      </div>
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                        <span className={cn("text-3xl leading-tight font-semibold tabular-nums", at.profit < 0 ? "text-red-500" : "text-emerald-600")}>
                          {at.profit < 0 && "−"}
                          <Money value={Math.abs(at.profit)} symbolClassName="text-current opacity-60" />
                        </span>
                        <span className="text-sm whitespace-nowrap text-slate-500">{formatPercent(Math.round(Math.abs(at.marginPercent) * 10) / 10)} giá bán</span>
                      </p>
                    </div>
                    <SplitBar b={at} />
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Nhập giá bán để xem lãi mỗi đơn{calc.target === null ? "." : ", hoặc dùng giá gợi ý bên dưới."}</p>
                )}

                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
                  <div>
                    <dt className="text-xs text-slate-500">Giá hòa vốn</dt>
                    <dd className="text-base font-semibold tabular-nums text-slate-900">{calc.breakEven === null ? "Không có" : <Money value={calc.breakEven} />}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Giá để lãi {formatPercent(margin)}</dt>
                    <dd className="text-base font-semibold tabular-nums text-slate-900">{calc.target === null ? "Không có" : <Money value={calc.target} />}</dd>
                  </div>
                </dl>
                {calc.target === null ? (
                  <p className="mt-2 text-xs text-slate-500">Phí cộng mức lãi đã vượt 100 % giá bán nên không giá nào đạt. Hạ mức lãi hoặc tắt bớt gói.</p>
                ) : (
                  calc.target !== price && (
                    <Button variant="outline" size="lg" className="mt-3 w-full" onClick={() => onListingChange({ price: String(calc.target) })}>
                      Dùng giá {formatNumber(calc.target)} ₫
                    </Button>
                  )
                )}
              </>
            )}
          </div>
        </div>

        <div className="border-t border-slate-200 px-4 py-3 @2xl:border-t-0 @2xl:border-l">
          <p className="pb-1 text-xs font-medium text-slate-500">Gói shop đang tham gia</p>
          {schedule.programs.map((line) => {
            const on = Boolean(shop.programs[line.id]);
            const percent = programPercent(line, shop);
            const editable = isEditable(line);
            const missing = on && editable && percent === null;
            const amount = on && price > 0 && calc ? deductionAmount({ id: line.id, label: line.label, group: "program", percent: percent ?? 0, cap: line.capPerItem, perOrder: line.perOrder }, price) : null;
            const hint = editable
              ? missing
                ? "Nhập % sàn đang thu của shop"
                : [line.capPerItem ? `Tối đa ${formatNumber(line.capPerItem)} ₫` : "", line.basis === "reference" ? "Mức tham khảo" : ""].filter(Boolean).join(". ") || undefined
              : [rateText(line.percent, line.perOrder, line.capPerItem), line.basis === "reference" ? "mức tham khảo" : ""].filter(Boolean).join(", ");
            return (
              <FeeRow
                key={line.id}
                label={line.label}
                hint={hint}
                amount={amount}
                muted={!on}
                toggle={<Switch checked={on} onCheckedChange={(v) => setProgram(line, v)} aria-label={`${line.label} trên ${name}`} />}
                field={
                  editable && (
                    <PercentField
                      value={programRateText(line, shop)}
                      onChange={(text) => onShopChange({ rates: { ...shop.rates, [line.id]: text } })}
                      ariaLabel={`Mức phí ${line.label} trên ${name}, phần trăm`}
                      disabled={!on}
                    />
                  )
                }
              />
            );
          })}

          <FeeRow
            label="Phí khác"
            amount={at?.lines.find((l) => l.deduction.id === OTHER_FEE_ID)?.amount ?? null}
            muted={!parsePercent(shop.otherFee)}
            hint="Khoản sàn thu thêm mà ở trên chưa có"
            // Khoảng trống rộng bằng công tắc để tên dòng này thẳng cột với tên các gói phía trên.
            toggle={<span className="w-9" aria-hidden />}
            field={<PercentField value={shop.otherFee} onChange={(otherFee) => onShopChange({ otherFee })} ariaLabel={`Phí khác trên ${name}, phần trăm giá bán`} />}
          />

          <details className="group border-t border-slate-200">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm text-slate-900 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-1.5">
                Các khoản còn lại
                <ChevronDown className="size-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
              </span>
              <span className="tabular-nums text-slate-700">{at ? <Money value={otherLines.reduce((s, l) => s + l.amount, 0)} negative /> : "–"}</span>
            </summary>
            <div className="pb-2">
              <FeeRow label={schedule.categoryFeeLabel} hint={categoryPercent === null ? "Theo ngành hàng" : `${formatPercent(categoryPercent)}, theo ngành hàng`} amount={otherLines.find((l) => l.deduction.id === "category")?.amount ?? null} />
              {schedule.required.map((line) => (
                <FeeRow key={line.id} label={line.label} hint={rateText(line.percent, line.perOrder, line.capPerItem)} amount={otherLines.find((l) => l.deduction.id === line.id)?.amount ?? null} />
              ))}
              {otherLines
                .filter((l) => l.deduction.group === "tax" || l.deduction.group === "marketing")
                .map((l) => (
                  <FeeRow key={l.deduction.id} label={l.deduction.label} hint={formatPercent(l.deduction.percent)} amount={l.amount} />
                ))}
            </div>
          </details>
        </div>
      </div>
    </Card>
  );
}
