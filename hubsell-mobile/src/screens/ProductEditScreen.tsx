import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import * as Haptics from "expo-haptics";
import { ApiError } from "@/api/client";
import { deleteProduct, fetchProductGroup, saveProductGroup } from "@/api/products";
import { useAuth } from "@/auth/AuthContext";
import { ActionButton } from "@/components/ActionButton";
import { Card } from "@/components/Card";
import { useChoice } from "@/components/ChoiceOverlay";
import { groupVN } from "@/lib/format";
import { hapticTap } from "@/lib/haptics";
import { accessOf } from "@/lib/permissions";
import {
  VARIANT_NAME_MAX,
  blankEditRow,
  buildEditPayload,
  dropEditRow,
  editIssues,
  editSavedSummary,
  firstEditBlocker,
  initEditDraft,
  isEditDirty,
  markProductEdited,
  patchEditRow,
  type EditRowIssues,
  type EditRowPatch,
  type ExistingEditRow,
  type NewEditRow,
  type ProductEditDraft,
} from "@/lib/product-edit";
import {
  PRODUCT_MONEY_DIGITS,
  PRODUCT_STOCK_DIGITS,
  PRODUCT_TITLE_MAX,
  cleanSku,
  digitsOnly,
} from "@/lib/product-new";
import { useKeyboardScroll } from "@/lib/useKeyboardScroll";
import type { ProductGroupDto } from "@/types/api";
import { BORDER_BAD, BORDER_OK, ERROR, HINT, INPUT, LABEL } from "@/theme/form";
import { TABULAR } from "@/theme/tokens";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: ProductGroupDto };

/**
 * SỬA SẢN PHẨM KHO (11/12/2026, docs/MOBILE-KHO-SUA-HANG-LOAT-KHAO-SAT.md mục 8) — mở bằng bút chì ở hộp mẫu của
 * Kho › Tồn kho. Màn này lo phần "là gì" của một mẫu: tên sản phẩm, tên phân loại + mã SKU từng dòng, thêm phân
 * loại, xóa phân loại (chỉ chủ shop). Tồn, giá bán, giá vốn của dòng ĐANG CÓ sửa ở hộp mẫu — không sửa trùng ở đây.
 *
 * Cùng đường máy chủ với hộp Sửa sản phẩm của web (PUT /api/products/:id/group, một giao dịch); luật ô nhập ở
 * lib/product-edit.ts. Lưu xong đóng màn, Tồn kho đọc lại đúng mẫu này + báo một dòng. Ảnh sản phẩm và "Ngừng kinh
 * doanh" vẫn làm trên web.
 */
