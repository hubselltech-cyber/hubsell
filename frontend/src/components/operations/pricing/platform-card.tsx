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
import { categoryRate, findCategory, flattenCategories, type CategoryLeaf } from "@/lib/pricing/category-fees";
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
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-200/70" aria-hidden>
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

type ResultTone = "ok" | "below" | "loss" | "none";

/**
 * Khối kết quả là TRỌNG TÂM của thẻ (anh Trung 25/12/2026: "giao diện này có hơi phẳng"): nền + viền đổi
 * theo trạng thái để nhìn lướt ba thẻ là biết sàn nào đạt, sàn nào chưa. Thẻ gốc của app một lớp, không
 * bóng — thứ bậc ở đây đến từ nền và cỡ chữ, không thêm bóng đổ. Nền pastel họ rose đi với chữ red-500.
 */
const RESULT_TONE: Record<ResultTone, { frame: string; surface: string; chip: string; number: string; label: string }> = {
  ok: { frame: "border-emerald-200", surface: "bg-emerald-50", chip: "border-emerald-200 text-emerald-700", number: "text-emerald-600", label: "Đạt mức muốn" },
  // Còn lãi nhưng chưa tới mức muốn: nền vàng đã báo, con số để màu chữ thường — xanh trên nền vàng nhìn như hai tín hiệu cãi nhau.
  below: { frame: "border-amber-200", surface: "bg-amber-50", chip: "border-amber-200 text-amber-700", number: "text-slate-900", label: "Dưới mức muốn" },
  loss: { frame: "border-rose-200", surface: "bg-rose-50", chip: "border-rose-200 text-red-600", number: "text-red-500", label: "Đang lỗ" },
  none: { frame: "border-slate-200", surface: "bg-slate-50", chip: "", number: "", label: "" },
};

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

  const leaf = useMemo(() => (leaves ? findCategory(leaves, listing.categoryKey) : null), [leaves, listing.categoryKey]);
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
  const status: ResultTone = !at ? "none" : at.profit < 0 ? "loss" : at.marginPercent + 1e-9 < margin ? "below" : "ok";
  const tone = RESULT_TONE[status];
  // Chưa chọn ngành thì chưa tính được gì: thẻ thu gọn còn ô chọn ngành + một dòng nhắc.
  const ready = categoryPercent !== null;
  const otherLines = at?.lines.filter((l) => l.deduction.group !== "program") ?? [];

  const setProgram = (line: FeeLine, on: boolean) => onShopChange({ programs: { ...shop.programs, [line.id]: on } });

  return (
    <Card className="@container gap-0 py-0 hover:translate-y-0 hover:shadow-none">
      {/* Vạch màu của sàn ở mép trên: ba thẻ cùng khuôn, nhìn lướt là phân biệt được (màu ở lib/chart-colors). */}
      <span className="block h-[3px] shrink-0" style={{ backgroundColor: CHANNEL_COLORS[platform] }} aria-hidden />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4">
        <h2 className="text-base font-semibold text-slate-900">{name}</h2>
        <Segmented ariaLabel={`Loại shop trên ${name}`} value={shop.shopType} items={SHOP_TYPES} onChange={(shopType) => onShopChange({ shopType })} />
      </div>

      <div className={cn("grid gap-x-6", ready && "@2xl:grid-cols-2")}>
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

          {!ready && (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">
              Chọn ngành hàng để xem phí, giá hòa vốn và giá nên bán trên {name}.
            </p>
          )}

          {ready && (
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
          )}

          {ready && (
          <div className={cn("overflow-hidden rounded-xl border", tone.frame)} aria-live="polite">
            {!calc ? (
              <p className="bg-slate-50 px-3 py-6 text-sm text-slate-500">Nhập giá vốn ở trên để bắt đầu.</p>
            ) : (
              <>
                <div className={cn("p-3", tone.surface)}>
                {at ? (
                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm text-slate-500">{at.profit < 0 ? "Lỗ mỗi đơn" : "Lãi mỗi đơn"}</p>
                        <span className={cn("rounded-md border bg-card px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone.chip)}>{tone.label}</span>
                      </div>
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                        <span className={cn("text-3xl leading-tight font-semibold tabular-nums", tone.number)}>
                          {at.profit < 0 && "−"}
                          <Money value={Math.abs(at.profit)} symbolClassName="text-current opacity-60" />
                        </span>
                        <span className="text-sm whitespace-nowrap text-slate-500">{formatPercent(Math.round(Math.abs(at.marginPercent) * 10) / 10)} giá bán</span>
                      </p>
                    </div>
                    <SplitBar b={at} />
                  </div>
                ) : (
                  <p className="py-1 text-sm text-slate-500">Nhập giá bán để xem lãi mỗi đơn{calc.target === null ? "." : ", hoặc dùng giá gợi ý bên dưới."}</p>
                )}
                </div>

                {/* Hai con số khách tới màn này để lấy: đứng riêng trên nền trắng, cỡ to hơn chữ chú thích. */}
                <dl className={cn("grid grid-cols-2 divide-x divide-slate-200 border-t bg-card", tone.frame)}>
                  <div className="p-3">
                    <dt className="text-xs text-slate-500">Giá hòa vốn</dt>
                    <dd className="mt-0.5 text-xl leading-tight font-semibold tabular-nums text-slate-900">{calc.breakEven === null ? "Không có" : <Money value={calc.breakEven} />}</dd>
                    {calc.breakEven !== null && <dd className="mt-1.5 text-xs text-slate-500">Dưới giá này là lỗ</dd>}
                  </div>
                  <div className="p-3">
                    <dt className="text-xs text-slate-500">Giá để lãi {formatPercent(margin)}</dt>
                    <dd className="mt-0.5 text-xl leading-tight font-semibold tabular-nums text-slate-900">{calc.target === null ? "Không có" : <Money value={calc.target} />}</dd>
                    {/* Nút nằm ngay dưới con số nó áp: một nút nhỏ mỗi thẻ, không thành ba thanh to ngang màn.
                        Giá đang bán đã đạt mức muốn (cao hơn giá gợi ý) thì nút chỉ là nút phụ: nút chính ở đây
                        sẽ như giục khách hạ giá. */}
                    {calc.target !== null &&
                      (calc.target !== price ? (
                        <dd className="mt-1.5">
                          <Button size="sm" variant={status === "ok" ? "outline" : "default"} className="w-full" onClick={() => onListingChange({ price: String(calc.target) })} aria-label={`Dùng giá ${formatNumber(calc.target)} ₫ trên ${name}`}>
                            Dùng giá này
                          </Button>
                        </dd>
                      ) : (
                        <dd className="mt-1.5 text-xs text-slate-500">Đang dùng giá này</dd>
                      ))}
                  </div>
                </dl>
                {calc.target === null && (
                  <p className="border-t border-slate-200 bg-card px-3 py-2 text-xs text-slate-500">Phí cộng mức lãi đã vượt 100 % giá bán nên không giá nào đạt. Hạ mức lãi hoặc tắt bớt gói.</p>
                )}
              </>
            )}
          </div>
          )}
        </div>

        {ready && (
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
        )}
      </div>
    </Card>
  );
}
