import React from "react";
import { Text, View } from "react-native";
import { Badge } from "@/components/Badge";
import { Card } from "@/components/Card";
import { groupVN } from "@/lib/format";
import { dayOf, saleBadges, saleCustomerLabel, timeOfDay } from "@/lib/pos-sales";
import { TABULAR } from "@/theme/tokens";
import type { PosSaleHeader } from "@/types/pos";

const BADGE_LOOK = {
  bad: { bg: "bg-red-50 dark:bg-red-500/15", text: "text-red-600 dark:text-red-300" },
  warn: { bg: "bg-amber-50 dark:bg-amber-500/15", text: "text-amber-700 dark:text-amber-300" },
} as const;

/** Nhãn tình trạng của một hóa đơn quầy — dùng chung cho dòng danh sách và hộp chi tiết. */
export function PosSaleBadges({ sale }: { sale: Pick<PosSaleHeader, "cancelledAt" | "returnedQuantity" | "totalQuantity"> }) {
  const badges = saleBadges(sale);
  if (badges.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-1">
      {badges.map((b) => (
        <Badge key={b.key} label={b.label} bg={BADGE_LOOK[b.tone].bg} text={BADGE_LOOK[b.tone].text} />
      ))}
    </View>
  );
}

/**
 * MỘT HÓA ĐƠN trong danh sách của Kho › Bán tại quầy (lát A, 03/12/2026). Mã hóa đơn luôn hiện ĐỦ (là thứ khách
 * đọc qua điện thoại để tra lại); tổng tiền co chữ khi chật. Bấm thẻ mở hộp chi tiết.
 */
export function PosSaleRow({
  sale,
  showDay,
  showCashier,
  onPress,
}: {
  sale: PosSaleHeader;
  /** Danh sách "Tất cả" / đang tìm mã: hóa đơn thuộc nhiều ngày nên hiện thêm ngày. */
  showDay: boolean;
  /** Người xem thấy cả quầy thì hiện tên người bán của từng hóa đơn. */
  showCashier: boolean;
  onPress: () => void;
}) {
  const cancelled = sale.cancelledAt !== null;
  const meta = [
    showDay ? `${dayOf(sale.createdAt)} ${timeOfDay(sale.createdAt)}` : timeOfDay(sale.createdAt),
    `${groupVN(sale.totalQuantity)} món`,
    showCashier && sale.cashierName ? sale.cashierName : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Card className="mb-2 px-3 py-2.5" onPress={onPress}>
      <View className="flex-row items-baseline justify-between gap-3">
        <Text
          className={`text-[13px] font-bold ${
            cancelled ? "text-slate-400 line-through dark:text-slate-500" : "text-slate-900 dark:text-slate-100"
          }`}
        >
          {sale.code}
        </Text>
        <Text
          className={`min-w-0 flex-1 text-right text-sm font-bold ${
            cancelled ? "text-slate-400 dark:text-slate-500" : "text-slate-900 dark:text-slate-100"
          }`}
          style={TABULAR}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {groupVN(sale.total)} ₫
        </Text>
      </View>
      <Text className="mt-0.5 text-xs text-slate-600 dark:text-slate-300" numberOfLines={1}>
        {saleCustomerLabel(sale)}
      </Text>
      <View className="mt-1 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <Text className="min-w-0 shrink text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR} numberOfLines={1}>
          {meta}
        </Text>
        <View className="flex-row flex-wrap items-center gap-1">
          {!cancelled && sale.debtAmount > 0 ? (
            <Badge
              label={`Ghi nợ ${groupVN(sale.debtAmount)}`}
              bg="bg-red-50 dark:bg-red-500/15"
              text="text-red-600 dark:text-red-300"
            />
          ) : null}
          <PosSaleBadges sale={sale} />
        </View>
      </View>
    </Card>
  );
}
