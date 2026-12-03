import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { ApiError } from "@/api/client";
import { cancelPosSale, fetchPosSale } from "@/api/pos";
import { Notice } from "@/components/ArrangeSheet";
import { PosReceiptActions } from "@/components/pos/PosReceiptActions";
import { PosSaleBadges } from "@/components/pos/PosSaleRow";
import { Sheet } from "@/components/Sheet";
import { groupVN } from "@/lib/format";
import { hapticSelect } from "@/lib/haptics";
import {
  CANCEL_REASON_HINTS,
  CANCEL_REASON_MAX,
  CANCEL_REASON_MIN,
  cancelDoneText,
  cancelEInvoiceWarning,
  cancelEffects,
  cancelFailureText,
} from "@/lib/pos-sell";
import { useKeyboardLift } from "@/lib/useKeyboardLift";
import { dayAndTime, eInvoiceLabel, saleCustomerLabel, saleMoneyRows } from "@/lib/pos-sales";
import { TABULAR } from "@/theme/tokens";
import type { PosSale, PosSaleDetail, PosSaleHeader, PosStore } from "@/types/pos";

/**
 * HỘP CHI TIẾT MỘT HÓA ĐƠN QUẦY (lát A, 03/12/2026): dòng hàng, các dòng tiền đúng như phiếu thanh toán, phiếu
 * trả hàng (nếu có), và hai lối đưa phiếu ra ngoài — GỬI / IN
 * (components/pos/PosReceiptActions.tsx).
 *
 * Lát B2 (03/12/2026) thêm HỦY HÓA ĐƠN ngay trong hộp này (không mở hộp thứ hai — iOS không mở được hộp trượt khi
 * hộp trước đang trượt xuống): bấm "Hủy hóa đơn" → phần đáy đổi thành ô lý do + các hệ quả nói trước (hàng về kho,
 * tiền nào phải trả lại khách, nợ nào bị xóa). Ai được hủy do MÁY CHỦ quyết (`cancelDenied` của bản chi tiết: chủ
 * shop mọi hóa đơn, người bán chỉ hóa đơn của mình trong ngày); máy chủ cũ chưa trả ô đó thì app không vẽ nút.
 * Hóa đơn đã có phiếu trả thì không hủy được. Trả hàng / sao chép vẫn làm trên web.
 *
 * Tiêu đề + nhãn hiện ngay từ dòng danh sách; phần chi tiết tải theo `orderId` và hết hiệu lực khi đổi hóa đơn.
 */
export function PosSaleSheet({
  sale,
  store,
  onClose,
  onChanged,
}: {
  /** Dòng đang mở trong danh sách; null = đóng hộp. */
  sale: PosSaleHeader | null;
  /** Đầu phiếu (tên cửa hàng, địa chỉ, số điện thoại) từ GET /api/pos/context. */
  store: PosStore;
  onClose: () => void;
  /** Hóa đơn vừa đổi trên máy chủ (đã hủy) — sảnh tải lại danh sách + tổng kết. */
  onChanged?: () => void;
}) {
  // Giữ dòng vừa mở để hộp còn nội dung trong lúc trượt xuống.
  const [shown, setShown] = useState<PosSaleHeader | null>(sale);
  if (sale && sale !== shown) setShown(sale);
  // Đang gọi máy chủ hủy: khóa hộp, không cho đóng giữa chừng.
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      visible={sale !== null}
      title={shown ? shown.code : ""}
      subtitle={shown ? dayAndTime(shown.createdAt) : undefined}
      onClose={onClose}
      locked={busy}
      height="tall"
    >
      {shown ? <Body key={shown.orderId} header={shown} store={store} onBusy={setBusy} onChanged={onChanged} /> : null}
    </Sheet>
  );
}

