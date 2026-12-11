import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import * as Haptics from "expo-haptics";
import { adjustStock, adjustStockBulk } from "@/api/inventory";
import { checkGiftCost, fetchProductGroup, saveProductGroup } from "@/api/products";
import { ApiError } from "@/api/client";
import type { ProductDto, ProductGroupDto, StockLocationDto } from "@/types/api";
import { formatMoney, groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { CHANNEL_LABEL } from "@/lib/labels";
import {
  EMPTY_QUICK_FILL,
  QUICK_FIELD_LABEL,
  applyQuickFill,
  buildPricePayload,
  cleanQuickInput,
  costChangesByPrice,
  emptyQuickDraft,
  fillFields,
  moneyAfter,
  moneyChange,
  moneyNotes,
  ownCostConflicts,
  pendingSummary,
  quickChanges,
  savedSummary,
  stockQty,
  variantsById,
  withQuickValue,
  type MoneyField,
  type OwnCostConflict,
  type QuickDraft,
  type QuickField,
  type QuickFill,
} from "@/lib/product-quick-edit";
import type { StockReasonCode } from "@/lib/stock-reason";
import {
  linkState,
  estimateLabelWidth,
  overExport,
  selectChipWidth,
  selectGridColumns,
  stockAfter,
  stockShown,
  type StockDirection,
  type StockGroup,
} from "@/lib/stock-view";
import { tierLayout } from "@/lib/variant-tiers";
import { ActionButton } from "@/components/ActionButton";
import { useChoice } from "@/components/ChoiceOverlay";
import { PickChip } from "@/components/FilterChips";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { TABULAR } from "@/theme/tokens";
import { StockAdjustOptions } from "./StockAdjustOptions";
import {
  SelectMark,
  SelectViewToggle,
  StockFillBar,
  StockSelectChip,
  StockSelectGrid,
  StockSelectRow,
  type SelectCell,
  type SelectNoteTone,
} from "./StockSelectMode";
import type { SelectView } from "./useSelectView";
import { StockSingleMoney, StockSingleQty } from "./StockSingleEditor";
import { StockMoneyRow, StockQtyRow } from "./StockVariantRow";

/** Hộp đóng lại với kết quả gì — màn Tồn kho dựa vào đây để báo, đọc lại số và mở màn Sửa sản phẩm. */
export interface StockSheetResult {
  /** Câu báo ngắn hiện sau khi đóng hộp; vắng = đóng không lưu gì. */
  summary?: string;
  /** Lượt mở hộp này đã ghi tồn lên máy chủ (kể cả khi phần giá sau đó hỏng) → danh sách phải đọc lại "Có thể bán". */
  stockSaved: boolean;
  /** Lượt này đã lưu giá bán → thẻ ngoài danh sách phải đọc lại giá. */
  priceSaved?: boolean;
  /** Khách bấm bút chì: mở màn Sửa sản phẩm của SKU này. */
  editProductId?: string;
}

type DetailState =
  | { status: "off" }
  | { status: "loading" }
  | { status: "ready"; data: ProductGroupDto }
  | { status: "error"; message: string };

/** Bề ngang ô giá ở cỡ chữ chuẩn — nhân theo cỡ chữ máy (app trần 1,2×). */
const MONEY_INPUT_WIDTH = 112;

// ============================================================
// HỘP MẪU của Kho › Tồn kho — trượt từ dưới lên, sửa SỐ của một mẫu hàng: tồn (nhập thêm / xuất bớt), giá bán,
// giá vốn. Thiết kế: docs/MOBILE-KHO-SUA-HANG-LOAT-KHAO-SAT.md mục 8 (11/12/2026).
//   · Mở ra vẫn là "Tồn kho · Nhập thêm", gõ số vào từng dòng như trước — đường nhanh nhất cho việc hằng ngày.
//   · Thanh Tồn kho · Giá bán · Giá vốn đổi TRƯỜNG đang sửa; mỗi dòng một ô số của trường đó, dưới ô là "cũ → mới".
//   · "Chọn nhiều" / "Điền cả nhóm": chấm các phân loại rồi gõ MỘT lần ở thanh điền chung. Điền xong chưa lưu gì —
//     hộp quay về danh sách để soát.
//   · MỘT nút Lưu cho mọi thay đổi: tồn đi trước (/adjust, từ 2 mã là /adjust-bulk — một giao dịch, lập Phiếu kho),
//     giá đi sau (PUT /api/products/:id/group). Tồn hỏng thì dừng, chưa ghi gì; tồn xong mà giá hỏng thì báo rõ
//     "tồn đã lưu, giá chưa lưu" và giữ số giá đang gõ.
// Tồn LUÔN là cộng / trừ theo số lượng (không gõ đè — chốt 04/10: đơn vẫn về trong lúc đang sửa).
// Quyền: nhân viên chỉ có quyền Đơn hàng thấy đúng hộp nhập / xuất như trước; tab Giá bán + bút chì cần lá
// "warehouse.products"; tab Giá vốn cần thêm quyền tài chính (máy chủ quyết lần cuối qua `costPriceHidden`).
// ============================================================
export function StockSheet({
  group,
  locations,
  locationId,
  onLocationChange,
  canEdit,
  canCost,
  selectView,
  onSelectViewChange,
  onStockSaved,
  onClose,
}: {
  group: StockGroup;
  locations: StockLocationDto[];
  /** Vị trí GIỮ lựa chọn lần trước (màn Tồn kho giữ hộ) — nhập cả lô vào cùng một kệ không phải chọn lại. */
  locationId: string;
  onLocationChange: (id: string) => void;
  canEdit: boolean;
  canCost: boolean;
  /** Kiểu xem của chế độ Chọn nhiều (danh sách / lưới) — màn Tồn kho giữ và nhớ theo máy. */
  selectView: SelectView;
  onSelectViewChange: (view: SelectView) => void;
  /** Tồn vừa ghi xong: id SKU → tồn mới máy chủ trả. Gọi ngay cả khi phần giá còn phải lưu tiếp. */
  onStockSaved: (stocks: Map<string, number>) => void;
  onClose: (result: StockSheetResult) => void;
}) {
  const insets = useSafeAreaInsets();
  const { fontScale, width: windowWidth } = useWindowDimensions();
  const choice = useChoice();

  const rows = group.rows;
  const rowIds = useMemo(() => rows.map((p) => p.id), [rows]);
  const single = rows.length === 1 && group.totalRows === 1 ? rows[0] : null;
  const anchorId = rows[0].id;

  // ----- Giá đang có của mẫu (chỉ tải khi người này sửa được giá) -----
  const [detail, setDetail] = useState<DetailState>(canEdit ? { status: "loading" } : { status: "off" });
  const [detailTry, setDetailTry] = useState(0);
  useEffect(() => {
    if (!canEdit) return;
    let alive = true;
    fetchProductGroup(anchorId)
      .then((data) => alive && setDetail({ status: "ready", data }))
      .catch((err) =>
        alive &&
        setDetail({ status: "error", message: err instanceof ApiError ? err.message : "Chưa đọc được giá, kiểm tra mạng" })
      );
    return () => {
      alive = false;
    };
  }, [canEdit, anchorId, detailTry]);
  const retryDetail = () => {
    setDetail({ status: "loading" });
    setDetailTry((n) => n + 1);
  };
  const data = detail.status === "ready" ? detail.data : null;
  const byId = useMemo(() => variantsById(data), [data]);

  const fields = useMemo<QuickField[]>(() => {
    if (!canEdit) return ["stock"];
    return canCost && !data?.costPriceHidden ? ["stock", "price", "cost"] : ["stock", "price"];
  }, [canEdit, canCost, data]);

  // ----- Bản nháp + trường đang sửa -----
  const [fieldPick, setField] = useState<QuickField>("stock");
  const field = fields.includes(fieldPick) ? fieldPick : "stock";
  const [direction, setDirection] = useState<StockDirection>("IMPORT");
  const [draft, setDraft] = useState<QuickDraft>(emptyQuickDraft);
  const [reasonCode, setReasonCode] = useState<StockReasonCode | "">("");
  const [note, setNote] = useState("");
  /** Mẫu nhiều tầng: đang chia mục theo tầng nào (-1 = mặc định tầng cuối). */
  const [axis, setAxis] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stockSaved = useRef(false);

  const location = locations.find((l) => l.id === locationId);
  // Vị trí "không bán" (kệ lỗi, chờ kiểm) KHÔNG đổi tồn bán — trước 26/10 app báo "10 → 15" rồi lưu xong vẫn 10.
  const nonSellable = location ? !location.sellable : false;

  const changes = useMemo(() => quickChanges(draft, rowIds, byId), [draft, rowIds, byId]);
  const moneyCount = changes.priceIds.length + changes.costIds.length;
  const anyOver = rows.some((p) => overExport(p, stockQty(draft, p.id), direction, nonSellable));

  const onStock = useCallback((id: string, text: string) => {
    setDraft((d) => withQuickValue(d, "stock", id, text));
    setError("");
  }, []);
  const onPrice = useCallback((id: string, text: string) => {
    setDraft((d) => withQuickValue(d, "price", id, text));
    setError("");
  }, []);
  const onCost = useCallback((id: string, text: string) => {
    setDraft((d) => withQuickValue(d, "cost", id, text));
    setError("");
  }, []);
  const onStep = useCallback((id: string, delta: number) => {
    hapticSelect();
    setDraft((d) => {
      const n = Math.max(0, stockQty(d, id) + delta);
      return withQuickValue(d, "stock", id, n === 0 ? "" : String(n));
    });
    setError("");
  }, []);

  // ----- Chế độ Chọn nhiều -----
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [fill, setFill] = useState<QuickFill>(EMPTY_QUICK_FILL);
  const [fillError, setFillError] = useState("");
  /** Trường điền chung được: tồn luôn có; giá chỉ khi đã đọc xong giá đang có (không thì không biết "cũ → mới"). */
  const fillable = useMemo(() => fields.filter((f) => f === "stock" || byId !== null), [fields, byId]);

  const startSelect = (ids: string[]) => {
    hapticTap();
    Keyboard.dismiss();
    setSelected(new Set(ids));
    setFill(EMPTY_QUICK_FILL);
    setFillError("");
    setSelecting(true);
  };
  const stopSelect = () => {
    Keyboard.dismiss();
    setSelecting(false);
    setSelected(new Set());
    setFill(EMPTY_QUICK_FILL);
    setFillError("");
  };
  const toggle = useCallback((id: string) => {
    hapticSelect();
    setFillError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  /** Chạm tên nhóm / "Chọn tất cả": đã chọn đủ thì bỏ cả nhóm, chưa đủ thì chọn cho đủ. */
  const toggleMany = (ids: string[]) => {
    hapticSelect();
    setFillError("");
    setSelected((prev) => {
      const next = new Set(prev);
      const all = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };
  const applyFill = () => {
    const usable: QuickFill = {
      stock: fill.stock,
      price: fillable.includes("price") ? fill.price : "",
      cost: fillable.includes("cost") ? fill.cost : "",
    };
    const filled = fillFields(usable);
    if (filled.length === 0) {
      setFillError(fillable.length > 1 ? "Gõ số vào ít nhất một ô" : "Gõ số lượng cần điền");
      return;
    }
    setDraft((d) => applyQuickFill(d, [...selected], usable));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    // Về danh sách ở đúng trường vừa điền để soát "cũ → mới" từng dòng.
    setField(filled[0]);
    setError("");
    stopSelect();
  };

  // ----- Lưu -----
  /** Mã đang là quà tặng mà nhập giá vốn cao: hỏi lại, luôn cho lưu. Phép kiểm lỗi / mạng chậm thì cho lưu luôn. */
  const confirmGiftCost = async (ids: string[], cost: number): Promise<boolean> => {
    if (!(cost > 0)) return true;
    let check: { giftOrders: number; exceedOrders: number };
    try {
      check = await checkGiftCost(ids, cost);
    } catch {
      return true;
    }
    if (check.exceedOrders <= 0) return true;
    const pick = await choice.ask({
      title: "Mã này đang là quà tặng",
      message: `Giá vốn ${formatMoney(cost)} cao hơn doanh thu của ${groupVN(check.exceedOrders)}/${groupVN(check.giftOrders)} đơn có quà này trong 60 ngày qua. Nhập sai sẽ làm lãi/lỗ và hòa vốn quảng cáo của các đơn mới bị lệch. Giá này đúng không?`,
      options: [
        { key: "save", label: "Vẫn lưu", tone: "primary" },
        { key: "back", label: "Sửa lại" },
      ],
    });
    return pick === "save";
  };

  /** Ghi phần tồn; trả tồn mới từng mã + câu báo. Ném lỗi của máy chủ ra ngoài. */
  const saveStock = async (): Promise<{ stocks: Map<string, number>; summary: string }> => {
    const changed = rows.filter((p) => stockQty(draft, p.id) > 0);
    const verb = direction === "IMPORT" ? "nhập" : "xuất";
    const common = {
      type: direction,
      reason: note.trim() || undefined,
      reasonCode: reasonCode || undefined,
      locationId: location ? location.id : undefined,
    };
    const stocks = new Map<string, number>();
    if (changed.length === 1) {
      const p = changed[0];
      const qty = stockQty(draft, p.id);
      const res = await adjustStock({ ...common, productId: p.id, quantity: qty });
      stocks.set(p.id, res.product.quantityInStock);
      // Số "còn" theo đúng cách shop đang xem: hàng trong kho đổi đúng bằng phần sổ tồn bán vừa đổi.
      const left = stockShown(p) + (res.product.quantityInStock - p.quantityInStock);
      return { stocks, summary: `Đã ${verb} ${groupVN(qty)} · ${p.skuCode} còn ${groupVN(left)}` };
    }
    const res = await adjustStockBulk({
      ...common,
      items: changed.map((p) => ({ productId: p.id, quantity: stockQty(draft, p.id) })),
    });
    for (const p of res.products) stocks.set(p.productId, p.quantityInStock);
    const sign = direction === "IMPORT" ? "+" : "−";
    return { stocks, summary: `Đã ${verb} ${res.count} phân loại · ${sign}${groupVN(res.totalQuantity)} · phiếu ${res.voucher.code}` };
  };

  const save = async () => {
    if (busy || changes.total === 0) return;
    if (anyOver) {
      setField("stock");
      setError("Có phân loại xuất quá số đang có");
      return;
    }
    setBusy(true);
    setError("");
    const payload = data ? buildPricePayload(data, draft, rowIds) : null;
    // Hai câu hỏi về giá vốn đi TRƯỚC mọi lượt ghi: khách bấm "Sửa lại" thì chưa có gì bị lưu.
    let ownCost: "follow" | "keep" = "keep";
    if (data && payload) {
      for (const [cost, ids] of costChangesByPrice(payload)) {
        if (!(await confirmGiftCost(ids, cost))) {
          setBusy(false);
          return;
        }
      }
      const conflicts = ownCostConflicts(data, payload);
      if (conflicts.length > 0) {
        const pick = await choice.ask({
          title: `${conflicts.length} SKU sàn đang đặt giá vốn riêng`,
          message:
            "Các SKU sàn này đã nối với sản phẩm bạn vừa đổi giá vốn, nhưng gian hàng đang tính theo giá vốn riêng, khác giá ở Tổng kho. Áp thay đổi thì từ nay gian hàng tính theo giá vốn ở Tổng kho. Đơn cũ đã có giá vốn giữ nguyên.",
          body: <OwnCostList rows={conflicts} />,
          // Chữ hai nút do anh Trung đặt 27/11 (web own-cost-choice.tsx) — đừng đổi.
          options: [
            { key: "keep", label: "Không thay đổi giá vốn của gian hàng" },
            { key: "follow", label: "Áp thay đổi giá vốn lên gian hàng", tone: "primary" },
          ],
        });
        if (pick === null) {
          setBusy(false);
          return;
        }
        ownCost = pick;
      }
    }

    let stockSummary = "";
    if (changes.stockIds.length > 0) {
      try {
        const done = await saveStock();
        stockSummary = done.summary;
        stockSaved.current = true;
        onStockSaved(done.stocks);
        // Số lượng đã ghi phải rời bản nháp ngay — lỡ phần giá hỏng, bấm Lưu lại không được cộng / trừ lần hai.
        setDraft((d) => ({ ...d, stock: {} }));
      } catch (err) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        setError(err instanceof ApiError ? err.message : "Có lỗi xảy ra, thử lại");
        setBusy(false);
        return;
      }
    }
    if (payload) {
      try {
        await saveProductGroup(anchorId, { ...payload, ownCost });
      } catch (err) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        const why = err instanceof ApiError ? err.message : "kiểm tra mạng rồi bấm Lưu lại";
        setError(stockSummary ? `Tồn kho đã lưu. Giá chưa lưu: ${why}` : `Chưa lưu được giá: ${why}`);
        setBusy(false);
        return;
      }
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onClose({
      stockSaved: stockSaved.current,
      priceSaved: Boolean(payload) && changes.priceIds.length > 0,
      summary: savedSummary({
        stockSummary,
        priceCount: changes.priceIds.length,
        costCount: changes.costIds.length,
        single: single !== null,
      }),
    });
  };

  // ----- Đóng hộp: Back / chạm nền / nút X / bút chì -----
  const requestClose = async (editProductId?: string) => {
    if (busy) return;
    if (choice.asking) {
      choice.dismiss();
      return;
    }
    if (selecting && !editProductId) {
      stopSelect();
      return;
    }
    if (changes.total > 0) {
      const pick = await choice.ask({
        title: "Bỏ các thay đổi chưa lưu?",
        message: pendingSummary(changes, direction),
        options: [
          { key: "stay", label: "Sửa tiếp", tone: "primary" },
          { key: "drop", label: "Bỏ thay đổi", tone: "danger" },
        ],
      });
      if (pick !== "drop") return;
    }
    onClose({ stockSaved: stockSaved.current, editProductId });
  };

  // ----- Chia mục theo tầng phân loại (mẫu nhiều dòng, 2–3 tầng) -----
  const layout = useMemo(() => (single ? null : tierLayout(rows, (p) => p.variantName)), [single, rows]);
  const axisIdx = layout ? (axis >= 0 && axis < layout.tierCount ? axis : layout.tierCount - 1) : -1;
  const sections = useMemo(() => (layout ? layout.sections(axisIdx) : []), [layout, axisIdx]);
  const labelOf = (p: ProductDto) => (layout ? layout.restLabel(p, axisIdx) || p.skuCode : p.variantName || p.skuCode);
  const axisChips = layout ? (
    <View className="mb-1 flex-row flex-wrap items-center gap-1.5">
      <Text className="mr-1 text-[11px] text-slate-500 dark:text-slate-400">Xếp theo</Text>
      {layout.axes.map((a) => (
        <PickChip
          key={a.index}
          label={a.label}
          count={a.count}
          active={a.index === axisIdx}
          onPress={() => {
            hapticSelect();
            setAxis(a.index);
          }}
        />
      ))}
    </View>
  ) : null;

  // ----- Một dòng ở danh sách thường -----
  const moneyWidth = Math.round(MONEY_INPUT_WIDTH * Math.min(fontScale, 1.2));
  const moneyProps = (id: string, f: MoneyField) => {
    const v = byId?.get(id);
    if (!v) return { current: null, value: "", next: null };
    return {
      current: f === "price" ? v.sellingPrice : (v.costPrice ?? 0),
      value: draft[f][id] ?? "",
      next: moneyChange(draft, f, v),
      ...moneyNotes(draft, f, v),
    };
  };
  const variantRow = (p: ProductDto, first: boolean) =>
    field === "stock" ? (
      <StockQtyRow
        key={p.id}
        p={p}
        label={labelOf(p)}
        first={first}
        direction={direction}
        nonSellable={nonSellable}
        value={draft.stock[p.id] ?? ""}
        onChange={onStock}
        onStep={onStep}
      />
    ) : (
      <StockMoneyRow
        key={p.id}
        id={p.id}
        label={labelOf(p)}
        skuCode={p.skuCode}
        first={first}
        field={field}
        inputWidth={moneyWidth}
        onChange={field === "price" ? onPrice : onCost}
        {...moneyProps(p.id, field)}
      />
    );

  // ----- Chọn nhiều, kiểu DANH SÁCH: mỗi dòng đủ số đang có của cả ba trường -----
  const selectCells = useMemo(() => {
    const out = new Map<string, SelectCell[]>();
    for (const p of rows) {
      const qty = stockQty(draft, p.id);
      const cells: SelectCell[] = [
        {
          label: "Tồn",
          text: groupVN(stockShown(p)),
          delta: qty > 0 ? `${direction === "IMPORT" ? "+" : "−"}${groupVN(qty)}` : undefined,
          changed: qty > 0,
        },
      ];
      const v = byId?.get(p.id);
      for (const f of fields) {
        if (f === "stock") continue;
        const after = v ? moneyAfter(draft, f, v) : null;
        cells.push({
          label: f === "price" ? "Bán" : "Vốn",
          text: after === null ? "…" : f === "cost" && !(after > 0) ? "—" : groupVN(after),
          changed: v ? moneyChange(draft, f, v) !== null : false,
        });
      }
      out.set(p.id, cells);
    }
    return out;
  }, [rows, draft, byId, fields, direction]);
  const selectRow = (p: ProductDto, first: boolean) => (
    <StockSelectRow
      key={p.id}
      id={p.id}
      label={labelOf(p)}
      first={first}
      selected={selected.has(p.id)}
      cells={selectCells.get(p.id) ?? []}
      onToggle={toggle}
    />
  );

  // ----- Chọn nhiều, kiểu LƯỚI: nhãn + MỘT dòng số của tab đang mở (số đã điền, chưa lưu thì tô xanh) -----
  const selectNotes = useMemo(() => {
    const out = new Map<string, { text: string; tone: SelectNoteTone }>();
    for (const p of rows) {
      if (field === "stock") {
        const qty = stockQty(draft, p.id);
        const has = stockShown(p);
        out.set(p.id, {
          text: `Tồn ${groupVN(has)}${qty > 0 ? ` ${direction === "IMPORT" ? "+" : "−"}${groupVN(qty)}` : ""}`,
          tone: qty > 0 ? "changed" : has <= 0 ? "bad" : "muted",
        });
        continue;
      }
      const v = byId?.get(p.id);
      const after = v ? moneyAfter(draft, field, v) : null;
      const amount = after === null ? "…" : field === "cost" && !(after > 0) ? "—" : groupVN(after);
      out.set(p.id, {
        text: `${field === "price" ? "Bán" : "Vốn"} ${amount}`,
        tone: v && moneyChange(draft, field, v) !== null ? "changed" : "muted",
      });
    }
    return out;
  }, [rows, draft, byId, field, direction]);
  // Một số cột chung cho cả hộp — các mục thẳng cột với nhau.
  const asGrid = selectView === "grid";
  const gridWidth = windowWidth - 32; // hộp có lề ngang px-4
  const chipWidth =
    selecting && asGrid
      ? selectChipWidth(
          gridWidth,
          selectGridColumns(
            Math.max(...rows.map((p) => estimateLabelWidth(labelOf(p)))),
            Math.max(...rows.map((p) => selectNotes.get(p.id)?.text.length ?? 0)),
            gridWidth,
            fontScale
          )
        )
      : 0;
  const selectChip = (p: ProductDto) => {
    const note = selectNotes.get(p.id);
    return (
      <StockSelectChip
        key={p.id}
        id={p.id}
        label={labelOf(p)}
        note={note?.text ?? ""}
        tone={note?.tone ?? "muted"}
        selected={selected.has(p.id)}
        width={chipWidth}
        onToggle={toggle}
      />
    );
  };

  const totalStock = rows.reduce((a, p) => a + stockShown(p), 0);
  const unsynced = rows.filter((p) => linkState(p) !== "on");
  const adding = direction === "IMPORT";
  const stockOnly = changes.stockIds.length > 0 && moneyCount === 0;
  const firstChanged = stockOnly ? rows.find((p) => p.id === changes.stockIds[0]) : undefined;

  const saveLabel =
    changes.total === 0
      ? field === "stock"
        ? adding
          ? "Nhập kho"
          : "Xuất kho"
        : "Lưu"
      : !stockOnly
        ? `Lưu ${changes.total} thay đổi`
        : changes.stockIds.length === 1 && firstChanged
          ? nonSellable
            ? `${adding ? "Nhập" : "Xuất"} ${groupVN(changes.stockQty)} kho chờ kiểm — tồn bán giữ ${groupVN(firstChanged.quantityInStock)}`
            : `${adding ? "Nhập" : "Xuất"} ${groupVN(changes.stockQty)} — tồn còn ${groupVN(Math.max(stockAfter(firstChanged, changes.stockQty, direction, nonSellable), 0))}`
          : `${adding ? "Nhập" : "Xuất"} ${changes.stockIds.length} phân loại · ${adding ? "+" : "−"}${groupVN(changes.stockQty)}`;
  // Nút mang dáng "nhập / xuất" khi lượt lưu chỉ có tồn (như trước 11/12); có đổi giá thì là nút Lưu chung.
  const stockLook = changes.total === 0 ? field === "stock" : stockOnly;

  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={() => void requestClose()}
    >
      <KeyboardAvoidingView className="flex-1 justify-end bg-black/40" behavior="padding">
        <Pressable className="flex-1" onPress={() => void requestClose()} accessibilityLabel="Đóng" />
        {/* Co giãn: hộp cao tối đa 92% phần màn còn lại (đã trừ bàn phím), phần thân cuộn bên trong, chân hộp
            GHIM — màn 320×640 mở bàn phím vẫn thấy nút mà không phải cuộn. */}
        <View
          className="rounded-t-3xl bg-white px-4 pt-3 dark:bg-slate-900"
          // Đáy chừa thêm phần nút điều hướng / vạch vuốt của máy — không thì nút lưu bị che.
          style={{ maxHeight: "92%", paddingBottom: 20 + insets.bottom }}
        >
          <View className="mb-2 items-center">
            <View className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
          </View>

          {selecting ? (
            <View className="mb-2 flex-row items-center gap-2">
              <Text className="min-w-0 flex-1 text-[15px] font-bold text-slate-900 dark:text-slate-100" style={TABULAR} numberOfLines={1}>
                {selected.size > 0 ? `Đã chọn ${selected.size}/${rows.length}` : "Chọn phân loại"}
              </Text>
              <PickChip
                label={selected.size === rows.length ? "Bỏ chọn hết" : "Chọn tất cả"}
                active={false}
                onPress={() => toggleMany(rowIds)}
              />
              <PickChip label="Hủy" active={false} onPress={stopSelect} />
            </View>
          ) : null}

          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {selecting ? (
              <>
                <View className="flex-row items-start gap-2">
                  <View className="min-w-0 flex-1">{axisChips}</View>
                  <SelectViewToggle value={selectView} onChange={onSelectViewChange} />
                </View>
                {layout
                  ? sections.map((sec) => {
                      const ids = sec.rows.map((p) => p.id);
                      const picked = ids.filter((id) => selected.has(id)).length;
                      return (
                        <View key={sec.key} className="mt-2">
                          <Pressable
                            className="flex-row items-center gap-2.5 rounded-lg bg-slate-100 px-1.5 py-1.5 active:opacity-80 dark:bg-slate-800"
                            onPress={() => toggleMany(ids)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: picked === ids.length }}
                            accessibilityLabel={`Chọn cả nhóm ${sec.key}`}
                          >
                            <SelectMark on={picked === ids.length} />
                            <Text className="flex-1 text-[12px] font-bold text-slate-700 dark:text-slate-200" style={TABULAR}>
                              {sec.key}
                              <Text className="font-normal text-slate-400 dark:text-slate-500">
                                {"  "}
                                {picked > 0 && picked < ids.length ? `đã chọn ${picked}/${ids.length}` : `chọn cả ${ids.length}`}
                              </Text>
                            </Text>
                          </Pressable>
                          {asGrid ? (
                            <StockSelectGrid>{sec.rows.map(selectChip)}</StockSelectGrid>
                          ) : (
                            sec.rows.map((p, i) => selectRow(p, i === 0))
                          )}
                        </View>
                      );
                    })
                  : asGrid
                    ? <StockSelectGrid>{rows.map(selectChip)}</StockSelectGrid>
                    : rows.map((p, i) => selectRow(p, i === 0))}
              </>
            ) : (
              <>
                {/* Đầu hộp: ảnh + tên ĐỦ (xuống dòng) + bút chì Sửa sản phẩm */}
                <View className="mb-3 flex-row items-start gap-3">
                  {single ? null : (
                    <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                      {group.imageUrl ? (
                        <Image source={{ uri: group.imageUrl }} style={{ width: 48, height: 48 }} contentFit="cover" />
                      ) : (
                        <Ionicons name="cube-outline" size={20} color="#94a3b8" />
                      )}
                    </View>
                  )}
                  <View className="min-w-0 flex-1">
                    {/* Hộp có thêm hàng tab + hàng điều khiển: tên dài chỉ giữ 2 dòng, tên đủ nằm ở màn Sửa sản phẩm. */}
                    <Text className="text-base font-bold leading-[21px] text-slate-900 dark:text-slate-100" numberOfLines={2}>
                      {group.name}
                    </Text>
                    <Text className="mt-0.5 text-xs text-slate-500 dark:text-slate-400" style={TABULAR}>
                      {single
                        ? `${single.variantName ? `${single.variantName} · ` : ""}${single.skuCode}`
                        : rows.length < group.totalRows
                          ? `Đang hiện ${rows.length}/${group.totalRows} phân loại khớp bộ lọc`
                          : `${rows.length} phân loại · tổng tồn ${groupVN(totalStock)}`}
                    </Text>
                  </View>
                  {canEdit ? (
                    <Pressable
                      className="h-9 w-9 items-center justify-center rounded-full bg-slate-100 active:opacity-70 dark:bg-slate-800"
                      onPress={() => void requestClose(anchorId)}
                      accessibilityRole="button"
                      accessibilityLabel="Sửa sản phẩm"
                    >
                      <Ionicons name="pencil" size={16} color="#64748b" />
                    </Pressable>
                  ) : null}
                  <Pressable
                    className="h-9 w-7 items-end justify-center"
                    onPress={() => void requestClose()}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Đóng"
                  >
                    <Ionicons name="close" size={22} color="#64748b" />
                  </Pressable>
                </View>

                {fields.length > 1 ? (
                  <SegmentedTabs
                    className="mb-3"
                    options={fields.map((f) => ({
                      key: f,
                      label: QUICK_FIELD_LABEL[f],
                      dot:
                        f !== field &&
                        (f === "stock" ? changes.stockIds : f === "price" ? changes.priceIds : changes.costIds).length > 0,
                    }))}
                    value={field}
                    onChange={(f) => {
                      setField(f);
                      setError("");
                    }}
                  />
                ) : null}

                {/* Hàng điều khiển của trường đang sửa + lối vào Chọn nhiều */}
                {field === "stock" || !single ? (
                  <View className="mb-3 flex-row items-center gap-2">
                    {field === "stock" ? (
                      <SegmentedTabs
                        className="flex-1"
                        options={[
                          { key: "IMPORT", label: "Nhập thêm" },
                          { key: "EXPORT", label: "Xuất bớt" },
                        ]}
                        value={direction}
                        onChange={(d) => {
                          setDirection(d);
                          // Danh sách lý do của Nhập và Xuất khác nhau → đổi chiều thì bỏ lý do đang chọn.
                          setReasonCode("");
                          setNote("");
                          setError("");
                        }}
                      />
                    ) : (
                      <Text className="min-w-0 flex-1 text-[12px] leading-4 text-slate-500 dark:text-slate-400">
                        Gõ giá mới vào dòng cần đổi, hoặc chọn nhiều dòng để điền một lần.
                      </Text>
                    )}
                    {single ? null : (
                      <Pressable
                        className="flex-row items-center gap-1 rounded-full border border-emerald-600 px-3 py-2 active:opacity-70 dark:border-emerald-500"
                        onPress={() => startSelect([])}
                        accessibilityRole="button"
                        accessibilityLabel="Chọn nhiều phân loại để điền một lần"
                      >
                        <Ionicons name="checkbox-outline" size={14} color="#059669" />
                        <Text className="text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">Chọn nhiều</Text>
                      </Pressable>
                    )}
                  </View>
                ) : null}

                {field !== "stock" && detail.status !== "ready" ? (
                  <View className="items-center py-8">
                    {detail.status === "error" ? (
                      <>
                        <Text className="text-center text-[13px] text-red-600 dark:text-red-300">{detail.message}</Text>
                        <Pressable className="mt-3 rounded-full bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800" onPress={retryDetail}>
                          <Text className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">Thử lại</Text>
                        </Pressable>
                      </>
                    ) : (
                      <ActivityIndicator color="#64748b" />
                    )}
                  </View>
                ) : single ? (
                  field === "stock" ? (
                    <StockSingleQty
                      p={single}
                      direction={direction}
                      nonSellable={nonSellable}
                      value={draft.stock[single.id] ?? ""}
                      onChange={onStock}
                      onStep={onStep}
                    />
                  ) : (
                    <SingleMoney id={single.id} field={field} onChange={field === "price" ? onPrice : onCost} {...moneyProps(single.id, field)} />
                  )
                ) : layout ? (
                  <>
                    {axisChips}
                    {sections.map((sec) => {
                      const secQty = sec.rows.reduce((a, p) => a + stockQty(draft, p.id), 0);
                      return (
                        <View key={sec.key} className="mt-2">
                          <View className="flex-row items-center gap-2 rounded-lg bg-slate-100 px-2.5 py-1.5 dark:bg-slate-800">
                            <Text className="flex-1 text-[12px] font-bold text-slate-700 dark:text-slate-200">
                              {sec.key}
                              <Text className="font-normal text-slate-400 dark:text-slate-500">
                                {"  "}
                                {sec.rows.length} phân loại
                              </Text>
                            </Text>
                            {field === "stock" && secQty > 0 ? (
                              <Text
                                className={`text-[12px] font-bold ${adding ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}
                                style={TABULAR}
                              >
                                {adding ? "+" : "−"}
                                {groupVN(secQty)}
                              </Text>
                            ) : null}
                            <Pressable
                              onPress={() => startSelect(sec.rows.map((p) => p.id))}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={`Điền cả nhóm ${sec.key}`}
                            >
                              <Text className="text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">Điền cả nhóm</Text>
                            </Pressable>
                          </View>
                          {sec.rows.map((p, i) => variantRow(p, i === 0))}
                        </View>
                      );
                    })}
                  </>
                ) : (
                  rows.map((p, i) => variantRow(p, i === 0))
                )}

                {field === "stock" ? (
                  <>
                    <StockAdjustOptions
                      direction={direction}
                      locations={locations}
                      locationId={locationId}
                      onLocationChange={onLocationChange}
                      reasonCode={reasonCode}
                      onReasonCodeChange={setReasonCode}
                      note={note}
                      onNoteChange={setNote}
                    />
                    {unsynced.length > 0 ? (
                      <View className="mt-3 flex-row items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 dark:border-amber-500/40 dark:bg-amber-500/10">
                        <Ionicons name="information-circle" size={18} color="#d97706" />
                        <Text className="flex-1 text-[12px] leading-[18px] text-amber-800 dark:text-amber-300">
                          {single
                            ? linkState(single) === "unlinked"
                              ? "Sản phẩm này chưa liên kết với gian hàng nào. Số tồn chỉ đổi trong Hubsell, không đẩy lên sàn. Nối gian trên web, trang Sản phẩm trên sàn."
                              : "Các gian đã liên kết chưa bật đồng bộ tồn. Số tồn chỉ đổi trong Hubsell, không đẩy lên sàn. Bật trên web, trang Sản phẩm trên sàn, nút Đồng bộ tồn theo gian."
                            : `${unsynced.length}/${rows.length} phân loại chưa đẩy tồn lên sàn (chưa nối gian, hoặc gian chưa bật đồng bộ). Số tồn của các phân loại đó chỉ đổi trong Hubsell. Nối gian ở trang Sản phẩm trên sàn, bật đồng bộ ở trang Tổng kho trên web.`}
                        </Text>
                      </View>
                    ) : null}
                  </>
                ) : null}
              </>
            )}
          </ScrollView>

          {selecting ? (
            <View className="mt-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <StockFillBar
                count={selected.size}
                fields={fillable}
                direction={direction}
                fill={fill}
                error={fillError}
                onChange={(f, text) => {
                  setFill((prev) => ({ ...prev, [f]: cleanQuickInput(f, text) }));
                  setFillError("");
                }}
                onApply={applyFill}
              />
            </View>
          ) : (
            <>
              {error ? (
                <Text className="mt-3 text-center text-[13px] font-medium text-red-600 dark:text-red-300">{error}</Text>
              ) : anyOver && field !== "stock" ? (
                <Text className="mt-3 text-center text-[12px] font-medium text-red-600 dark:text-red-300">
                  Tab Tồn kho có phân loại xuất quá số đang có
                </Text>
              ) : moneyCount > 0 ? (
                <Text className="mt-3 text-center text-[12px] text-slate-500 dark:text-slate-400" style={TABULAR}>
                  {pendingSummary(changes, direction)}
                </Text>
              ) : null}
              <ActionButton
                label={saveLabel}
                icon={stockLook ? (adding ? "add-circle" : "remove-circle") : "checkmark-circle"}
                variant={stockLook && !adding ? "danger" : "primary"}
                className="mt-3"
                onPress={() => void save()}
                disabled={changes.total === 0 || (anyOver && field === "stock")}
                loading={busy}
              />
            </>
          )}
        </View>
        {choice.overlay}
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Ô giá to của sản phẩm đơn — chỉ vẽ khi đã đọc được giá đang có. */
function SingleMoney({
  current,
  ...rest
}: Omit<React.ComponentProps<typeof StockSingleMoney>, "current"> & { current: number | null }) {
  if (current === null) {
    return <Text className="py-6 text-center text-[13px] text-slate-500 dark:text-slate-400">Chưa đọc được giá của sản phẩm này</Text>;
  }
  return <StockSingleMoney current={current} {...rest} />;
}

/** Thân hộp hỏi "SKU sàn đang đặt giá vốn riêng": mỗi SKU sàn một dòng, giá riêng → giá mới. */
function OwnCostList({ rows }: { rows: OwnCostConflict[] }) {
  return (
    <View className="rounded-xl border border-slate-200 dark:border-slate-700">
      {rows.map((r, i) => (
        <View key={r.key} className={`px-3 py-2 ${i === 0 ? "" : "border-t border-slate-100 dark:border-slate-800"}`}>
          <Text className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{r.label}</Text>
          <Text className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.skuCode} · {r.shopName} · {CHANNEL_LABEL[r.channelName as keyof typeof CHANNEL_LABEL] ?? r.channelName}
          </Text>
          <Text className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400" style={TABULAR}>
            <Text className="line-through">{formatMoney(r.ownCost)}</Text>
            {"  →  "}
            <Text className="font-bold text-slate-900 dark:text-slate-100">{formatMoney(r.newCost)}</Text>
          </Text>
        </View>
      ))}
    </View>
  );
}
