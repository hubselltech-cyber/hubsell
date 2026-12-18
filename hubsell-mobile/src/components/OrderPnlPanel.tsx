import React, { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError, isPlanLockedError } from "@/api/client";
import { fetchOrderPnl } from "@/api/finance";
import type { OrderPnlCostLine, OrderPnlDto, OrderPnlSection } from "@/types/api";
import { PlanLockedCard } from "@/components/PlanLockedCard";
import { SampleOrderBadge } from "@/components/SampleOrderBadge";
import { formatMoney, groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import {
  PNL_COLOR,
  RETURN_TYPE_LABEL,
  returnTypeLabel,
  formatPercent,
  payoutLabel,
  percentOfOrder,
  pnlCostExtras,
  pnlShares,
  pnlStatus,
  pnlVerdict,
  profitMoney,
  signedMoney,
  type PnlShareKey,
  type PnlStatusMeta,
  type PnlVerdict,
} from "@/lib/order-pnl";
import { TABULAR } from "@/theme/tokens";

/**
 * TAB "LÃI LỖ ĐƠN HÀNG" của hộp chi tiết đơn (10/12/2026, docs/MOBILE-LAI-LO-DON-HANG.md).
 *
 * Số do máy chủ dựng sẵn từ đúng công thức của Lãi/Lỗ thực hiện (GET /api/finance/realized-pnl/order/:id)
 * — ở đây chỉ vẽ. Đọc từ trên xuống như một phép tính:
 *
 *   Giá trị đơn hàng  →  các NHÓM khấu trừ (chạm để gấp / mở dòng con)  →  Tiền sàn trả về
 *                     →  Giá vốn (từng dòng hàng)                        →  Lợi nhuận
 *
 * Thẻ đầu tab trả lời luôn câu "đơn này lãi hay lỗ, bao nhiêu" + thanh tỉ trọng "tiền của đơn đi đâu".
 *
 * Chỉ được dựng khi người xem có quyền `finance.realized-pnl` (accessOf().orderPnl — OrderDetailTabs.tsx);
 * máy chủ vẫn chặn lần nữa. Tải KHI MỞ TAB, không tải trước: kho quét liên tục không tốn thêm lượt gọi.
 */

type Loaded =
  | { id: string; kind: "ok"; data: OrderPnlDto }
  | { id: string; kind: "locked"; message: string }
  | { id: string; kind: "error"; message: string };

const SECTION_ICON: Record<PnlShareKey, keyof typeof Ionicons.glyphMap> = {
  discount: "pricetag-outline",
  subsidy: "gift-outline",
  fee: "storefront-outline",
  shipping: "car-outline",
  tax: "document-text-outline",
  refund: "return-down-back-outline",
  other: "swap-vertical-outline",
  cost: "cube-outline",
  profit: "trending-up-outline",
};

/** Đơn nhiều dòng hàng hơn ngần này thì nhóm Giá vốn gấp sẵn — bảng không dài quá một màn. */
const COST_OPEN_MAX_LINES = 6;

export function OrderPnlPanel({
  orderId,
  onEnterCost,
}: {
  orderId: string;
  /** Mở màn Giá vốn. Chỉ truyền khi người xem có quyền nhập giá vốn — không truyền thì không có nút. */
  onEnterCost?: () => void;
}) {
  // Kết quả gắn theo id đơn — đổi đơn là kết quả cũ tự hết hiệu lực (cùng cách với OrderDetailSheet).
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchOrderPnl(orderId)
      .then((data) => {
        if (!cancelled) setLoaded({ id: orderId, kind: "ok", data });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof ApiError ? err.message : "Không tải được lãi lỗ của đơn, thử lại";
        setLoaded({ id: orderId, kind: isPlanLockedError(err) ? "locked" : "error", message });
      });
    return () => {
      cancelled = true;
    };
  }, [orderId, attempt]);

  const state = loaded && loaded.id === orderId ? loaded : null;
  const retry = () => {
    setLoaded(null);
    setAttempt((a) => a + 1);
  };

  if (!state) return <Skeleton />;
  if (state.kind === "locked") return <PlanLockedCard compact message={state.message} onRetry={retry} />;
  if (state.kind === "error") {
    return (
      <View className="items-center rounded-2xl bg-slate-50 px-4 py-6 dark:bg-slate-950">
        <Ionicons name="cloud-offline-outline" size={24} color="#94a3b8" />
        <Text className="mt-2 text-center text-[13px] text-slate-600 dark:text-slate-300">{state.message}</Text>
        <Pressable
          className="mt-3 rounded-full bg-slate-200 px-4 py-2 active:opacity-70 dark:bg-slate-800"
          onPress={() => {
            hapticTap();
            retry();
          }}
          accessibilityRole="button"
        >
          <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Thử lại</Text>
        </Pressable>
      </View>
    );
  }
  return <Statement key={state.data.orderId} dto={state.data} onEnterCost={onEnterCost} />;
}

