"use client";

import { useEffect, useState } from "react";

import { RevenueCostChart } from "@/components/dashboard/revenue-cost-chart";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import type { AnalyticsResponse, ChannelName } from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber } from "@/lib/format";
import {
  formatPct,
  splitPercent,
  summarizeSalesSource,
  type SalesSourceSummary,
  type SourcePart,
  type SourceSplit,
} from "@/lib/sales-source";
import { moneyTone, TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

type Mode = "day" | "source";

/** Nhớ chế độ khách chọn lần trước (theo trình duyệt). */
const MODE_KEY = "hubsell:dashboard:revenue-card-mode";

/**
 * Ba nhóm nguồn — màu lấy từ thang Tailwind chuẩn (globals.css tự lật cho bản
 * tối). Liên kết dùng amber-500: cùng màu lát "Phí tiếp thị liên kết" ở thẻ Cơ
 * cấu Chi phí bên cạnh, để mắt nối được hai thẻ. Chờ quyết toán dùng teal-500
 * (21/12/2026, trước là xám slate-300 — chìm vào nền, nhìn như thanh trống):
 * tách rõ khỏi xanh dương và vàng cả với mắt mù màu; tím thì KHÔNG, lẫn với xanh dương.
 */
const GROUPS = [
  { key: "own", label: "Shop tự bán", color: "bg-blue-500" },
  { key: "affiliate", label: "Qua tiếp thị liên kết", color: "bg-amber-500" },
  { key: "pending", label: "Chờ quyết toán", color: "bg-teal-500" },
] as const;

/** Thanh chia ba đoạn theo doanh số; đoạn 0 đồng không vẽ. */
function SplitBar({ split, className }: { split: SourceSplit; className?: string }) {
  const pcts = splitPercent(GROUPS.map((g) => split[g.key].revenue));
  return (
    <div
      className={cn("flex w-full gap-0.5 overflow-hidden rounded-full", className)}
      role="img"
      aria-label={GROUPS.map((g, i) => `${g.label} ${formatPct(pcts[i])}%`).join(", ")}
    >
      {GROUPS.map((g, i) =>
        split[g.key].revenue > 0 ? (
          <div
            key={g.key}
            title={`${g.label}: ${formatPct(pcts[i])}%`}
            className={cn("h-full min-w-1", g.color)}
            style={{ flexGrow: split[g.key].revenue, flexBasis: 0 }}
          />
        ) : null,
      )}
      {split.total.revenue <= 0 && <div className="h-full w-full bg-slate-100" />}
    </div>
  );
}

/**
 * Một Ô LỚN của nhóm đã rõ nguồn (anh Trung chọn dạng này 19/12/2026): số to, tỷ
 * trọng, hoa hồng đã trả, lãi đơn hàng. Dòng phụ dài thì phần "· x%" tự rớt xuống
 * dòng dưới — con số tiền không bao giờ bị cắt.
 */
function SourceTile({
  color,
  label,
  part,
  pct,
  fee,
}: {
  color: string;
  label: string;
  part: SourcePart;
  pct: number;
  fee: number;
}) {
  const rate = (v: number) => (part.revenue > 0 ? Math.round((v / part.revenue) * 1000) / 10 : null);
  const feeRate = fee !== 0 ? rate(fee) : null;
  const margin = rate(part.profit);
  return (
    <div className="min-w-0 rounded-lg bg-slate-50 p-3.5">
      <p className="flex items-center gap-2 text-[13px] text-slate-500">
        <span className={cn("size-2.5 shrink-0 rounded-[3px]", color)} />
        {label}
      </p>
      <Money
        value={part.revenue}
        className="mt-1 block text-xl font-semibold text-slate-900 tabular-nums"
      />
      <p className={cn(TEXT_SUB, "mt-0.5 tabular-nums")}>
        <span className="font-semibold text-slate-700">{formatPct(pct)}%</span> doanh số ·{" "}
        {formatNumber(part.count)} đơn
      </p>
      <dl className="mt-2.5 space-y-1 border-t border-slate-200 pt-2.5 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <dt
            className="shrink-0 text-slate-500"
            title="Phí tiếp thị liên kết sàn đã trừ trên các đơn này — bằng lát “Phí tiếp thị liên kết” ở thẻ Cơ cấu Chi phí."
          >
            Hoa hồng đã trả
          </dt>
          <dd className="flex flex-wrap items-baseline justify-end gap-x-1 text-right text-slate-900 tabular-nums">
            <Money value={fee} />
            {feeRate !== null && <span className="text-slate-500">· {formatPct(feeRate)}%</span>}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt
            className="shrink-0 text-slate-500"
            title="Sau giá vốn và phí sàn, chưa trừ quảng cáo và chi phí vận hành — cùng cách tính với trang Lãi/Lỗ thực hiện."
          >
            Lãi đơn hàng
          </dt>
          <dd
            className={cn(
              "flex flex-wrap items-baseline justify-end gap-x-1 text-right font-semibold tabular-nums",
              moneyTone(part.profit),
            )}
          >
            <Money value={part.profit} />
            {margin !== null && <span>· {formatPct(margin)}%</span>}
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * CHẾ ĐỘ "THEO NGUỒN" — đơn phát sinh trong kỳ chia theo phí tiếp thị liên kết
 * sàn đã báo (lib/sales-source.ts). Hai ô lớn cho nhóm đã rõ nguồn, một dòng cho
 * phần chờ quyết toán; ba phần cộng lại đúng "Tổng giá trị SP" của thẻ Tỷ trọng
 * kênh bán, hoa hồng bằng lát "Phí tiếp thị liên kết" ở Cơ cấu Chi phí.
 * KHÔNG có mũi tên ▲▼ so kỳ trước: kỳ trước đã quyết toán gần đủ còn kỳ này thì
 * chưa (phí về trễ 9–12 ngày), đem so là luôn ra "giảm" giả.
 */
function SourceView({ summary }: { summary: SalesSourceSummary }) {
  const { total, own, affiliate, pending } = summary;
  if (total.count === 0) {
    return (
      <p className="w-full py-10 text-center text-sm text-slate-500">
        Chưa có đơn nào trong kỳ này.
      </p>
    );
  }
  const [ownPct, affPct, pendingPct] = splitPercent(GROUPS.map((g) => summary[g.key].revenue));

  return (
    <div className="@container flex w-full flex-col">
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn(TEXT_SUB, "shrink-0 whitespace-nowrap")}>Tổng giá trị SP</span>
        {/* Thẻ hẹp: số đơn tự rớt xuống dòng dưới, con số tiền giữ nguyên. */}
        <span className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-right">
          <Money value={total.revenue} className="text-base font-semibold text-slate-900 tabular-nums" />
          <span className={cn(TEXT_SUB, "whitespace-nowrap tabular-nums")}>
            · {formatNumber(total.count)} đơn
          </span>
        </span>
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-3 @md:grid-cols-2">
        <SourceTile color={GROUPS[0].color} label={GROUPS[0].label} part={own} pct={ownPct} fee={0} />
        <SourceTile
          color={GROUPS[1].color}
          label={GROUPS[1].label}
          part={affiliate}
          pct={affPct}
          fee={affiliate.fee}
        />
      </div>

      <SplitBar split={summary} className="mt-3 h-2.5" />

      {pending.count > 0 && (
        <div className="mt-2.5 rounded-lg bg-teal-50 px-3.5 py-2">
          {/* Thẻ hẹp (điện thoại): cột % dời xuống dòng phụ; số quá dài thì con số rớt xuống dòng dưới, tên nhóm giữ một dòng. */}
          <div className="flex flex-wrap items-baseline gap-x-2.5">
            <span className={cn("size-2.5 shrink-0 self-center rounded-[3px]", GROUPS[2].color)} />
            <span className="flex-1 text-sm whitespace-nowrap text-slate-900">{GROUPS[2].label}</span>
            <Money
              value={pending.revenue}
              className="ml-auto shrink-0 text-sm font-semibold text-slate-900 tabular-nums"
            />
            <span className="hidden w-14 shrink-0 text-right text-sm text-slate-500 tabular-nums @sm:block">
              {formatPct(pendingPct)}%
            </span>
          </div>
          <p className={cn(TEXT_SUB, "mt-0.5 pl-5 tabular-nums")}>
            <span className="@sm:hidden">{formatPct(pendingPct)}% · </span>
            {formatNumber(pending.count)} đơn · chưa rõ nguồn; sàn quyết toán xong (khoảng 10
            ngày) tự về đúng nhóm.
          </p>
        </div>
      )}

      {/* MỘT DÒNG thay bảng "Theo từng sàn" (20/12/2026): bảng ba dòng làm thẻ cao hơn biểu đồ theo ngày
          116 px, kéo thẻ Cơ cấu Chi phí bên cạnh cao theo → vòng tròn lơ lửng giữa khoảng trống (anh Trung chỉ ra).
          Muốn soi kỹ một sàn thì đã có bộ lọc sàn ở đầu trang. */}
      {summary.platforms.length > 1 && (
        <p className={cn(TEXT_SUB, "mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums")}>
          <span>Tỷ trọng liên kết theo sàn:</span>
          {summary.platforms.map((p) => (
            <span key={p.channelName} className="whitespace-nowrap">
              {CHANNEL_META[p.channelName as ChannelName]?.label ?? p.channelName}{" "}
              <span className="font-semibold text-slate-700">
                {formatPct(splitPercent(GROUPS.map((g) => p[g.key].revenue))[1])}%
              </span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * Ô hàng 4 của Tổng quan — MỘT ô, HAI chế độ (anh Trung chốt 19/12/2026):
 * "Theo ngày" = biểu đồ Doanh thu vs Chi phí như cũ (mở sẵn); "Theo nguồn" =
 * shop tự bán / qua tiếp thị liên kết / chờ quyết toán. Chế độ khách chọn được
 * nhớ theo trình duyệt. Tài khoản không xem được tài chính (hoặc máy chủ chưa
 * có số nguồn) chỉ thấy biểu đồ theo ngày, không có nút đổi.
 */
export function RevenueSourceCard({
  analytics,
  seesFinancials,
  className,
}: {
  analytics: AnalyticsResponse | null;
  seesFinancials: boolean;
  className?: string;
}) {
  const [mode, setMode] = useState<Mode>("day");
  useEffect(() => {
    try {
      if (localStorage.getItem(MODE_KEY) === "source") setMode("source");
    } catch {
      // Trình duyệt chặn localStorage (chế độ riêng tư) — giữ mặc định.
    }
  }, []);
  const choose = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Không lưu được thì thôi, lần sau mở lại chế độ mặc định.
    }
  };

  const summary =
    seesFinancials && analytics ? summarizeSalesSource(analytics.ordersByChannel) : null;
  const active: Mode = summary ? mode : "day";

  return (
    <Card className={cn("h-full", className)}>
      <CardHeader>
        <CardTitle className="@max-sm/card-header:col-span-full">
          {active === "source"
            ? "Doanh số theo nguồn"
            : seesFinancials
              ? "Doanh thu vs Chi phí"
              : "Doanh thu theo ngày"}
        </CardTitle>
        <CardDescription className="@max-sm/card-header:col-span-full">
          {active === "source"
            ? "Đơn phát sinh trong kỳ, chia theo phí tiếp thị liên kết sàn đã báo."
            : seesFinancials
              ? "Chi phí/ngày = giá vốn + sàn khấu trừ + vận hành trong ngày."
              : "Giá trị đơn phát sinh theo từng ngày (không tính đơn hủy)."}
        </CardDescription>
        {summary && (
          // Thẻ hẹp: nút đổi chế độ xuống hàng riêng dưới mô tả, không ép tiêu đề thành cột chữ dọc.
          <CardAction className="@max-sm/card-header:col-start-1 @max-sm/card-header:row-span-1 @max-sm/card-header:row-start-3 @max-sm/card-header:mt-1 @max-sm/card-header:justify-self-start">
            <div className="flex items-center gap-1 rounded-lg border border-slate-200/80 bg-card p-1">
              {(
                [
                  ["day", "Theo ngày"],
                  ["source", "Theo nguồn"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active === key}
                  onClick={() => choose(key)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active === key
                      ? "bg-slate-100 text-slate-900"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className={cn(active === "source" && "flex flex-1 items-start")}>
        {active === "source" && summary ? (
          <SourceView summary={summary} />
        ) : (
          analytics && <RevenueCostChart data={analytics.revenueByDay} showCost={seesFinancials} />
        )}
      </CardContent>
    </Card>
  );
}
