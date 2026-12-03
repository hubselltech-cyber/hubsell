import React, { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { PosThumb } from "@/components/pos/PosProductPicker";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import {
  POS_MAX_QUANTITY,
  POS_NOTE_MAX,
  cartPayment,
  cartTotals,
  cashSuggestions,
  digitsToNumber,
  lineTitle,
  type PosCart,
  type PosCartLine,
  type PosPayMethod,
} from "@/lib/pos-cart";
import { debtLabel } from "@/lib/pos-sell";
import { TABULAR } from "@/theme/tokens";

const PAY_METHODS: readonly { key: PosPayMethod; label: string }[] = [
  { key: "CASH", label: "Tiền mặt" },
  { key: "TRANSFER", label: "Chuyển khoản" },
];

/**
 * GIỎ + THANH TOÁN của màn Bán tại quầy trên app (lát B1 + B2, 03/12/2026): khách của hóa đơn, từng dòng hàng với
 * nút − / ô số lượng / +, ô ĐƠN GIÁ sửa được (khi máy chủ cho `editPrice`), nút bỏ dòng; tiền hàng, giảm giá, khách
 * cần trả; cách trả (Tiền mặt / Chuyển khoản), ô "Khách đưa" kèm gợi ý mệnh giá và tiền thừa; ghi chú.
 * Hóa đơn CÓ KHÁCH trả thiếu thì phần thiếu thành GHI NỢ (dòng đỏ nói rõ số nợ + tên khách); khách lẻ trả thiếu
 * thì chưa bán được, có lối tắt "Chọn khách để ghi nợ".
 * Mọi thay đổi đi qua các hàm thuần của lib/pos-cart.ts do màn cha truyền xuống — thẻ này không giữ tiền.
 */
export function PosCartView({
  cart,
  hasBank,
  notice,
  bottomPad,
  canEditPrice,
  onQuantity,
  onPrice,
  onRemove,
  onPayMethod,
  onCash,
  onTransferPaid,
  onDiscount,
  onNote,
  onOpenCustomer,
  onClearCustomer,
  onClear,
  onAddMore,
}: {
  cart: PosCart;
  /** Quầy đã cài tài khoản nhận chuyển khoản → nói trước là sẽ có mã QR. */
  hasBank: boolean;
  /** Câu báo của lượt thanh toán vừa rồi (lỗi máy chủ, món bị gỡ…). */
  notice: { tone: "warn" | "danger"; text: string } | null;
  bottomPad: number;
  /** Máy chủ cho người này sửa đơn giá (`can.editPrice`). */
  canEditPrice: boolean;
  onQuantity: (productId: string, quantity: number) => void;
  onPrice: (productId: string, price: number) => void;
  onRemove: (productId: string) => void;
  onPayMethod: (method: PosPayMethod) => void;
  onCash: (cash: number | null) => void;
  /** Tiền khách chuyển khoản khi trả thiếu (hóa đơn có khách); null = chuyển đủ. */
  onTransferPaid: (transfer: number | null) => void;
  onDiscount: (discount: number) => void;
  onNote: (note: string) => void;
  onOpenCustomer: () => void;
  onClearCustomer: () => void;
  onClear: () => void;
  onAddMore: () => void;
}) {
  const pay = cartPayment(cart);
  const totals = cartTotals(cart);
  const suggestions = cart.payMethod === "CASH" ? cashSuggestions(pay.total) : [];
  const customer = cart.customer;
  const owes = customer ? debtLabel(customer.debtBalance) : null;
  const debtRow =
    pay.issue === null && pay.debt > 0 ? (
      <View className="mt-3 flex-row items-baseline justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
        <Text className="min-w-0 flex-1 text-xs font-semibold text-red-500 dark:text-red-400" numberOfLines={2}>
          Ghi nợ cho {customer?.name ?? "khách"}
        </Text>
        <Text className="text-base font-bold text-red-500 dark:text-red-400" style={TABULAR}>
          {groupVN(pay.debt)} ₫
        </Text>
      </View>
    ) : null;

  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPad }}
      keyboardShouldPersistTaps="handled"
    >
      {notice ? <Notice tone={notice.tone} text={notice.text} /> : null}

      {/* KHÁCH của hóa đơn: bấm để chọn / đổi; có khách thì mới ghi nợ được. */}
      <View className="mb-2 flex-row items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <Pressable
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
          onPress={() => {
            hapticTap();
            onOpenCustomer();
          }}
          accessibilityRole="button"
          accessibilityLabel={customer ? `Khách: ${customer.name}. Bấm để đổi khách` : "Khách lẻ. Bấm để chọn khách"}
        >
          <Ionicons name={customer ? "person" : "person-outline"} size={18} color={customer ? "#10b981" : "#94a3b8"} />
          <View className="min-w-0 flex-1">
            <Text className="text-[13px] font-semibold text-slate-900 dark:text-slate-100" numberOfLines={1}>
              {customer ? customer.name : "Khách lẻ"}
            </Text>
            <Text
              className={`text-[11px] ${owes ? "text-red-500 dark:text-red-400" : "text-slate-500 dark:text-slate-400"}`}
              numberOfLines={1}
            >
              {customer ? [customer.phone, owes].filter(Boolean).join(" · ") || "Chưa nợ" : "Chọn khách để ghi nợ được"}
            </Text>
          </View>
          {customer ? null : <Ionicons name="chevron-forward" size={16} color="#94a3b8" />}
        </Pressable>
        {customer ? (
          <Pressable
            onPress={() => {
              hapticSelect();
              onClearCustomer();
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Gỡ khách, về khách lẻ"
          >
            <Ionicons name="close-circle" size={18} color="#94a3b8" />
          </Pressable>
        ) : null}
      </View>

      {cart.lines.map((l) => (
        <CartLine
          key={l.productId}
          line={l}
          canEditPrice={canEditPrice}
          onPrice={(p) => onPrice(l.productId, p)}
          onQuantity={(q) => onQuantity(l.productId, q)}
          onRemove={() => {
            hapticTap();
            onRemove(l.productId);
          }}
        />
      ))}

      <View className="mb-3 mt-1 flex-row items-center justify-between">
        <Pressable
          className="flex-row items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 active:opacity-70 dark:bg-slate-800"
          onPress={onAddMore}
          accessibilityRole="button"
        >
          <Ionicons name="add" size={14} color="#64748b" />
          <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Thêm hàng</Text>
        </Pressable>
        <Pressable onPress={onClear} hitSlop={8} accessibilityRole="button">
          <Text className="text-xs font-semibold text-red-500 dark:text-red-400">Bỏ giỏ</Text>
        </Pressable>
      </View>

      <Card className="p-4">
        <View className="flex-row items-baseline justify-between gap-3">
          <Text className="text-xs text-slate-600 dark:text-slate-300">Tiền hàng</Text>
          <Text className="text-[13px] text-slate-900 dark:text-slate-100" style={TABULAR}>
            {groupVN(totals.subtotal)} ₫
          </Text>
        </View>
        <View className="mt-2 flex-row items-center gap-3">
          <Text className="text-xs text-slate-600 dark:text-slate-300">Giảm giá</Text>
          <AmountField
            label="Giảm giá cả hóa đơn"
            value={cart.discount > 0 ? cart.discount : null}
            placeholder="0"
            compact
            onChange={(n) => onDiscount(n ?? 0)}
          />
        </View>
        <View className="mt-3 flex-row items-baseline justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <Text className="text-xs font-semibold text-slate-500 dark:text-slate-400">Khách cần trả</Text>
          <Text
            className="min-w-0 flex-1 text-right text-2xl font-bold text-slate-900 dark:text-slate-50"
            style={TABULAR}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
          >
            {groupVN(pay.total)} ₫
          </Text>
        </View>

        <SegmentedTabs className="mt-3" options={PAY_METHODS} value={cart.payMethod} onChange={onPayMethod} />

        {cart.payMethod === "CASH" ? (
          <>
            <View className="mt-3 flex-row items-center gap-3">
              <Text className="text-xs text-slate-600 dark:text-slate-300">Khách đưa</Text>
              {/* Ô trống = khách đưa đủ: chữ mờ là đúng số cần trả, khỏi gõ khi khách đưa vừa tiền. */}
              <AmountField
                label="Tiền mặt khách đưa"
                value={cart.cashTendered}
                placeholder={groupVN(pay.total)}
                onChange={onCash}
              />
            </View>
            {suggestions.length > 0 || (customer && pay.total > 0) ? (
              <View className="mt-2 flex-row flex-wrap justify-end gap-2">
                {/* Có khách: một chạm để bán nợ cả hóa đơn (khách chưa đưa đồng nào). */}
                {customer && pay.total > 0 ? (
                  <Pressable
                    className={`rounded-full px-3 py-1.5 active:opacity-70 ${
                      cart.cashTendered === 0 ? "bg-red-500" : "bg-red-50 dark:bg-red-500/10"
                    }`}
                    onPress={() => {
                      hapticSelect();
                      onCash(cart.cashTendered === 0 ? null : 0);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: cart.cashTendered === 0 }}
                    accessibilityLabel="Ghi nợ cả hóa đơn, khách chưa đưa tiền"
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        cart.cashTendered === 0 ? "text-white" : "text-red-600 dark:text-red-300"
                      }`}
                    >
                      Nợ hết
                    </Text>
                  </Pressable>
                ) : null}
                {suggestions.map((v) => {
                  const on = cart.cashTendered === v;
                  return (
                    <Pressable
                      key={v}
                      className={`rounded-full px-3 py-1.5 active:opacity-70 ${
                        on ? "bg-emerald-500" : "bg-slate-100 dark:bg-slate-800"
                      }`}
                      onPress={() => {
                        hapticSelect();
                        onCash(on ? null : v);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Khách đưa ${groupVN(v)} đồng`}
                    >
                      <Text
                        className={`text-xs font-semibold ${on ? "text-white" : "text-slate-700 dark:text-slate-200"}`}
                        style={TABULAR}
                      >
                        {groupVN(v)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {debtRow ?? (
              <View className="mt-3 flex-row items-baseline justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <Text className="text-xs text-slate-600 dark:text-slate-300">
                  {pay.issue === "SHORT" ? "Còn thiếu" : "Tiền thừa trả khách"}
                </Text>
                <Text
                  className={`text-base font-bold ${
                    pay.issue === "SHORT" ? "text-red-500 dark:text-red-400" : "text-slate-900 dark:text-slate-100"
                  }`}
                  style={TABULAR}
                >
                  {groupVN(pay.issue === "SHORT" ? pay.shortBy : pay.change)} ₫
                </Text>
              </View>
            )}
            {pay.issue === "SHORT" ? (
              <Pressable
                className="mt-2 flex-row items-center justify-end gap-1 active:opacity-70"
                onPress={() => {
                  hapticTap();
                  onOpenCustomer();
                }}
                hitSlop={6}
                accessibilityRole="button"
              >
                <Text className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Khách muốn nợ phần này? Chọn khách để ghi nợ
                </Text>
                <Ionicons name="chevron-forward" size={13} color="#10b981" />
              </Pressable>
            ) : null}
          </>
        ) : (
          <>
            {customer && pay.total > 0 ? (
              <View className="mt-3 flex-row items-center gap-3">
                <Text className="text-xs text-slate-600 dark:text-slate-300">Khách chuyển</Text>
                {/* Ô trống = chuyển đủ. Gõ ít hơn thì phần thiếu ghi nợ; gõ quá số cần trả thì tính là chuyển đủ. */}
                <AmountField
                  label="Tiền khách chuyển khoản"
                  value={cart.transferPaid}
                  placeholder={groupVN(pay.total)}
                  onChange={onTransferPaid}
                />
              </View>
            ) : null}
            {debtRow}
            <Text className="mt-3 text-xs leading-[17px] text-slate-500 dark:text-slate-400">
              {pay.transfer <= 0
                ? "Khách chưa chuyển đồng nào — bấm Thanh toán là lập hóa đơn ghi nợ ngay."
                : hasBank
                  ? "Bấm Thanh toán để hiện mã QR cho khách quét. Hóa đơn chỉ lập sau khi bạn bấm “Đã nhận đủ tiền”."
                  : "Bấm Thanh toán, xem tiền về tài khoản rồi xác nhận. Quầy chưa cài tài khoản nhận tiền nên chưa có mã QR."}
            </Text>
          </>
        )}

        {pay.issue === "TOO_LARGE" ? (
          <View className="mt-3">
            <Notice tone="danger" text="Tổng tiền vượt mức một hóa đơn ghi được (9.999.999.999 ₫) — tách thành hai hóa đơn." />
          </View>
        ) : null}
      </Card>

      <TextInput
        className="mt-3 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-[13px] leading-[18px] text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
        style={{ minHeight: 44, textAlignVertical: "top" }}
        placeholder="Ghi chú hóa đơn (không bắt buộc)"
        placeholderTextColor="#94a3b8"
        value={cart.note}
        onChangeText={onNote}
        maxLength={POS_NOTE_MAX}
        multiline
        accessibilityLabel="Ghi chú hóa đơn"
      />
    </ScrollView>
  );
}

/** Ô gõ TIỀN (đ): chỉ nhận số, hiện có dấu chấm nghìn, canh phải. `value` null = ô trống. */
function AmountField({
  label,
  value,
  placeholder,
  compact = false,
  onChange,
}: {
  label: string;
  value: number | null;
  placeholder: string;
  /** Ô nhỏ hơn (dòng phụ như Giảm giá). */
  compact?: boolean;
  onChange: (value: number | null) => void;
}) {
  return (
    <View className="min-w-0 flex-1 flex-row items-center rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950">
      <TextInput
        className={`flex-1 text-right text-slate-900 dark:text-slate-100 ${
          compact ? "py-1.5 text-sm font-semibold" : "py-2.5 text-base font-semibold"
        }`}
        style={[TABULAR, { minWidth: 0 }]}
        keyboardType="number-pad"
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        value={value === null ? "" : groupVN(value)}
        onChangeText={(v) => onChange(digitsToNumber(v))}
        returnKeyType="done"
        accessibilityLabel={label}
      />
      <Text className="pl-1 text-sm text-slate-400 dark:text-slate-500">₫</Text>
    </View>
  );
}

function CartLine({
  line,
  canEditPrice,
  onQuantity,
  onPrice,
  onRemove,
}: {
  line: PosCartLine;
  canEditPrice: boolean;
  onQuantity: (quantity: number) => void;
  onPrice: (price: number) => void;
  onRemove: () => void;
}) {
  // Đang gõ số lượng: giữ đúng chữ người bán gõ (kể cả lúc ô trống); rời ô thì về số của giỏ.
  const [typing, setTyping] = useState<string | null>(null);
  // Đang gõ đơn giá: cùng cách — ô trống trong lúc gõ không làm giá về 0, rời ô mới chốt.
  const [pricing, setPricing] = useState<string | null>(null);
  const over = line.quantity > line.available;
  const variant = line.variantName?.trim() || null;
  const step = (delta: number) => {
    hapticSelect();
    setTyping(null);
    onQuantity(line.quantity + delta);
  };
  return (
    <Card className="mb-2 px-3 py-2.5">
      <View className="flex-row items-start gap-3">
        <PosThumb uri={line.imageUrl} size={40} />
        <View className="min-w-0 flex-1">
          <Text className="text-[13px] leading-[18px] text-slate-900 dark:text-slate-100" numberOfLines={2}>
            {line.productName}
          </Text>
          {/* Phân loại đứng DÒNG RIÊNG: tên mẫu dài bị cắt "…" thì hai dòng "Đen, M" / "Trắng, M" vẫn phân biệt được. */}
          {variant ? (
            <Text className="text-xs font-semibold leading-[17px] text-slate-700 dark:text-slate-200" numberOfLines={2}>
              {variant}
            </Text>
          ) : null}
          {canEditPrice ? (
            <View className="mt-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <View className="flex-row items-center rounded-lg border border-slate-200 bg-white px-2 dark:border-slate-700 dark:bg-slate-950">
                <TextInput
                  className="p-0 py-1 text-right text-xs font-semibold text-slate-900 dark:text-slate-100"
                  style={[TABULAR, { minWidth: 64 }]}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  maxLength={13}
                  value={pricing ?? groupVN(line.price)}
                  onFocus={() => setPricing(groupVN(line.price))}
                  onChangeText={(v) => {
                    const n = digitsToNumber(v);
                    setPricing(n === null ? "" : groupVN(n));
                    if (n !== null) onPrice(n);
                  }}
                  onBlur={() => setPricing(null)}
                  returnKeyType="done"
                  accessibilityLabel={`Đơn giá của ${lineTitle(line)}`}
                />
                <Text className="pl-1 text-[11px] text-slate-400 dark:text-slate-500">₫{line.unitName ? ` / ${line.unitName}` : ""}</Text>
              </View>
              {line.priceEdited ? (
                <Pressable
                  onPress={() => {
                    hapticSelect();
                    setPricing(null);
                    onPrice(line.listPrice);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Về giá niêm yết ${groupVN(line.listPrice)} đồng`}
                >
                  <Text className="text-[11px] text-amber-700 dark:text-amber-300" style={TABULAR}>
                    Niêm yết {groupVN(line.listPrice)} · bấm để về
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <Text className="text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR} numberOfLines={1}>
              {groupVN(line.price)} ₫{line.unitName ? ` / ${line.unitName}` : ""}
              {line.priceEdited ? ` · niêm yết ${groupVN(line.listPrice)}` : ""}
            </Text>
          )}
        </View>
        <Pressable onPress={onRemove} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Bỏ ${lineTitle(line)} khỏi giỏ`}>
          <Ionicons name="trash-outline" size={18} color="#94a3b8" />
        </Pressable>
      </View>
      <View className="mt-2 flex-row items-center justify-between gap-3">
        <View className="flex-row items-center rounded-xl bg-slate-100 dark:bg-slate-800">
          <Pressable
            className={`h-9 w-10 items-center justify-center ${line.quantity <= 1 ? "opacity-30" : "active:opacity-60"}`}
            onPress={() => step(-1)}
            disabled={line.quantity <= 1}
            accessibilityRole="button"
            accessibilityLabel="Bớt một"
          >
            <Ionicons name="remove" size={18} color="#64748b" />
          </Pressable>
          <TextInput
            className="h-9 w-14 p-0 text-center text-sm font-bold text-slate-900 dark:text-slate-100"
            style={TABULAR}
            keyboardType="number-pad"
            selectTextOnFocus
            maxLength={6}
            value={typing ?? String(line.quantity)}
            onFocus={() => setTyping(String(line.quantity))}
            onChangeText={(v) => {
              const digits = v.replace(/\D/g, "");
              setTyping(digits);
              const n = digitsToNumber(digits);
              if (n !== null && n >= 1) onQuantity(n);
            }}
            onBlur={() => setTyping(null)}
            returnKeyType="done"
            accessibilityLabel="Số lượng"
          />
          <Pressable
            className={`h-9 w-10 items-center justify-center ${
              line.quantity >= POS_MAX_QUANTITY ? "opacity-30" : "active:opacity-60"
            }`}
            onPress={() => step(1)}
            disabled={line.quantity >= POS_MAX_QUANTITY}
            accessibilityRole="button"
            accessibilityLabel="Thêm một"
          >
            <Ionicons name="add" size={18} color="#64748b" />
          </Pressable>
        </View>
        <Text
          className="min-w-0 flex-1 text-right text-sm font-bold text-slate-900 dark:text-slate-100"
          style={TABULAR}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
        >
          {groupVN(line.quantity * line.price)} ₫
        </Text>
      </View>
      {over ? (
        <Text className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300" style={TABULAR}>
          {line.available > 0
            ? `Sổ chỉ còn ${groupVN(line.available)} — vẫn bán được, tồn kho sẽ âm`
            : "Sổ đã hết hàng — vẫn bán được, tồn kho sẽ âm"}
        </Text>
      ) : null}
    </Card>
  );
}