// ============================================================
// Nội dung
// ============================================================

function Statement({ dto, onEnterCost }: { dto: OrderPnlDto; onEnterCost?: () => void }) {
  const status = pnlStatus(dto);
  const extras = pnlCostExtras(dto.cost);
  const costHasLines = dto.cost.lines.length > 0 && !dto.cancelled;
  // Nhóm nào người xem đã tự gấp / mở. Mặc định: mở hết, riêng Giá vốn gấp khi đơn quá nhiều dòng.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (key: string, byDefault = true) => toggled[key] ?? byDefault;
  const toggle = (key: string, byDefault = true) => {
    hapticSelect();
    setToggled((t) => ({ ...t, [key]: !(t[key] ?? byDefault) }));
  };
  const costOpenByDefault = dto.cost.lines.length <= COST_OPEN_MAX_LINES;

  return (
    <View>
      <Hero dto={dto} status={status} />

      {dto.cost.missing && !dto.cancelled ? (
        <View className="mt-2 flex-row items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 dark:bg-amber-500/10">
          <Ionicons name="alert-circle" size={16} color="#d97706" style={{ marginTop: 1 }} />
          <View className="min-w-0 flex-1">
            <Text className="text-xs leading-[17px] text-amber-800 dark:text-amber-200">
              Đơn có sản phẩm chưa nhập giá vốn — lợi nhuận đang tính với giá vốn 0 ₫ nên cao hơn thật.
            </Text>
            {onEnterCost ? (
              <Pressable
                className="mt-1 flex-row items-center gap-0.5 self-start active:opacity-60"
                hitSlop={8}
                onPress={() => {
                  hapticTap();
                  onEnterCost();
                }}
                accessibilityRole="button"
              >
                <Text className="text-xs font-bold text-amber-700 dark:text-amber-300">Nhập giá vốn</Text>
                <Ionicons name="chevron-forward" size={12} color="#d97706" />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <View className="mt-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950">
        <TotalRow label="Giá trị đơn hàng" value={formatMoney(dto.orderValue)} />

        {dto.sections.map((s) => (
          <GroupRow
            key={s.key}
            tint={PNL_COLOR[s.key]}
            icon={SECTION_ICON[s.key]}
            label={s.label}
            amount={s.total}
            orderValue={dto.orderValue}
            expandable={s.lines.length > 0 || !!s.note}
            open={isOpen(s.key)}
            onToggle={() => toggle(s.key)}
          >
            <SectionLines section={s} />
          </GroupRow>
        ))}

        <TotalRow
          label={payoutLabel(dto)}
          value={profitMoney(dto.payout)}
          divider
          sub={dto.orderValue > 0 && !dto.cancelled ? `${shareText(dto.payout, dto.orderValue)} giá trị đơn` : undefined}
        />

        <GroupRow
          tint={PNL_COLOR.cost}
          icon={SECTION_ICON.cost}
          label="Giá vốn hàng bán"
          amount={dto.cost.total}
          orderValue={dto.orderValue}
          expandable={costHasLines}
          open={isOpen("cost", costOpenByDefault)}
          onToggle={() => toggle("cost", costOpenByDefault)}
          collapsedHint={`${groupVN(dto.cost.lines.length)} dòng hàng`}
        >
          {dto.cost.lines.map((l, i) => (
            <CostLine key={`${l.sku}-${i}`} line={l} />
          ))}
          {extras.map((e) => (
            <LineRow key={e.label} label={e.label} amount={e.amount} />
          ))}
        </GroupRow>

        <ProfitRow dto={dto} />
      </View>

      {status.hint ? (
        <Text className="mt-2 px-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{status.hint}</Text>
      ) : null}
    </View>
  );
}

function shareText(amount: number, orderValue: number): string {
  const p = percentOfOrder(amount, orderValue);
  return p === null ? "" : formatPercent(p);
}

const VERDICT: Record<
  PnlVerdict,
  { card: string; number: string; chip: string; icon: keyof typeof Ionicons.glyphMap; iconColor: string; word: string }
> = {
  profit: {
    card: "border-emerald-200 bg-emerald-50 dark:border-emerald-500/25 dark:bg-emerald-500/10",
    number: "text-emerald-600 dark:text-emerald-400",
    chip: "bg-emerald-500",
    icon: "trending-up",
    iconColor: "#fff",
    word: "Lãi",
  },
  loss: {
    card: "border-rose-200 bg-rose-50 dark:border-rose-500/25 dark:bg-rose-500/10",
    number: "text-rose-600 dark:text-rose-400",
    chip: "bg-rose-500",
    icon: "trending-down",
    iconColor: "#fff",
    word: "Lỗ",
  },
  even: {
    card: "border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800",
    number: "text-slate-900 dark:text-slate-100",
    chip: "bg-slate-400 dark:bg-slate-600",
    icon: "remove",
    iconColor: "#fff",
    word: "Hòa vốn",
  },
};

const STATUS_PILL: Record<PnlStatusMeta["tone"], { box: string; text: string }> = {
  settled: { box: "bg-emerald-100 dark:bg-emerald-500/20", text: "text-emerald-700 dark:text-emerald-300" },
  estimated: { box: "bg-amber-100 dark:bg-amber-500/20", text: "text-amber-700 dark:text-amber-300" },
  neutral: { box: "bg-slate-200 dark:bg-slate-700", text: "text-slate-600 dark:text-slate-300" },
};

/** THẺ ĐẦU TAB: lãi hay lỗ, bao nhiêu, và tiền của đơn đi đâu. */
function Hero({ dto, status }: { dto: OrderPnlDto; status: PnlStatusMeta }) {
  const verdict = pnlVerdict(dto.profit);
  const look = VERDICT[verdict];
  const pill = STATUS_PILL[status.tone];
  const shares = pnlShares(dto);
  // Chú thích màu xếp theo CỘT ĐỀU (anh Trung 11/12: "xếp 2 hàng nhưng hãy để chúng thẳng hàng với nhau"):
  // ba cột, màn hẹp (thẻ dưới 300 px, ví dụ máy 320) thì hai cột để nhãn dài nhất không bị cắt.
  const [legendWidth, setLegendWidth] = useState(0);
  const legendColumns = legendWidth > 0 && legendWidth < 300 ? 2 : 3;
  const margin = percentOfOrder(Math.abs(dto.profit), dto.orderValue);
  const summary = dto.cancelled
    ? "Đơn hủy không tính doanh thu"
    : verdict === "even"
      ? "Hòa vốn"
      : margin === null
        ? look.word
        : `${look.word} ${formatPercent(margin)} giá trị đơn hàng`;

  // Nhãn hoàn / trả (có dấu hoàn một phần của Shopee). Nhãn dài hơn "Hoàn tiền 100%" thì xuống dòng thứ hai.
  const returnLabel =
    dto.returnType && !dto.cancelled ? returnTypeLabel(dto.returnType, dto.returnRefundAdjusted) : null;
  const returnLabelLong = returnLabel !== null && returnLabel.length > RETURN_TYPE_LABEL.REFUND_ONLY.length;
  return (
    <View className={`rounded-2xl border p-3.5 ${look.card}`}>
      <View className="flex-row items-center gap-2">
        <View className={`h-7 w-7 items-center justify-center rounded-full ${look.chip}`}>
          <Ionicons name={look.icon} size={15} color={look.iconColor} />
        </View>
        <Text className="min-w-0 flex-1 text-[13px] font-semibold text-slate-700 dark:text-slate-200" numberOfLines={1}>
          Lợi nhuận đơn hàng
        </Text>
        <View className="shrink-0 flex-row gap-1">
          {returnLabel && !returnLabelLong ? (
            <View className="rounded-full bg-rose-100 px-2 py-0.5 dark:bg-rose-500/20">
              <Text className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">{returnLabel}</Text>
            </View>
          ) : null}
          <View className={`rounded-full px-2 py-0.5 ${pill.box}`}>
            <Text className={`text-[11px] font-semibold ${pill.text}`}>{status.label}</Text>
          </View>
        </View>
      </View>
      {/* Dòng nhãn thứ hai (18/12/2026) để hàng trên không chật tới mức cắt chữ "Lợi nhuận đơn hàng" (đo 375):
          "Mẫu miễn phí" của TikTok và nhãn hoàn / trả DÀI "Trả hàng · hoàn 1 phần". Số bên dưới vẫn là số sàn trả. */}
      {dto.isSampleOrder || (returnLabel && returnLabelLong) ? (
        <View className="mt-2 flex-row flex-wrap gap-1">
          {dto.isSampleOrder ? <SampleOrderBadge /> : null}
          {returnLabel && returnLabelLong ? (
            <View className="rounded-full bg-rose-100 px-2 py-0.5 dark:bg-rose-500/20">
              <Text className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">{returnLabel}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <Text
        className={`mt-2 text-[30px] font-bold leading-9 ${look.number}`}
        style={TABULAR}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {profitMoney(dto.profit)}
      </Text>
      <Text className="mt-0.5 text-xs text-slate-600 dark:text-slate-300" style={TABULAR}>
        {summary}
      </Text>

      {shares.length > 0 ? (
        <>
          <View className="mt-3 h-2.5 flex-row overflow-hidden rounded-full" style={{ gap: 2 }}>
            {shares.map((s) => (
              <View
                key={s.key}
                style={{ flexGrow: s.amount, flexBasis: 0, minWidth: 4, backgroundColor: s.color, borderRadius: 2 }}
              />
            ))}
          </View>
          <View
            className="mt-2 flex-row flex-wrap"
            style={{ rowGap: 4 }}
            onLayout={(e) => setLegendWidth(e.nativeEvent.layout.width)}
          >
            {shares.map((s) => (
              <View
                key={s.key}
                className="flex-row items-center gap-1 pr-2"
                style={{ width: `${100 / legendColumns}%` }}
              >
                <View className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                <Text
                  className="shrink text-[11px] text-slate-600 dark:text-slate-300"
                  style={TABULAR}
                  numberOfLines={1}
                >
                  {s.label}{" "}
                  <Text className="font-semibold text-slate-900 dark:text-slate-100">
                    {s.percent === null ? formatMoney(s.amount) : formatPercent(s.percent)}
                  </Text>
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

/** Ô đuôi mỗi dòng của bảng: chỗ của mũi tên gấp / mở. Dòng nào cũng chừa để cột số thẳng hàng. */
function Tail({ children }: { children?: React.ReactNode }) {
  return <View className="w-4 items-end">{children}</View>;
}

/** Dòng MỐC của phép tính (Giá trị đơn hàng, Tiền sàn trả về). */
function TotalRow({
  label,
  value,
  sub,
  divider = false,
}: {
  label: string;
  value: string;
  sub?: string;
  divider?: boolean;
}) {
  return (
    <View
      className={`flex-row items-center gap-2 ${
        divider ? "mt-2 border-t border-slate-200 pt-2.5 dark:border-slate-800" : "pb-1"
      }`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{label}</Text>
        {sub ? (
          <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Text className="text-[15px] font-bold text-slate-900 dark:text-slate-100" style={TABULAR} numberOfLines={1}>
        {value}
      </Text>
      <Tail />
    </View>
  );
}

/** Một NHÓM LỚN: ô biểu tượng tô màu của nhóm, tên, phần trăm trên giá trị đơn, tổng; chạm để gấp / mở dòng con. */
function GroupRow({
  tint,
  icon,
  label,
  amount,
  orderValue,
  expandable,
  open,
  onToggle,
  collapsedHint,
  children,
}: {
  tint: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  amount: number;
  orderValue: number;
  expandable: boolean;
  open: boolean;
  onToggle: () => void;
  /** Chữ phụ khi nhóm đang gấp (vd "8 dòng hàng"). */
  collapsedHint?: string;
  children?: React.ReactNode;
}) {
  const pct = percentOfOrder(Math.abs(amount), orderValue);
  const subParts = [
    pct !== null && Math.round(amount) !== 0 ? `${formatPercent(pct)} giá trị đơn` : "",
    expandable && !open && collapsedHint ? collapsedHint : "",
  ].filter(Boolean);
  const head = (
    <>
      {/* Nền ô = màu nhóm pha 14 % — đủ nhạt ở cả nền sáng lẫn tối. */}
      <View className="h-8 w-8 items-center justify-center rounded-[10px]" style={{ backgroundColor: `${tint}24` }}>
        <Ionicons name={icon} size={16} color={tint} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-[13px] font-medium text-slate-800 dark:text-slate-100">{label}</Text>
        {subParts.length > 0 ? (
          <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
            {subParts.join(" · ")}
          </Text>
        ) : null}
      </View>
      <Amount value={amount} className="text-[14px] font-semibold" />
      <Tail>
        {expandable ? <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color="#94a3b8" /> : null}
      </Tail>
    </>
  );
  return (
    <View className="mt-1.5">
      {expandable ? (
        <Pressable
          className="min-h-[40px] flex-row items-center gap-2 active:opacity-60"
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${label}, ${signedMoney(amount)}`}
        >
          {head}
        </Pressable>
      ) : (
        <View className="min-h-[40px] flex-row items-center gap-2">{head}</View>
      )}
      {/* Dòng con treo trên một nét dọc thẳng tâm ô biểu tượng — nhìn ra ngay dòng nào thuộc nhóm nào. */}
      {expandable && open ? (
        <View className="ml-4 border-l border-slate-200 pb-1 pl-6 dark:border-slate-800">{children}</View>
      ) : null}
    </View>
  );
}

function SectionLines({ section }: { section: OrderPnlSection }) {
  return (
    <>
      {section.lines.map((l) => (
        <LineRow key={l.label} label={l.label} amount={l.amount} />
      ))}
      {section.note ? (
        <Text className="py-0.5 pr-6 text-[11px] leading-4 text-slate-400 dark:text-slate-500">{section.note}</Text>
      ) : null}
    </>
  );
}

/** Dòng con của một nhóm. */
function LineRow({ label, amount }: { label: string; amount: number }) {
  return (
    <View className="flex-row items-start gap-2 py-[3px]">
      <Text className="min-w-0 flex-1 text-xs text-slate-500 dark:text-slate-400">{label}</Text>
      <Amount value={amount} className="text-xs font-medium" muted />
      <Tail />
    </View>
  );
}

/** Một dòng hàng trong nhóm Giá vốn: tên, phân loại, số lượng × giá vốn. */
function CostLine({ line }: { line: OrderPnlCostLine }) {
  const detail = [
    line.variation,
    line.missing ? `SL ${groupVN(line.quantity)}` : `${groupVN(line.quantity)} × ${formatMoney(line.unitCost)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className="flex-row items-start gap-2 py-[3px]">
      <View className="min-w-0 flex-1">
        <Text className="text-xs text-slate-600 dark:text-slate-300" numberOfLines={1}>
          {line.name}
        </Text>
        <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      {line.missing ? (
        <Text className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Chưa có giá vốn</Text>
      ) : (
        <Amount value={line.amount} className="text-xs font-medium" muted />
      )}
      <Tail />
    </View>
  );
}

/** Số có dấu: khoản trừ chữ thường, khoản CỘNG (sàn trợ giá, thu hồi vốn) xanh. */
function Amount({ value, className, muted = false }: { value: number; className: string; muted?: boolean }) {
  const tone =
    Math.round(value) > 0
      ? "text-emerald-600 dark:text-emerald-400"
      : muted
        ? "text-slate-600 dark:text-slate-300"
        : "text-slate-900 dark:text-slate-100";
  return (
    <Text className={`${className} ${tone}`} style={TABULAR} numberOfLines={1}>
      {signedMoney(value)}
    </Text>
  );
}

/** Dòng CHỐT của bảng. */
function ProfitRow({ dto }: { dto: OrderPnlDto }) {
  const look = VERDICT[pnlVerdict(dto.profit)];
  return (
    <View className="mt-2 flex-row items-center gap-2 border-t border-slate-300 pt-2.5 dark:border-slate-700">
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-bold text-slate-900 dark:text-slate-100">Lợi nhuận</Text>
        <Text className="text-[11px] text-slate-400 dark:text-slate-500">
          {dto.channelName === "OFFLINE" ? "Doanh thu − giá vốn" : "Tiền sàn trả về − giá vốn"}
        </Text>
      </View>
      <Text className={`text-lg font-bold ${look.number}`} style={TABULAR} numberOfLines={1}>
        {profitMoney(dto.profit)}
      </Text>
      <Tail />
    </View>
  );
}

/** Khung chờ cùng dáng với nội dung thật — hộp không giật khi số về. */
function Skeleton() {
  const bar = "rounded-md bg-slate-200 dark:bg-slate-800";
  return (
    <View accessibilityLabel="Đang tính lãi lỗ của đơn">
      <View className="rounded-2xl border border-slate-200 bg-slate-100 p-3.5 dark:border-slate-800 dark:bg-slate-800/60">
        <View className={`h-4 w-32 ${bar}`} />
        <View className={`mt-3 h-8 w-40 ${bar}`} />
        <View className={`mt-3 h-2.5 w-full rounded-full ${bar}`} />
      </View>
      <View className="mt-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950">
        {[0, 1, 2, 3].map((i) => (
          <View key={i} className="flex-row items-center gap-2 py-2">
            <View className={`h-8 w-8 rounded-[10px] ${bar}`} />
            <View className={`h-3.5 flex-1 ${bar}`} />
            <View className={`h-3.5 w-16 ${bar}`} />
          </View>
        ))}
      </View>
    </View>
  );
}