export function ProductEditScreen({ productId }: { productId: string }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const access = accessOf(user);
  const choice = useChoice();
  const { scrollRef, onInputFocus } = useKeyboardScroll();

  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [loadTry, setLoadTry] = useState(0);
  const [draft, setDraft] = useState<ProductEditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [serverError, setServerError] = useState("");
  /** Mọi SKU của mẫu lúc mở màn — Tồn kho dùng để thay đúng chỗ trong danh sách (kể cả dòng đã xóa). */
  const initialIds = useRef<string[]>([]);
  const deletedCount = useRef(0);

  useEffect(() => {
    let alive = true;
    fetchProductGroup(productId)
      .then((detail) => {
        if (!alive) return;
        initialIds.current = detail.variants.map((v) => v.id);
        setLoad({ status: "ready", detail });
        setDraft(initEditDraft(detail));
      })
      .catch((err) =>
        alive &&
        setLoad({
          status: "error",
          message: err instanceof ApiError ? err.message : "Chưa đọc được sản phẩm, kiểm tra mạng rồi thử lại",
        })
      );
    return () => {
      alive = false;
    };
  }, [productId, loadTry]);

  const detail = load.status === "ready" ? load.detail : null;
  const issues = useMemo(() => (draft ? editIssues(draft) : {}), [draft]);
  const blocker = draft ? firstEditBlocker(draft, issues) : null;
  const dirty = draft && detail ? isEditDirty(draft, detail) : false;
  const seesCost = access.productCost && !detail?.costPriceHidden;
  const multi = (draft?.rows.length ?? 0) >= 2;
  const addedCount = draft ? draft.rows.filter((r) => r.kind === "new").length : 0;
  const canAdd = detail ? addedCount < detail.addMax : false;

  const leave = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(admin)/warehouse?tab=stock" as Href);
  }, [router]);

  /** Rời màn không lưu: đã xóa phân loại nào thì vẫn phải báo cho Tồn kho đọc lại mẫu. */
  const leaveUnsaved = () => {
    if (deletedCount.current > 0 && detail) {
      markProductEdited({
        name: detail.productName,
        oldIds: initialIds.current,
        message: `Đã xóa ${deletedCount.current} phân loại`,
      });
    }
    leave();
  };

  const requestLeave = async () => {
    if (saving || deletingId) return;
    if (choice.asking) {
      choice.dismiss();
      return;
    }
    if (dirty) {
      const pick = await choice.ask({
        title: "Bỏ các thay đổi chưa lưu?",
        options: [
          { key: "stay", label: "Sửa tiếp", tone: "primary" },
          { key: "drop", label: "Bỏ thay đổi", tone: "danger" },
        ],
      });
      if (pick !== "drop") return;
    }
    leaveUnsaved();
  };
  // Phím Back của Android: đăng ký MỘT lần mỗi lượt màn được nhìn, luôn gọi bản `requestLeave` mới nhất.
  const requestLeaveRef = useRef(requestLeave);
  useEffect(() => {
    requestLeaveRef.current = requestLeave;
  });
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        void requestLeaveRef.current();
        return true;
      });
      return () => sub.remove();
    }, [])
  );

  const edit = (next: (d: ProductEditDraft) => ProductEditDraft) => {
    setDraft((d) => (d ? next(d) : d));
    setServerError("");
  };
  const patchRow = (key: string, patch: EditRowPatch) => edit((d) => patchEditRow(d, key, patch));

  const addRow = () => {
    hapticTap();
    edit((d) => ({ ...d, rows: [...d.rows, blankEditRow(d)] }));
    // Dòng mới nằm cuối danh sách — cuộn xuống cho thấy.
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const removeExisting = async (row: ExistingEditRow) => {
    if (!detail || saving || deletingId) return;
    setServerError("");
    const name = row.original.variantName || row.original.skuCode;
    const pick = await choice.ask({
      title: `Xóa “${name}”?`,
      message:
        "Xóa hẳn khỏi Tổng kho, không lấy lại được. Phân loại đã có đơn, đang nối gian hàng hoặc còn tồn thì không xóa được.",
      options: [
        { key: "delete", label: "Xóa phân loại", tone: "danger" },
        { key: "keep", label: "Giữ lại" },
      ],
    });
    if (pick !== "delete") return;
    setDeletingId(row.original.id);
    try {
      await deleteProduct(row.original.id);
      deletedCount.current += 1;
      const variants = detail.variants.filter((v) => v.id !== row.original.id);
      if (variants.length === 0) {
        // Xóa dòng cuối cùng = sản phẩm không còn trong kho.
        markProductEdited({ name: detail.productName, oldIds: initialIds.current, message: `Đã xóa “${detail.productName}”` });
        leave();
        return;
      }
      setLoad({ status: "ready", detail: { ...detail, variants } });
      setDraft((d) => (d ? dropEditRow(d, row.key) : d));
    } catch (err) {
      const code = err instanceof ApiError ? (err.body as { code?: string } | null)?.code : undefined;
      const text = err instanceof ApiError ? err.message : "Chưa xóa được — kiểm tra mạng rồi thử lại";
      // Máy chủ chỉ sang "Ngừng kinh doanh" khi phân loại đã dính đơn / nối gian — việc đó app chưa có.
      setServerError(code && code !== "PRODUCT_HAS_STOCK" ? `${text} (Ngừng kinh doanh làm trên máy tính, trang Tổng kho.)` : text);
    } finally {
      setDeletingId(null);
    }
  };

  const save = async () => {
    if (!draft || !detail || saving || deletingId) return;
    hapticTap();
    if (blocker || !dirty) return;
    setSaving(true);
    setServerError("");
    try {
      const payload = buildEditPayload(draft, { allowCost: seesCost });
      const saved = await saveProductGroup(detail.anchorId, payload);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      markProductEdited({
        name: saved.productName,
        oldIds: initialIds.current,
        message: editSavedSummary(saved.productName, payload.added.length),
      });
      leave();
    } catch (err) {
      // Máy chủ trả lý do đích danh (trùng mã trong Tổng kho, trùng tên phân loại…) — giữ màn để sửa tiếp.
      setServerError(err instanceof ApiError ? err.message : "Chưa lưu được — kiểm tra mạng rồi bấm lại");
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView className="flex-1 bg-slate-50 dark:bg-slate-950" behavior="padding" style={{ paddingTop: insets.top + 6 }}>
      <View className="mb-1 flex-row items-center gap-1 px-2">
        <Pressable
          className="h-10 w-10 items-center justify-center rounded-full active:opacity-60"
          onPress={() => void requestLeave()}
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
        >
          <Ionicons name="chevron-back" size={24} color="#64748b" />
        </Pressable>
        <Text className="flex-1 text-lg font-bold text-slate-900 dark:text-slate-100">Sửa sản phẩm</Text>
      </View>

      {!draft || !detail ? (
        <View className="flex-1 items-center justify-center px-8">
          {load.status === "error" ? (
            <>
              <Text className="text-center text-sm text-red-600 dark:text-red-300">{load.message}</Text>
              <Pressable
                className="mt-4 rounded-full bg-slate-200 px-5 py-2.5 active:opacity-70 dark:bg-slate-800"
                onPress={() => {
                  setLoad({ status: "loading" });
                  setLoadTry((n) => n + 1);
                }}
              >
                <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">Thử lại</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator size="large" color="#64748b" />
          )}
        </View>
      ) : (
        <>
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Card className="p-4">
              <Text className={LABEL}>Tên sản phẩm</Text>
              <TextInput
                className={`${INPUT} ${draft.productName.trim() ? BORDER_OK : BORDER_BAD}`}
                value={draft.productName}
                onChangeText={(t) => edit((d) => ({ ...d, productName: t.slice(0, PRODUCT_TITLE_MAX) }))}
                onFocus={onInputFocus}
                multiline
                autoCapitalize="sentences"
                accessibilityLabel="Tên sản phẩm"
              />
              {multi ? <Text className={HINT}>Đổi tên là đổi cho mọi phân loại của sản phẩm này.</Text> : null}
            </Card>

            <Text className="mb-2 mt-5 px-1 text-[13px] font-bold text-slate-700 dark:text-slate-200" style={TABULAR}>
              {multi ? `Phân loại · ${draft.rows.length}` : "Mã SKU"}
            </Text>
            <Card className="px-4">
              {draft.rows.map((row, i) =>
                row.kind === "existing" ? (
                  <ExistingRow
                    key={row.key}
                    row={row}
                    first={i === 0}
                    multi={multi}
                    issues={issues[row.key]}
                    canDelete={access.owner}
                    deleting={deletingId === row.original.id}
                    onPatch={patchRow}
                    onDelete={(r) => void removeExisting(r)}
                    onFocus={onInputFocus}
                  />
                ) : (
                  <NewRow
                    key={row.key}
                    row={row}
                    first={i === 0}
                    issues={issues[row.key]}
                    seesCost={seesCost}
                    onPatch={patchRow}
                    onRemove={(key) => edit((d) => dropEditRow(d, key))}
                    onFocus={onInputFocus}
                  />
                )
              )}
            </Card>

            {canAdd ? (
              <Pressable
                className="mt-3 flex-row items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-400 py-3.5 active:opacity-70 dark:border-slate-600"
                onPress={addRow}
                accessibilityRole="button"
              >
                <Ionicons name="add" size={18} color="#059669" />
                <Text className="text-sm font-bold text-emerald-700 dark:text-emerald-400">Thêm phân loại</Text>
              </Pressable>
            ) : null}

            <Text className="mt-4 px-1 text-center text-[11px] leading-4 text-slate-400 dark:text-slate-400">
              Tồn kho, giá bán và giá vốn của phân loại đang có sửa ở Kho › Tồn kho (chạm vào sản phẩm). Ảnh sản phẩm
              làm trên máy tính, trang Tổng kho.
            </Text>
          </ScrollView>

          <View
            className="border-t border-slate-200 bg-white px-4 pt-3 dark:border-slate-800 dark:bg-slate-900"
            style={{ paddingBottom: 12 + insets.bottom }}
          >
            {serverError ? (
              <Text className="mb-2 text-center text-[13px] font-medium text-red-600 dark:text-red-300">{serverError}</Text>
            ) : dirty && blocker ? (
              <Text className="mb-2 text-center text-[13px] text-slate-500 dark:text-slate-400">{blocker}</Text>
            ) : null}
            <ActionButton
              label="Lưu sản phẩm"
              icon="checkmark-circle-outline"
              onPress={() => void save()}
              disabled={!dirty || blocker !== null || deletingId !== null}
              loading={saving}
            />
          </View>
        </>
      )}
      {choice.overlay}
    </KeyboardAvoidingView>
  );
}

const ROW = "py-3.5";
const ROW_DIVIDER = "border-t border-slate-100 dark:border-slate-800";
const NOTE = "mt-1 text-[11px] font-medium leading-4 text-amber-600 dark:text-amber-400";

/** Phân loại ĐANG CÓ: tên phân loại + mã SKU; dưới cùng là tồn / giá để nhận đúng dòng (không sửa ở đây). */
function ExistingRow({
  row,
  first,
  multi,
  issues,
  canDelete,
  deleting,
  onPatch,
  onDelete,
  onFocus,
}: {
  row: ExistingEditRow;
  first: boolean;
  /** Mẫu từ 2 dòng: phân loại nào cũng phải có tên. Sản phẩm đơn thì ẩn ô tên phân loại. */
  multi: boolean;
  issues?: EditRowIssues;
  canDelete: boolean;
  deleting: boolean;
  onPatch: (key: string, patch: EditRowPatch) => void;
  onDelete: (row: ExistingEditRow) => void;
  onFocus: () => void;
}) {
  const v = row.original;
  return (
    <View className={`${ROW} ${first ? "" : ROW_DIVIDER}`}>
      <View className="flex-row items-start gap-2">
        <View className="min-w-0 flex-1 gap-2">
          {multi || row.variantName ? (
            <TextInput
              className={`${INPUT} ${issues?.variant ? BORDER_BAD : BORDER_OK}`}
              placeholder="Tên phân loại (vd Đen, M)"
              placeholderTextColor="#94a3b8"
              value={row.variantName}
              onChangeText={(t) => onPatch(row.key, { variantName: t.slice(0, VARIANT_NAME_MAX) })}
              onFocus={onFocus}
              accessibilityLabel={`Tên phân loại ${v.skuCode}`}
            />
          ) : null}
          <SkuInput value={row.skuCode} bad={!!issues?.sku} onChange={(t) => onPatch(row.key, { skuCode: t })} onFocus={onFocus} />
        </View>
        {canDelete ? (
          <Pressable
            className="h-11 w-9 items-center justify-center active:opacity-60"
            onPress={() => onDelete(row)}
            disabled={deleting}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Xóa phân loại ${v.variantName || v.skuCode}`}
          >
            {deleting ? <ActivityIndicator size="small" color="#64748b" /> : <Ionicons name="trash-outline" size={18} color="#94a3b8" />}
          </Pressable>
        ) : null}
      </View>
      {issues?.variant ? <Text className={ERROR}>{issues.variant}</Text> : null}
      {issues?.sku ? <Text className={ERROR}>{issues.sku}</Text> : null}
      {issues?.skuNote ? <Text className={NOTE}>{issues.skuNote}</Text> : null}
      <Text className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
        Tồn {groupVN(v.quantityInStock)} · giá bán {groupVN(v.sellingPrice)}
        {v.linkedChannels > 0 ? ` · đang nối ${v.linkedChannels} SKU sàn` : ""}
      </Text>
    </View>
  );
}

/** Phân loại MỚI THÊM: tên, mã SKU, giá bán, giá vốn (người thấy tài chính), tồn ban đầu. */
function NewRow({
  row,
  first,
  issues,
  seesCost,
  onPatch,
  onRemove,
  onFocus,
}: {
  row: NewEditRow;
  first: boolean;
  issues?: EditRowIssues;
  seesCost: boolean;
  onPatch: (key: string, patch: EditRowPatch) => void;
  onRemove: (key: string) => void;
  onFocus: () => void;
}) {
  // Dòng vừa thêm còn trống là CHƯA ĐIỀN, không phải sai: không tô đỏ — dòng trên nút Lưu đã nói còn thiếu gì.
  const variantIssue = row.variantName.trim() ? issues?.variant : undefined;
  const skuIssue = row.skuCode.trim() ? issues?.sku : undefined;
  const money = (field: "price" | "cost" | "stock", label: string, placeholder: string) => (
    <View className="min-w-0 flex-1">
      <Text className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400" numberOfLines={1}>
        {label}
      </Text>
      <TextInput
        className={`${INPUT} px-2 text-center ${field === "stock" && issues?.stock ? BORDER_BAD : BORDER_OK}`}
        style={[TABULAR, { minWidth: 0 }]}
        keyboardType="number-pad"
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        value={row[field] === "" ? "" : groupVN(Number(row[field]))}
        onChangeText={(t) =>
          onPatch(row.key, { [field]: digitsOnly(t, field === "stock" ? PRODUCT_STOCK_DIGITS : PRODUCT_MONEY_DIGITS) })
        }
        onFocus={onFocus}
        accessibilityLabel={`${label} của phân loại mới`}
      />
    </View>
  );
  return (
    <View className={`${ROW} ${first ? "" : ROW_DIVIDER}`}>
      <View className="mb-2 flex-row items-center justify-between">
        <View className="rounded-full bg-emerald-100 px-2.5 py-1 dark:bg-emerald-500/15">
          <Text className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">Phân loại mới</Text>
        </View>
        <Pressable onPress={() => onRemove(row.key)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Bỏ phân loại mới này">
          <Ionicons name="close" size={20} color="#94a3b8" />
        </Pressable>
      </View>
      <View className="gap-2">
        <TextInput
          className={`${INPUT} ${variantIssue ? BORDER_BAD : BORDER_OK}`}
          placeholder="Tên phân loại (vd Đen, M)"
          placeholderTextColor="#94a3b8"
          value={row.variantName}
          onChangeText={(t) => onPatch(row.key, { variantName: t.slice(0, VARIANT_NAME_MAX) })}
          onFocus={onFocus}
          accessibilityLabel="Tên phân loại mới"
        />
        <SkuInput value={row.skuCode} bad={!!skuIssue} onChange={(t) => onPatch(row.key, { skuCode: t })} onFocus={onFocus} />
      </View>
      {variantIssue ? <Text className={ERROR}>{variantIssue}</Text> : null}
      {skuIssue ? <Text className={ERROR}>{skuIssue}</Text> : null}
      {issues?.skuNote ? <Text className={NOTE}>{issues.skuNote}</Text> : null}
      <View className="mt-2.5 flex-row gap-2">
        {money("price", "Giá bán", "0")}
        {seesCost ? money("cost", "Giá vốn", "0") : null}
        {money("stock", "Tồn ban đầu", "0")}
      </View>
      {issues?.stock ? <Text className={ERROR}>{issues.stock}</Text> : null}
    </View>
  );
}

function SkuInput({
  value,
  bad,
  onChange,
  onFocus,
}: {
  value: string;
  bad: boolean;
  onChange: (text: string) => void;
  onFocus: () => void;
}) {
  return (
    <TextInput
      className={`${INPUT} ${bad ? BORDER_BAD : BORDER_OK}`}
      style={TABULAR}
      placeholder="Mã SKU (vd AO-THUN-01)"
      placeholderTextColor="#94a3b8"
      value={value}
      onChangeText={(t) => onChange(cleanSku(t))}
      onFocus={onFocus}
      autoCapitalize="characters"
      autoCorrect={false}
      autoComplete="off"
      accessibilityLabel="Mã SKU"
    />
  );
}
