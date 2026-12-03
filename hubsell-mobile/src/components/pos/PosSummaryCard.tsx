import React, { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card } from "@/components/Card";
import { groupVN } from "@/lib/format";
import { hapticSelect } from "@/lib/haptics";
import { summaryStats, type PosStat } from "@/lib/pos-sales";
import { TABULAR } from "@/theme/tokens";
import type { PosDaySummary } from "@/types/pos";

/**
 * THẺ TỔNG KẾT HÔM NAY của Kho › Bán tại quầy (lát A, 03/12/2026). Cùng sáu số với dải tổng kết của web
 * (lib/pos-sales.ts → summaryStats). Bố cục một cột "nhãn trái — số phải": số tiền dài mấy cũng không tranh chỗ
 * nhau ở màn 320 px và cỡ chữ máy lớn. "Đã hủy" bấm được khi có hóa đơn hủy → mở danh sách kèm lý do.
 */
export function PosSummaryCard({
  summary,
  scopeLabel,
  error,
}: {
  /** null = đang tải lần đầu. */
  summary: PosDaySummary | null;
  /** "Cả quầy" / "Hóa đơn của Lan". */
  scopeLabel: string;
  error?: string | null;
}) {
  const [showCancelled, setShowCancelled] = useState(false);
  const stats = summary ? summaryStats(summary) : null;
  const by = (key: PosStat["key"]) => stats?.find((s) => s.key === key);
  const revenue = by("revenue");
  const count = by("saleCount");

  return (
    <Card className="mb-3 p-4">
      <View className="flex-row items-center justify-between gap-2">
        {/* Tiêu đề giữ nguyên một dòng; phạm vi ("Hóa đơn của <tên dài>") là thứ được cắt "…". */}
        <Text className="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">Tổng kết hôm nay</Text>
        <Text className="min-w-0 flex-1 text-right text-[11px] text-slate-400 dark:text-slate-500" numberOfLines={1}>
          {scopeLabel}
        </Text>
      </View>

      {!summary || !stats ? (
        error ? (
          <Text className="py-4 text-center text-xs text-amber-700 dark:text-amber-300">{error}</Text>
        ) : (
          <View className="items-center py-5">
            <ActivityIndicator size="small" color="#64748b" />
          </View>
        )
      ) : (
        <>
          <Text
            className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-50"
            style={TABULAR}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
          >
            {revenue?.value}
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400" style={TABULAR}>
            Doanh thu · {count?.value} hóa đơn
          </Text>
          {revenue?.sub ? (
            <Text className="text-[11px] text-amber-700 dark:text-amber-300" style={TABULAR}>
              {revenue.sub}
            </Text>
          ) : null}

          <View className="mt-3 border-t border-slate-100 pt-1 dark:border-slate-800">
            {(["cash", "transfer", "debt"] as const).map((key) => {
              const s = by(key);
              return s ? <StatRow key={key} stat={s} /> : null;
            })}
            <CancelledRow
              stat={by("cancelled")}
              open={showCancelled}
              onToggle={() => {
                hapticSelect();
                setShowCancelled((v) => !v);
              }}
            />
          </View>

          {showCancelled && summary.cancelledCount > 0 ? (
            <View className="mt-1 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
              {summary.cancelled.map((c, i) => (
                <View
                  key={c.orderId}
                  className={i > 0 ? "mt-2 border-t border-slate-200 pt-2 dark:border-slate-700" : ""}
                >
                  <View className="flex-row items-baseline justify-between gap-3">
                    <Text className="shrink text-xs font-semibold text-slate-900 dark:text-slate-100">{c.code}</Text>
                    <Text className="text-xs text-slate-900 dark:text-slate-100" style={TABULAR}>
                      {groupVN(c.total)} ₫
                    </Text>
                  </View>
                  <Text className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                    Lý do: {c.cancelReason ?? "không ghi"}
                    {c.cashierName ? ` · ${c.cashierName}` : ""}
                  </Text>
                </View>
              ))}
              {summary.cancelledCount > summary.cancelled.length ? (
                <Text className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Còn {groupVN(summary.cancelledCount - summary.cancelled.length)} hóa đơn hủy khác — xem ở danh sách
                  bên dưới.
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

function StatRow({ stat }: { stat: PosStat }) {
  return (
    <View className="flex-row items-start justify-between gap-3 py-1.5">
      <View className="min-w-0 flex-1">
        <Text className="text-xs text-slate-600 dark:text-slate-300">{stat.label}</Text>
        {stat.sub ? (
          <Text className="text-[11px] leading-4 text-slate-400 dark:text-slate-500" style={TABULAR}>
            {stat.sub}
          </Text>
        ) : null}
      </View>
      <Text
        className={`text-sm font-semibold ${
          stat.tone === "bad" ? "text-red-500 dark:text-red-400" : "text-slate-900 dark:text-slate-100"
        }`}
        style={TABULAR}
      >
        {stat.value}
      </Text>
    </View>
  );
}

function CancelledRow({ stat, open, onToggle }: { stat: PosStat | undefined; open: boolean; onToggle: () => void }) {
  if (!stat) return null;
  const has = stat.tone !== "muted";
  const body = (
    <View className="flex-row items-center justify-between gap-3 py-1.5">
      <Text className="text-xs text-slate-600 dark:text-slate-300">{stat.label}</Text>
      <View className="flex-row items-center gap-1">
        <Text
          className={`text-sm font-semibold ${
            has ? "text-slate-900 dark:text-slate-100" : "text-slate-400 dark:text-slate-500"
          }`}
          style={TABULAR}
        >
          {stat.value}
        </Text>
        {has ? <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color="#94a3b8" /> : null}
      </View>
    </View>
  );
  if (!has) return body;
  return (
    <Pressable
      onPress={onToggle}
      className="active:opacity-70"
      accessibilityRole="button"
      accessibilityLabel={`${stat.value} đã hủy hôm nay — ${open ? "ẩn" : "xem"} lý do`}
    >
      {body}
    </Pressable>
  );
}
