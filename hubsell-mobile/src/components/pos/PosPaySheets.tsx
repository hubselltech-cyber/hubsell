import React, { useMemo, useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Notice } from "@/components/ArrangeSheet";
import { QrCode } from "@/components/pos/QrCode";
import { Sheet, SheetButton } from "@/components/Sheet";
import { groupVN } from "@/lib/format";
import { buildVietQr, vietQrBankName } from "@/lib/vietqr";
import { TABULAR } from "@/theme/tokens";
import type { PosBank, PosPriceChange, PosShortLine } from "@/types/pos";

/**
 * CÁC HỘP HỎI của một lượt thanh toán ở màn Bán tại quầy trên app (lát B1, 03/12/2026) — cùng thứ tự và cùng câu
 * hỏi với web: (1) sổ không đủ hàng → "Vẫn bán"; (2) giá niêm yết vừa đổi → lấy giá mới / giữ giá cũ; (3) khách
 * chuyển khoản → hiện mã QR, người bán xem tiền về rồi mới bấm "Đã nhận đủ tiền". `busy` = đang gọi máy chủ: hộp
 * khóa, không đóng được, tránh bấm hai lần.
 */

function Row({ title, sub, value, tone }: { title: string; sub?: string; value: string; tone?: "bad" }) {
  return (
    <View className="flex-row items-start justify-between gap-3 border-b border-slate-100 py-2 dark:border-slate-800">
      <View className="min-w-0 flex-1">
        {/* Không cắt dòng: phân loại nằm ở CUỐI tên ("Áo … - Đen, M"), cắt là hai dòng trông như nhau. */}
        <Text className="text-[13px] leading-[18px] text-slate-900 dark:text-slate-100">{title}</Text>
        {sub ? (
          <Text className="text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Text
        className={`text-[13px] font-semibold ${tone === "bad" ? "text-red-500 dark:text-red-400" : "text-slate-900 dark:text-slate-100"}`}
        style={TABULAR}
      >
        {value}
      </Text>
    </View>
  );
}

/** Giữ nội dung vừa mở để hộp còn chữ trong lúc trượt xuống. */
function useShown<T>(value: T | null): T | null {
  const [shown, setShown] = useState<T | null>(value);
  if (value !== null && value !== shown) setShown(value);
  return shown;
}

export function PosOversellSheet({
  lines,
  busy,
  onConfirm,
  onClose,
}: {
  /** Các dòng bán quá sổ; null = đóng hộp. */
  lines: PosShortLine[] | null;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const shown = useShown(lines) ?? [];
  return (
    <Sheet visible={lines !== null} title="Sổ không đủ hàng" onClose={onClose} locked={busy}>
      <Text className="mb-1 text-xs leading-[17px] text-slate-600 dark:text-slate-300">
        Hàng có thật trên kệ thì cứ bán — tồn kho sẽ âm và chủ shop kiểm kho lại sau.
      </Text>
      <ScrollView className="min-h-0">
        {shown.map((l) => (
          <Row
            key={l.productId}
            title={l.name}
            sub={l.skuCode}
            value={`bán ${groupVN(l.quantity)} · sổ còn ${groupVN(l.available)}`}
            tone="bad"
          />
        ))}
      </ScrollView>
      <View className="mt-3 flex-row gap-2">
        <SheetButton label="Quay lại giỏ" tone="plain" disabled={busy} onPress={onClose} />
        <SheetButton label={busy ? "Đang lập…" : "Vẫn bán"} disabled={busy} onPress={onConfirm} />
      </View>
    </Sheet>
  );
}

export function PosPriceChangeSheet({
  changes,
  onChoose,
  onClose,
}: {
  /** Các dòng có giá niêm yết vừa đổi; null = đóng hộp. */
  changes: PosPriceChange[] | null;
  onChoose: (mode: "accept" | "keep") => void;
  onClose: () => void;
}) {
  const shown = useShown(changes) ?? [];
  return (
    <Sheet visible={changes !== null} title="Giá bán vừa đổi" onClose={onClose}>
      <Text className="mb-1 text-xs leading-[17px] text-slate-600 dark:text-slate-300">
        Giá niêm yết ở Tổng kho đã đổi sau khi món vào giỏ. Hóa đơn CHƯA lập — chọn giá rồi kiểm lại tổng tiền.
      </Text>
      <ScrollView className="min-h-0">
        {shown.map((c) => (
          <Row
            key={c.productId}
            title={c.name}
            sub={c.skuCode}
            value={`${groupVN(c.cartPrice)} → ${groupVN(c.currentPrice)}`}
          />
        ))}
      </ScrollView>
      <View className="mt-3 flex-row gap-2">
        <SheetButton label="Giữ giá cũ" tone="plain" onPress={() => onChoose("keep")} />
        <SheetButton label="Lấy giá mới" onPress={() => onChoose("accept")} />
      </View>
    </Sheet>
  );
}

/** Chuỗi VietQR, hoặc null khi tài khoản đã lưu không dựng được mã. */
function tryBuildVietQr(bank: PosBank, amount: number, content: string): string | null {
  try {
    return buildVietQr({ bankBin: bank.bankBin, accountNumber: bank.bankAccountNumber, amount, content });
  } catch {
    return null;
  }
}

function InfoLine({ label, value, mono, lines = 1 }: { label: string; value: string; mono?: boolean; lines?: number }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3 py-0.5">
      <Text className="text-xs text-slate-500 dark:text-slate-400">{label}</Text>
      <Text
        className="min-w-0 flex-1 text-right text-[13px] text-slate-900 dark:text-slate-100"
        style={mono ? TABULAR : undefined}
        numberOfLines={lines}
      >
        {value}
      </Text>
    </View>
  );
}

/**
 * HỘP CHUYỂN KHOẢN: mã VietQR có sẵn số tiền + nội dung của hóa đơn (dựng ngay trên máy, số tài khoản không rời
 * app). Hubsell CHƯA tự đối chiếu với ngân hàng — người bán xem tiền về rồi bấm "Đã nhận đủ tiền", lúc đó hóa đơn
 * mới lập. Quầy chưa cài tài khoản nhận tiền (`bank` null) thì hộp vẫn hiện để người bán xác nhận, không có mã.
 */
export function PosTransferSheet({
  open,
  bank,
  amount,
  content,
  debtNote,
  busy,
  canSetBank,
  onConfirm,
  onClose,
}: {
  open: boolean;
  bank: PosBank | null;
  /** Số tiền khách cần chuyển (đ). */
  amount: number;
  /** Nội dung chuyển khoản của hóa đơn này. */
  content: string;
  /** Hóa đơn có khách chuyển thiếu (lát B2): câu nói phần còn lại sẽ ghi nợ cho ai. */
  debtNote?: string;
  busy: boolean;
  /** Người đang bán là chủ shop → câu nhắc cài tài khoản nói thẳng với họ. */
  canSetBank: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const qr = useMemo(
    () => (open && bank && amount > 0 ? tryBuildVietQr(bank, amount, content) : null),
    [open, bank, amount, content]
  );
  // Mã to hết mức màn cho phép: khách giơ máy quét từ bên kia quầy.
  const qrSize = Math.round(Math.max(160, Math.min(width - 96, height * 0.34, 260)));
  const noQr = (
    <Notice
      tone="warn"
      text="Không dựng được mã QR từ tài khoản đã lưu. Đọc số tài khoản cho khách, xem tiền về rồi bấm “Đã nhận đủ tiền”."
    />
  );
  return (
    <Sheet
      visible={open}
      title="Khách chuyển khoản"
      subtitle={bank ? "Khách quét mã — số tiền và nội dung đã có sẵn" : undefined}
      onClose={onClose}
      locked={busy}
    >
      <ScrollView className="min-h-0">
        {bank ? (
          qr ? (
            <QrCode value={qr} size={qrSize} fallback={noQr} />
          ) : (
            noQr
          )
        ) : null}
        <Text
          className="mt-2 text-center text-[28px] font-bold text-slate-900 dark:text-slate-50"
          style={TABULAR}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {groupVN(amount)} ₫
        </Text>
        {debtNote ? (
          <Text className="mt-0.5 text-center text-xs font-semibold text-red-500 dark:text-red-400" style={TABULAR}>
            {debtNote}
          </Text>
        ) : null}
        {bank ? (
          <View className="mt-1">
            <InfoLine label="Ngân hàng" value={vietQrBankName(bank.bankBin)} />
            <InfoLine label="Số tài khoản" value={bank.bankAccountNumber} mono />
            {/* Khách đối chiếu tên người nhận trên app ngân hàng — tên công ty dài không được cắt ở dòng đầu. */}
            <InfoLine label="Chủ tài khoản" value={bank.bankAccountName} lines={2} />
            <InfoLine label="Nội dung" value={content} mono />
          </View>
        ) : (
          <View className="mt-2">
            <Notice
              tone="info"
              text={
                canSetBank
                  ? "Quầy chưa cài tài khoản nhận chuyển khoản nên chưa có mã QR. Cài ở bản web: màn Bán tại quầy › nút Tài khoản nhận tiền."
                  : "Quầy chưa cài tài khoản nhận chuyển khoản nên chưa có mã QR — đọc số tài khoản của shop cho khách."
              }
            />
          </View>
        )}
        <Text className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
          Hubsell chưa tự đối chiếu với ngân hàng. Xem tiền đã về tài khoản rồi mới bấm “Đã nhận đủ tiền” — lúc đó hóa
          đơn mới được lập.
        </Text>
      </ScrollView>
      <View className="mt-3 flex-row gap-2">
        <SheetButton label="Quay lại giỏ" tone="plain" disabled={busy} onPress={onClose} />
        <SheetButton label={busy ? "Đang lập…" : "Đã nhận đủ tiền"} grow={1.4} disabled={busy} onPress={onConfirm} />
      </View>
    </Sheet>
  );
}

/** Hỏi lại trước khi bỏ cả giỏ. */
export function PosClearCartSheet({
  open,
  lineCount,
  onConfirm,
  onClose,
}: {
  open: boolean;
  lineCount: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={open} title="Bỏ giỏ này?" onClose={onClose}>
      <Text className="text-xs leading-[17px] text-slate-600 dark:text-slate-300">
        {groupVN(lineCount)} dòng hàng trong giỏ sẽ bị xóa. Chưa có hóa đơn nào được lập, tồn kho không đổi.
      </Text>
      <View className="mt-3 flex-row gap-2">
        <SheetButton label="Giữ giỏ" tone="plain" onPress={onClose} />
        <SheetButton label="Bỏ giỏ" onPress={onConfirm} />
      </View>
    </Sheet>
  );
}
