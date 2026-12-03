import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { ApiError } from "@/api/client";
import { fetchPosSale } from "@/api/pos";
import { Notice } from "@/components/ArrangeSheet";
import { PosSaleBadges } from "@/components/pos/PosSaleRow";
import { Sheet, SheetButton } from "@/components/Sheet";
import { groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { posReceiptFileName, posReceiptHtml, posReceiptPage } from "@/lib/pos-receipt";
import { dayAndTime, eInvoiceLabel, saleCustomerLabel, saleMoneyRows } from "@/lib/pos-sales";
import { htmlPrintSupport, printHtml, shareHtmlAsPdf } from "@/lib/print-html";
import { TABULAR } from "@/theme/tokens";
import type { PosSaleDetail, PosSaleHeader, PosStore } from "@/types/pos";

/**
 * HỘP CHI TIẾT MỘT HÓA ĐƠN QUẦY (lát A, 03/12/2026): dòng hàng, các dòng tiền đúng như phiếu thanh toán, phiếu
 * trả hàng (nếu có), và hai lối đưa phiếu ra ngoài — GỬI (tệp PDF qua bảng chia sẻ: Zalo, Messenger…) hoặc IN
 * (hộp in của máy). Chỉ xem: hủy / trả hàng / sao chép là lát sau, vẫn làm trên web.
 *
 * Tiêu đề + nhãn hiện ngay từ dòng danh sách; phần chi tiết tải theo `orderId` và hết hiệu lực khi đổi hóa đơn.
 */
export function PosSaleSheet({
  sale,
  store,
  onClose,
}: {
  /** Dòng đang mở trong danh sách; null = đóng hộp. */
  sale: PosSaleHeader | null;
  /** Đầu phiếu (tên cửa hàng, địa chỉ, số điện thoại) từ GET /api/pos/context. */
  store: PosStore;
  onClose: () => void;
}) {
  // Giữ dòng vừa mở để hộp còn nội dung trong lúc trượt xuống.
  const [shown, setShown] = useState<PosSaleHeader | null>(sale);
  if (sale && sale !== shown) setShown(sale);
  return (
    <Sheet
      visible={sale !== null}
      title={shown ? shown.code : ""}
      subtitle={shown ? dayAndTime(shown.createdAt) : undefined}
      onClose={onClose}
      height="tall"
    >
      {shown ? <Body key={shown.orderId} header={shown} store={store} /> : null}
    </Sheet>
  );
}

function Body({ header, store }: { header: PosSaleHeader; store: PosStore }) {
  const [detail, setDetail] = useState<PosSaleDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"share" | "print" | null>(null);
  const [actionError, setActionError] = useState("");
  const [copied, setCopied] = useState(false);
  const support = htmlPrintSupport();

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

  const run = async (via: "share" | "print") => {
    if (!sale || busy) return;
    hapticTap();
    setBusy(via);
    setActionError("");
    try {
      const html = posReceiptHtml(sale, store);
      if (via === "share") await shareHtmlAsPdf(html, posReceiptFileName(sale.code), posReceiptPage(sale, store));
      else await printHtml(html);
    } catch (err) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : via === "share"
            ? "Chưa tạo được tệp phiếu — thử lại"
            : "Chưa mở được hộp in — thử lại"
      );
    } finally {
      setBusy(null);
    }
  };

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

  return (
    <View className="min-h-0 flex-1">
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

      {actionError ? <Notice tone="danger" text={actionError} /> : null}
      {support.print || support.share ? (
        <View className="mt-2 flex-row gap-2">
          {support.print ? (
            <SheetButton
              label={busy === "print" ? "Đang mở…" : "In phiếu"}
              icon="print-outline"
              tone={support.share ? "plain" : "primary"}
              disabled={!sale || busy !== null}
              onPress={() => void run("print")}
            />
          ) : null}
          {support.share ? (
            <SheetButton
              label={busy === "share" ? "Đang tạo tệp…" : "Gửi phiếu"}
              icon="share-outline"
              grow={1.5}
              disabled={!sale || busy !== null}
              onPress={() => void run("share")}
            />
          ) : null}
        </View>
      ) : (
        <Notice tone="info" text="Bản app này chưa gửi / in được phiếu — hãy cập nhật app." />
      )}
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