function Body({
  header,
  store,
  onBusy,
  onChanged,
}: {
  header: PosSaleHeader;
  store: PosStore;
  onBusy: (busy: boolean) => void;
  onChanged?: () => void;
}) {
  const [detail, setDetail] = useState<PosSaleDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<"view" | "cancel">("view");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [doneText, setDoneText] = useState("");
  // Hộp là Modal tràn viền nên bàn phím không tự đẩy nội dung: tự đo rồi đệm đáy (lib/useKeyboardLift.ts).
  const rootRef = useRef<View>(null);
  const { kbLift } = useKeyboardLift(rootRef, { animate: true });

  useEffect(() => {
    let cancelled = false;
    fetchPosSale(header.orderId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError ? err.message : "Chưa tải được hóa đơn — kiểm tra mạng rồi thử lại");
      });
    return () => {
      cancelled = true;
    };
  }, [header.orderId, attempt]);

  const sale = detail?.sale ?? null;
  // Tình trạng mới nhất (lượt tải chi tiết có thể mới hơn dòng ngoài danh sách).
  const current = sale ?? header;

  const copyCode = () => {
    hapticSelect();
    void Clipboard.setStringAsync(header.code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

  const einvoice = sale ? eInvoiceLabel(sale) : null;
  const hasReturns = current.returnedQuantity > 0;
  // `undefined` = máy chủ cũ chưa trả ô này → không vẽ gì về việc hủy.
  const cancelDenied = detail ? detail.cancelDenied : undefined;
  const canCancel = sale !== null && !current.cancelledAt && !hasReturns && cancelDenied === null;
  const cancelBlockedText =
    sale === null || current.cancelledAt || cancelDenied === undefined
      ? ""
      : hasReturns
        ? "Hóa đơn đã có phiếu trả hàng nên không hủy được."
        : (cancelDenied ?? "");
  const reasonOk = reason.trim().length >= CANCEL_REASON_MIN;

  const confirmCancel = () => {
    if (!sale || !reasonOk || saving) return;
    setSaving(true);
    onBusy(true);
    setCancelError("");
    cancelPosSale(sale.orderId, reason.trim())
      .then((res) => {
        setDetail((d) => (d ? { ...d, sale: res.sale, cancelDenied: null } : d));
        setDoneText(cancelDoneText(res.alreadyCancelled ? null : res.refunded));
        setMode("view");
        setReason("");
        onChanged?.();
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError) {
          setCancelError(cancelFailureText(err.status, err.message));
          // Máy chủ từ chối hẳn (hết quyền hủy, vừa có phiếu trả): về chế độ xem — câu từ chối hiện ở đầu hộp — rồi
          // tải lại để nút Hủy đổi theo tình trạng mới. Lỗi mạng / máy chủ bận thì ở lại ô lý do để bấm lại.
          if (err.status === 409 || err.status === 403) {
            setMode("view");
            setAttempt((n) => n + 1);
          }
        } else {
          setCancelError(cancelFailureText(0, ""));
        }
      })
      .finally(() => {
        setSaving(false);
        onBusy(false);
      });
  };

  return (
    <View ref={rootRef} collapsable={false} className="min-h-0 flex-1" style={{ paddingBottom: kbLift }}>
      <ScrollView className="min-h-0 flex-1" contentContainerStyle={{ paddingBottom: 8 }}>
        <View className="mb-2 flex-row flex-wrap items-center gap-2">
          <Pressable
            className="flex-row items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 active:opacity-70 dark:bg-slate-800"
            onPress={copyCode}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Chép mã hóa đơn"
          >
            <Ionicons name={copied ? "checkmark" : "copy-outline"} size={12} color="#64748b" />
            <Text className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {copied ? "Đã chép mã" : "Chép mã"}
            </Text>
          </Pressable>
          <PosSaleBadges sale={current} />
        </View>

        {doneText ? <Notice tone="info" text={doneText} /> : null}
        {mode === "view" && cancelError ? <Notice tone="danger" text={cancelError} /> : null}
        {current.cancelledAt ? (
          <Notice tone="danger" text={`Hóa đơn đã hủy${current.cancelReason ? ` — ${current.cancelReason}` : ""}`} />
        ) : null}
        {einvoice ? <Notice tone="info" text={einvoice} /> : null}

        <InfoRow label="Khách hàng" value={saleCustomerLabel(current)} />
        {current.cashierName ? <InfoRow label="Người bán" value={current.cashierName} /> : null}

        {!sale ? (
          loadError ? (
            <View className="items-center py-6">
              <Text className="text-center text-xs text-amber-700 dark:text-amber-300">{loadError}</Text>
              <Pressable
                className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
                onPress={() => {
                  setLoadError("");
                  setAttempt((n) => n + 1);
                }}
                accessibilityRole="button"
              >
                <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
              </Pressable>
            </View>
          ) : (
            <View className="items-center py-8">
              <ActivityIndicator size="small" color="#64748b" />
            </View>
          )
        ) : (
          <>
            <Rule />
            {sale.lines.length === 0 ? (
              <Text className="py-2 text-xs text-slate-500 dark:text-slate-400">Hóa đơn không còn dòng hàng nào.</Text>
            ) : (
              sale.lines.map((l) => (
                <View key={l.orderItemId} className="py-1.5">
                  <Text className="text-[13px] leading-[18px] text-slate-900 dark:text-slate-100">{l.name}</Text>
                  <View className="mt-0.5 flex-row items-baseline justify-between gap-3">
                    <Text className="min-w-0 shrink text-xs text-slate-500 dark:text-slate-400" style={TABULAR}>
                      {groupVN(l.quantity)} × {groupVN(l.price)}
                      {l.returnedQuantity > 0 ? (
                        <Text className="text-amber-700 dark:text-amber-300"> · đã trả {groupVN(l.returnedQuantity)}</Text>
                      ) : null}
                    </Text>
                    <Text className="text-[13px] text-slate-900 dark:text-slate-100" style={TABULAR}>
                      {groupVN(l.amount)}
                    </Text>
                  </View>
                </View>
              ))
            )}
            <Rule />
            {saleMoneyRows(sale).map((m) => (
              <View key={m.label} className="flex-row items-baseline justify-between gap-3 py-1">
                <Text
                  className={`min-w-0 flex-1 ${
                    m.weight === "total"
                      ? "text-[13px] font-bold text-slate-900 dark:text-slate-50"
                      : m.weight === "bold"
                        ? "text-xs font-bold text-slate-900 dark:text-slate-100"
                        : "text-xs text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {m.label}
                </Text>
                <Text
                  className={
                    m.weight === "total"
                      ? "text-base font-bold text-slate-900 dark:text-slate-50"
                      : m.weight === "bold"
                        ? "text-[13px] font-bold text-red-500 dark:text-red-400"
                        : "text-[13px] text-slate-900 dark:text-slate-100"
                  }
                  style={TABULAR}
                >
                  {m.value}
                </Text>
              </View>
            ))}
            {sale.note ? (
              <>
                <Rule />
                <Text className="text-xs leading-[17px] text-slate-600 dark:text-slate-300">Ghi chú: {sale.note}</Text>
              </>
            ) : null}

            {detail && detail.returns.length > 0 ? (
              <>
                <Rule />
                <Text className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Phiếu trả hàng ({groupVN(detail.returns.length)})
                </Text>
                {detail.returns.map((r) => {
                  const refund = r.refundCash + r.refundTransfer;
                  return (
                    <View key={r.id} className="mb-1.5 rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-500/10">
                      <View className="flex-row items-baseline justify-between gap-3">
                        <Text className="shrink text-xs font-semibold text-slate-900 dark:text-slate-100">{r.code}</Text>
                        <Text className="text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR}>
                          {dayAndTime(r.createdAt)}
                        </Text>
                      </View>
                      <Text className="mt-0.5 text-[11px] leading-4 text-slate-600 dark:text-slate-300" style={TABULAR}>
                        Trả {groupVN(r.totalQuantity)} món · giá trị {groupVN(r.goodsValue)} ₫
                        {refund > 0
                          ? ` · trả lại khách ${groupVN(refund)} ₫ (${r.refundTransfer > 0 ? "chuyển khoản" : "tiền mặt"})`
                          : ""}
                        {r.debtReduced > 0 ? ` · trừ nợ ${groupVN(r.debtReduced)} ₫` : ""}
                      </Text>
                      <Text className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                        Lý do: {r.reason}
                        {r.createdByName ? ` · ${r.createdByName}` : ""}
                      </Text>
                    </View>
                  );
                })}
              </>
            ) : null}
          </>
        )}
      </ScrollView>

      {mode === "cancel" && sale ? (
        <CancelForm
          sale={sale}
          reason={reason}
          saving={saving}
          error={cancelError}
          reasonOk={reasonOk}
          onReason={setReason}
          onBack={() => {
            setMode("view");
            setCancelError("");
          }}
          onConfirm={confirmCancel}
        />
      ) : (
        <View className="mt-2">
          <PosReceiptActions sale={sale} store={store} />
          {canCancel ? (
            <Pressable
              className="mt-2 flex-row items-center justify-center gap-1.5 rounded-xl border border-red-200 py-2.5 active:opacity-70 dark:border-red-500/40"
              onPress={() => {
                hapticSelect();
                setDoneText("");
                setCancelError("");
                setMode("cancel");
              }}
              accessibilityRole="button"
              accessibilityLabel="Hủy hóa đơn"
            >
              <Ionicons name="close-circle-outline" size={15} color="#ef4444" />
              <Text className="text-[13px] font-semibold text-red-500 dark:text-red-400">Hủy hóa đơn</Text>
            </Pressable>
          ) : cancelBlockedText ? (
            <Text className="mt-2 text-center text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              {cancelBlockedText}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** Phần đáy của hộp khi đang hủy: hệ quả nói trước, lý do (chọn nhanh hoặc gõ), hai nút. */
function CancelForm({
  sale,
  reason,
  saving,
  error,
  reasonOk,
  onReason,
  onBack,
  onConfirm,
}: {
  sale: PosSale;
  reason: string;
  saving: boolean;
  error: string;
  reasonOk: boolean;
  onReason: (text: string) => void;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const einvoice = cancelEInvoiceWarning(sale);
  return (
    <View className="mt-2 border-t border-slate-200 pt-2 dark:border-slate-700">
      {einvoice ? <Notice tone="warn" text={einvoice} /> : null}
      <View className="rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
        <Text className="text-xs font-semibold text-slate-900 dark:text-slate-100">Hủy hóa đơn này thì:</Text>
        {cancelEffects(sale).map((line) => (
          <Text key={line} className="mt-0.5 text-xs leading-[17px] text-slate-700 dark:text-slate-300" style={TABULAR}>
            • {line}
          </Text>
        ))}
      </View>
      <Text className="mb-1 mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100">Lý do hủy</Text>
      <View className="flex-row flex-wrap gap-1.5">
        {CANCEL_REASON_HINTS.map((r) => {
          const on = reason === r;
          return (
            <Pressable
              key={r}
              className={`rounded-full border px-3 py-1.5 active:opacity-70 ${
                on ? "border-emerald-500 bg-emerald-500" : "border-slate-200 dark:border-slate-700"
              }`}
              onPress={() => {
                hapticSelect();
                onReason(r);
              }}
              disabled={saving}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text className={`text-xs font-semibold ${on ? "text-white" : "text-slate-700 dark:text-slate-200"}`}>{r}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        className="mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        value={reason}
        onChangeText={(t) => onReason(t.slice(0, CANCEL_REASON_MAX))}
        placeholder="Chọn ở trên hoặc gõ lý do"
        placeholderTextColor="#94a3b8"
        editable={!saving}
        maxLength={CANCEL_REASON_MAX}
        returnKeyType="done"
        accessibilityLabel="Lý do hủy"
      />
      {error ? <Text className="mt-1.5 text-xs leading-[17px] text-red-500 dark:text-red-400">{error}</Text> : null}
      <View className="mt-3 flex-row gap-2">
        <Pressable
          className={`flex-1 items-center justify-center rounded-xl bg-slate-100 py-3 active:opacity-80 dark:bg-slate-800 ${saving ? "opacity-50" : ""}`}
          onPress={onBack}
          disabled={saving}
          accessibilityRole="button"
        >
          <Text className="text-sm font-bold text-slate-600 dark:text-slate-300">Không hủy nữa</Text>
        </Pressable>
        <Pressable
          className={`flex-1 items-center justify-center rounded-xl bg-red-500 py-3 active:opacity-80 ${!reasonOk || saving ? "opacity-50" : ""}`}
          onPress={onConfirm}
          disabled={!reasonOk || saving}
          accessibilityRole="button"
          accessibilityState={{ disabled: !reasonOk || saving }}
        >
          <Text className="text-sm font-bold text-white">{saving ? "Đang hủy…" : "Hủy hóa đơn"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3 py-1">
      <Text className="text-xs text-slate-500 dark:text-slate-400">{label}</Text>
      <Text className="min-w-0 flex-1 text-right text-[13px] text-slate-900 dark:text-slate-100">{value}</Text>
    </View>
  );
}

function Rule() {
  return <View className="my-2 border-t border-dashed border-slate-200 dark:border-slate-700" />;
}
