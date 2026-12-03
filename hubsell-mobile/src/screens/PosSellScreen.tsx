import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { createPosSale, fetchPosContext, lookupPosCode } from "@/api/pos";
import { useAuth } from "@/auth/AuthContext";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { PosCartView } from "@/components/pos/PosCartView";
import { PosCustomerView } from "@/components/pos/PosCustomerView";
import { PosDoneView } from "@/components/pos/PosDoneView";
import { PosClearCartSheet, PosOversellSheet, PosPriceChangeSheet, PosTransferSheet } from "@/components/pos/PosPaySheets";
import { PosMatchSheet, PosVariantSheet } from "@/components/pos/PosPickSheets";
import { PosProductPicker } from "@/components/pos/PosProductPicker";
import { PosScanPane, type PosScanResult } from "@/components/pos/PosScanPane";
import { vibrateScan } from "@/components/ScanFlash";
import { groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { isNetworkFailure } from "@/lib/pack-scan-feedback";
import {
  addToCart,
  applyPriceChanges,
  applyStock,
  cartPayment,
  cartTotals,
  oversoldLines,
  paySignature,
  removeLine,
  removeUnavailable,
  setCashTendered,
  setCustomer,
  setDiscount,
  setLinePrice,
  setLineQuantity,
  setNote,
  setPayMethod,
  setTransferPaid,
  toSaleInput,
  type AddResult,
} from "@/lib/pos-cart";
import { posCartStore, usePosCart } from "@/lib/pos-cart-store";
import { posCanFrom } from "@/lib/pos-sales";
import { flashOfAdded, flashOfScanIssue, payLabelOf, saleFailureOf, sellBlockOf } from "@/lib/pos-sell";
import { playScanSound } from "@/lib/scan-sounds";
import { posTransferContent } from "@/lib/vietqr";
import { TABULAR } from "@/theme/tokens";
import type { PosContext, PosGroup, PosPriceChange, PosProduct, PosSale, PosShortLine } from "@/types/pos";

type View_ = "pick" | "cart" | "customer";

/** Những câu đã hỏi trong lượt thanh toán đang dở — gắn với chữ ký giỏ, giỏ đổi là hỏi lại. */
interface PayFlags {
  signature: string;
  allowOversell: boolean;
  transferConfirmed: boolean;
}
const NO_FLAGS: PayFlags = { signature: "", allowOversell: false, transferConfirmed: false };

/**
 * iOS không mở được một hộp trượt trong lúc hộp trước còn đang trượt xuống → việc "đóng hộp này, mở hộp kia" phải
 * chờ một nhịp. Mức tự chọn, dài hơn thời lượng trượt của Modal.
 */
const SHEET_SWAP_MS = Platform.OS === "ios" ? 380 : 0;

const FULL_TEXT = "Giỏ đã đủ 200 dòng — thanh toán rồi lập hóa đơn mới cho các món còn lại.";

/**
 * MÀN BÁN TẠI QUẦY trên app (lát B1, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 33) — lập hóa đơn quầy
 * ngay trên điện thoại: chọn hàng (tìm tên / mã, hoặc quét mã vạch bằng camera) → giỏ → thu Tiền mặt / Chuyển
 * khoản → hóa đơn lập ở máy chủ → gửi / in phiếu.
 *
 * Bốn chỗ đứng: "pick" (chọn hàng, có thanh giỏ nổi ở đáy), "cart" (giỏ + thanh toán), "customer" (chọn / thêm
 * khách — lát B2), và màn "Đã lập hóa đơn".
 * Màn quét camera phủ lên trên khi mở. Giỏ nằm ở lib/pos-cart-store.ts (ngoài màn) nên lỡ rời màn không mất giỏ,
 * và KHÓA CHỐNG TRÙNG của giỏ theo suốt mọi lượt bấm Thanh toán: mất mạng giữa chừng, bấm lại không sinh hóa đơn
 * thứ hai (máy chủ trả lại hóa đơn đã lập).
 *
 * Tiền, giá, tồn do MÁY CHỦ quyết: app gửi tổng mình tính, máy chủ tính lại và từ chối khi lệch (giá vừa đổi, sổ
 * không đủ, món vừa ngừng bán) — mỗi ca một hộp hỏi / câu báo, cùng lời với web. Thứ tự hỏi của một lượt thanh
 * toán: sổ không đủ → (chuyển khoản) xác nhận tiền về → lập hóa đơn.
 *
 * Lát B2 (mục 34) thêm: khách + bán nợ (hóa đơn có khách trả thiếu → phần thiếu ghi nợ, nút Thanh toán nói rõ số
 * nợ), giảm giá, sửa đơn giá (theo `can.editPrice`), ghi chú. Hủy hóa đơn nằm ở hộp chi tiết hóa đơn của sảnh.
 * Chưa có trên app: trả hàng, ca, thu nợ (vẫn trên web).
 */
export function PosSellScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const cart = usePosCart();
  const totals = cartTotals(cart);
  const pay = cartPayment(cart);

  const [ctx, setCtx] = useState<PosContext | null>(null);
  const [ctxError, setCtxError] = useState("");
  const [view, setView] = useState<View_>("pick");
  const [scanOpen, setScanOpen] = useState(false);
  const [done, setDone] = useState<{ sale: PosSale; replayed: boolean; differs: boolean } | null>(null);

  const [variantGroup, setVariantGroup] = useState<PosGroup | null>(null);
  const [matches, setMatches] = useState<{ code: string; products: PosProduct[] } | null>(null);
  const [oversell, setOversell] = useState<PosShortLine[] | null>(null);
  const [priceChanges, setPriceChanges] = useState<PosPriceChange[] | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [notice, setNotice] = useState<{ tone: "warn" | "danger"; text: string } | null>(null);
  const [pickNotice, setPickNotice] = useState("");
  const flags = useRef<PayFlags>(NO_FLAGS);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Giỏ gắn với người đang đăng nhập: tài khoản khác vào là giỏ mới.
  const userId = user?.id ?? "";
  useEffect(() => {
    if (userId) posCartStore.claim(userId);
  }, [userId]);

  const loadContext = useCallback(
    () =>
      fetchPosContext().then(
        (res) => {
          setCtx(res);
          setCtxError("");
        },
        (err: unknown) =>
          setCtxError(
            err instanceof ApiError && err.status !== 0 ? err.message : "Chưa mở được Bán tại quầy — kiểm tra mạng rồi thử lại"
          )
      ),
    []
  );
  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(admin)/warehouse?tab=pos");
  }, [router]);

  /** Nút quay lại (mũi tên + phím Back của Android): lùi từng chỗ đứng, hết thì rời màn. */
  const stepBack = (): boolean => {
    if (submittingRef.current) return true; // đang lập hóa đơn: không cho rời màn
    if (scanOpen) {
      setScanOpen(false);
      return true;
    }
    if (!done && view === "customer") {
      setView("cart");
      return true;
    }
    if (!done && view === "cart") {
      setView("pick");
      return true;
    }
    return false;
  };
  // Phím Back của Android: đăng ký MỘT lần mỗi lượt màn được nhìn, luôn gọi bản `stepBack` mới nhất.
  const stepBackRef = useRef(stepBack);
  useEffect(() => {
    stepBackRef.current = stepBack;
  });
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => stepBackRef.current());
      return () => sub.remove();
    }, [])
  );

  // ───────── Thêm hàng ─────────

  const add = (product: PosProduct): AddResult => {
    const res = addToCart(posCartStore.get(), product, 1);
    if (res.ok) posCartStore.edit(() => res.cart);
    return res;
  };

  /** Thêm bằng cách BẤM (danh sách, hộp phân loại, hộp chọn món): rung nhẹ, giỏ đầy thì nói. */
  const addByTap = (product: PosProduct): boolean => {
    const res = add(product);
    if (res.ok) {
      hapticSelect();
      setPickNotice("");
      setNotice(null);
      return true;
    }
    vibrateScan("error");
    setPickNotice(FULL_TEXT);
    return false;
  };

  /** Tra ĐÚNG một mã (camera quét / gõ tay / máy quét cầm tay) rồi thêm vào giỏ. Không ném lỗi. */
  const handleCode = async (code: string): Promise<PosScanResult> => {
    try {
      const res = await lookupPosCode(code);
      if (res.matches.length === 1) {
        const product = res.matches[0];
        const added = add(product);
        if (!added.ok) {
          setPickNotice(FULL_TEXT);
          return { kind: "flash", flash: flashOfScanIssue(code, "FULL"), productId: null };
        }
        setNotice(null);
        return { kind: "flash", flash: flashOfAdded(product, added.quantity), productId: product.id };
      }
      if (res.matches.length > 1) {
        setMatches({ code, products: res.matches });
        return { kind: "choose" };
      }
      return { kind: "flash", flash: flashOfScanIssue(code, res.inactive > 0 ? "INACTIVE" : "NOT_FOUND"), productId: null };
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (isNetworkFailure(status)) {
        return { kind: "flash", flash: flashOfScanIssue(code, "NETWORK"), productId: null, network: true };
      }
      const message = err instanceof ApiError ? err.message : "";
      return { kind: "flash", flash: flashOfScanIssue(code, "ERROR", message), productId: null };
    }
  };

  /** Ô tìm bấm phím Tìm: trúng đúng một món thì vào giỏ (true → ô tìm tự xóa). */
  const submitSearchCode = async (code: string): Promise<boolean> => {
    const res = await handleCode(code);
    if (res.kind === "flash" && res.productId) {
      hapticSelect();
      setPickNotice("");
      return true;
    }
    return false;
  };

  // ───────── Thanh toán ─────────

  const handleFailure = (err: unknown) => {
    const failure =
      err instanceof ApiError
        ? saleFailureOf(err.status, err.body, err.message)
        : saleFailureOf(0, null, "");
    // Hộp chuyển khoản / hộp "Vẫn bán" đang mở thì đóng trước rồi mới mở hộp kế.
    const hadSheet = transferOpen || oversell !== null;
    setTransferOpen(false);
    setOversell(null);
    const after = (fn: () => void) => {
      if (hadSheet && SHEET_SWAP_MS > 0) setTimeout(() => alive.current && fn(), SHEET_SWAP_MS);
      else fn();
    };
    if (failure.kind === "SIGNED_OUT") return; // lớp gọi API đã đưa về màn đăng nhập; giỏ vẫn nằm trong máy
    if (failure.kind === "PRICE_CHANGED") {
      after(() => setPriceChanges(failure.changes));
      return;
    }
    if (failure.kind === "INSUFFICIENT_STOCK") {
      // Chép số "sổ còn" của máy chủ lên dòng để giỏ và hộp nói cùng một số.
      posCartStore.edit((c) => applyStock(c, failure.lines));
      flags.current = { ...flags.current, allowOversell: false };
      after(() => setOversell(failure.lines));
      return;
    }
    playScanSound("error");
    vibrateScan("error");
    if (failure.kind === "CUSTOMER_GONE") {
      posCartStore.edit((c) => setCustomer(c, null));
      setNotice({ tone: "danger", text: failure.text });
      return;
    }
    if (failure.kind === "PRODUCT_UNAVAILABLE") {
      posCartStore.edit((c) => removeUnavailable(c, failure.products.map((p) => p.productId)));
      setNotice({ tone: "danger", text: failure.text });
      return;
    }
    setNotice({ tone: failure.unsure ? "warn" : "danger", text: failure.text });
  };

  const submitSale = async () => {
    if (submittingRef.current) return;
    const current = posCartStore.get();
    if (cartPayment(current).issue !== null) return;
    submittingRef.current = true;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await createPosSale(toSaleInput(current, { allowOversell: flags.current.allowOversell }));
      if (!alive.current) return;
      playScanSound("success");
      vibrateScan("success");
      setTransferOpen(false);
      setOversell(null);
      // Máy chủ trả lại hóa đơn ĐÃ LƯU của khóa giỏ này (lượt bấm trước tới nơi nhưng câu trả lời rơi mất). Nếu giỏ đã
      // bị sửa sau lượt đó thì hóa đơn đã lưu KHÁC giỏ đang thấy → phải nói rõ, không để người bán tưởng đã tính đủ.
      const sent = cartTotals(current);
      const differs =
        res.replayed &&
        (res.sale.total !== sent.total ||
          res.sale.totalQuantity !== sent.totalQuantity ||
          res.sale.debtAmount !== cartPayment(current).debt ||
          (res.sale.customerId ?? null) !== (current.customer?.id ?? null));
      setDone({ sale: res.sale, replayed: res.replayed, differs });
      // Hóa đơn đã nằm ở máy chủ → giỏ mới, khóa chống trùng mới.
      posCartStore.reset();
      flags.current = NO_FLAGS;
      setView("pick");
    } catch (err) {
      if (alive.current) handleFailure(err);
    } finally {
      submittingRef.current = false;
      if (alive.current) setSubmitting(false);
    }
  };

  /** Đi tiếp một lượt thanh toán: hỏi những gì chưa hỏi, đủ thì gọi máy chủ. */
  const continuePay = () => {
    const current = posCartStore.get();
    const view_ = cartPayment(current);
    if (view_.issue !== null) return;
    const f = flags.current;
    // (1) Kiểm sổ ngay tại máy theo số lúc thêm vào giỏ — hỏi TRƯỚC khi khách chuyển khoản, không phải sau.
    if (!f.allowOversell) {
      const short = oversoldLines(current);
      if (short.length > 0) {
        setOversell(short);
        return;
      }
    }
    // (2) Chuyển khoản → hiện mã QR (nếu quầy đã cài tài khoản), chờ người bán xác nhận tiền về.
    if (view_.transfer > 0 && !f.transferConfirmed) {
      setTransferOpen(true);
      return;
    }
    void submitSale();
  };

  const startPay = () => {
    if (submittingRef.current) return;
    const current = posCartStore.get();
    if (cartPayment(current).issue !== null) return;
    hapticTap();
    const signature = paySignature(current);
    if (flags.current.signature !== signature) flags.current = { signature, allowOversell: false, transferConfirmed: false };
    continuePay();
  };

  const confirmOversell = () => {
    flags.current = { ...flags.current, signature: paySignature(posCartStore.get()), allowOversell: true };
    const willAskTransfer = cartPayment(posCartStore.get()).transfer > 0 && !flags.current.transferConfirmed;
    if (willAskTransfer) {
      setOversell(null);
      if (SHEET_SWAP_MS > 0) setTimeout(() => alive.current && continuePay(), SHEET_SWAP_MS);
      else continuePay();
      return;
    }
    // Không còn gì để hỏi: giữ hộp mở (khóa) trong lúc lập hóa đơn, xong thì tự đóng.
    continuePay();
  };

  const confirmTransfer = () => {
    flags.current = { ...flags.current, transferConfirmed: true };
    continuePay();
  };

  const choosePrice = (mode: "accept" | "keep") => {
    if (!priceChanges) return;
    hapticSelect();
    posCartStore.edit((c) => applyPriceChanges(c, priceChanges, mode));
    setPriceChanges(null);
    setNotice({
      tone: "warn",
      text:
        mode === "accept"
          ? "Đã lấy giá mới. Hóa đơn CHƯA lập — kiểm lại tổng tiền rồi bấm Thanh toán."
          : "Đã giữ giá cũ cho các món đó. Hóa đơn CHƯA lập — bấm Thanh toán để lập.",
    });
  };

  // ───────── Vẽ ─────────

  const can = ctx ? posCanFrom(ctx) : null;
  const block = ctx && can ? sellBlockOf(ctx, can.sell) : null;
  const store = ctx?.store ?? { name: null, address: null, phone: null };
  const barPad = Math.max(insets.bottom, 10);
  const title = done
    ? "Bán tại quầy"
    : view === "customer"
      ? "Chọn khách"
      : view === "cart"
        ? `Giỏ hàng (${groupVN(totals.totalQuantity)})`
        : "Bán hàng";

  const payLabel = payLabelOf(pay, submitting);
  const payDisabled = submitting || pay.issue !== null;

  return (
    <KeyboardAvoidingView className="flex-1 bg-slate-50 dark:bg-slate-950" behavior="padding">
      <View className="flex-1" style={{ paddingTop: insets.top + 6 }}>
        <View className="mb-1 flex-row items-center gap-1 px-2">
          <Pressable
            className="h-10 w-10 items-center justify-center rounded-full active:opacity-60"
            onPress={() => {
              if (!stepBack()) goBack();
            }}
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
          >
            <Ionicons name="chevron-back" size={24} color="#64748b" />
          </Pressable>
          <Text className="min-w-0 flex-1 text-lg font-bold text-slate-900 dark:text-slate-100" numberOfLines={1}>
            {title}
          </Text>
          {ctx?.cashierName && !done ? (
            <Text className="max-w-[40%] pr-3 text-[11px] text-slate-400 dark:text-slate-500" numberOfLines={1}>
              {ctx.cashierName}
            </Text>
          ) : null}
        </View>

        {!ctx || !can ? (
          ctxError ? (
            <View className="px-4">
              <Card className="items-center p-6">
                <Text className="text-center text-sm text-amber-700 dark:text-amber-300">{ctxError}</Text>
                <Pressable
                  className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
                  onPress={() => void loadContext()}
                  accessibilityRole="button"
                >
                  <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
                </Pressable>
              </Card>
            </View>
          ) : (
            <View className="items-center py-16">
              <ActivityIndicator size="large" color="#64748b" />
            </View>
          )
        ) : done ? (
          <PosDoneView
            sale={done.sale}
            store={store}
            replayed={done.replayed}
            differs={done.differs}
            bottomPad={24 + insets.bottom}
            onNew={() => {
              hapticTap();
              setDone(null);
              setNotice(null);
            }}
            onBackToLobby={goBack}
          />
        ) : block ? (
          <View className="px-4">
            <Card className="items-center px-5 py-8">
              <Ionicons name="storefront-outline" size={30} color="#94a3b8" />
              <Text className="mt-2 text-center text-sm leading-5 text-slate-600 dark:text-slate-300">{block}</Text>
            </Card>
          </View>
        ) : view === "pick" ? (
          <>
            {pickNotice ? (
              <View className="px-4">
                <Notice tone="warn" text={pickNotice} />
              </View>
            ) : null}
            <PosProductPicker
              cart={cart}
              bottomPad={96 + insets.bottom}
              onPickGroup={(g) => {
                if (g.product) addByTap(g.product);
                else {
                  hapticTap();
                  setVariantGroup(g);
                }
              }}
              onSubmitCode={submitSearchCode}
              onOpenScan={() => {
                hapticTap();
                // Ô tìm còn giữ con trỏ thì bàn phím che dải đáy của màn quét — đóng trước khi mở (PosScanPane tự đóng lần nữa).
                Keyboard.dismiss();
                setScanOpen(true);
              }}
            />
            {/* THANH GIỎ nổi ở đáy: số món + tổng tiền, bấm để sang giỏ thu tiền. */}
            <View
              className="absolute inset-x-0 bottom-0 border-t border-slate-200 bg-white px-4 pt-2.5 dark:border-slate-800 dark:bg-slate-900"
              style={{ paddingBottom: barPad }}
            >
              <Pressable
                className={`flex-row items-center justify-between gap-3 rounded-2xl px-4 py-3.5 ${
                  totals.lineCount === 0 ? "bg-slate-100 dark:bg-slate-800" : "bg-emerald-600 active:opacity-85 dark:bg-emerald-500"
                }`}
                onPress={() => {
                  hapticTap();
                  setView("cart");
                }}
                disabled={totals.lineCount === 0}
                accessibilityRole="button"
                accessibilityState={{ disabled: totals.lineCount === 0 }}
                accessibilityLabel={
                  totals.lineCount === 0
                    ? "Giỏ trống"
                    : `Xem giỏ: ${groupVN(totals.totalQuantity)} món, ${groupVN(totals.total)} đồng`
                }
              >
                <View className="flex-row items-center gap-2">
                  <Ionicons name="cart-outline" size={19} color={totals.lineCount === 0 ? "#94a3b8" : "#ffffff"} />
                  <Text
                    className={`text-sm font-bold ${totals.lineCount === 0 ? "text-slate-400 dark:text-slate-500" : "text-white"}`}
                    style={TABULAR}
                  >
                    {totals.lineCount === 0 ? "Giỏ trống" : `${groupVN(totals.totalQuantity)} món`}
                  </Text>
                </View>
                {totals.lineCount === 0 ? (
                  <Text className="min-w-0 shrink text-xs text-slate-400 dark:text-slate-500" numberOfLines={1}>
                    Bấm sản phẩm hoặc quét mã
                  </Text>
                ) : (
                  <View className="min-w-0 shrink flex-row items-center gap-1">
                    <Text
                      className="min-w-0 shrink text-base font-bold text-white"
                      style={TABULAR}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                    >
                      {groupVN(totals.total)} ₫
                    </Text>
                    <Ionicons name="chevron-forward" size={17} color="#ffffff" />
                  </View>
                )}
              </Pressable>
            </View>
          </>
        ) : view === "customer" ? (
          <PosCustomerView
            selected={cart.customer}
            bottomPad={24 + insets.bottom}
            onPick={(c) => {
              posCartStore.edit((cur) => setCustomer(cur, { id: c.id, name: c.name, phone: c.phone, debtBalance: c.debtBalance }));
              setNotice(null);
              setView("cart");
            }}
            onClear={() => {
              posCartStore.edit((cur) => setCustomer(cur, null));
              setView("cart");
            }}
          />
        ) : totals.lineCount === 0 ? (
          <View className="px-4">
            {notice ? <Notice tone={notice.tone} text={notice.text} /> : null}
            <Card className="items-center px-5 py-8">
              <Ionicons name="cart-outline" size={30} color="#94a3b8" />
              <Text className="mt-2 text-center text-sm text-slate-600 dark:text-slate-300">Giỏ đang trống</Text>
              <Pressable
                className="mt-3 rounded-xl bg-emerald-500 px-5 py-2.5 active:opacity-80"
                onPress={() => setView("pick")}
                accessibilityRole="button"
              >
                <Text className="text-sm font-bold text-white">Chọn hàng</Text>
              </Pressable>
            </Card>
          </View>
        ) : (
          <>
            <PosCartView
              cart={cart}
              hasBank={Boolean(ctx.bank)}
              notice={notice}
              bottomPad={104 + insets.bottom}
              canEditPrice={can.editPrice}
              onPrice={(id, p) => posCartStore.edit((c) => setLinePrice(c, id, p))}
              onTransferPaid={(t) => posCartStore.edit((c) => setTransferPaid(c, t))}
              onDiscount={(d) => posCartStore.edit((c) => setDiscount(c, d))}
              onNote={(n) => posCartStore.edit((c) => setNote(c, n))}
              onOpenCustomer={() => setView("customer")}
              onClearCustomer={() => posCartStore.edit((c) => setCustomer(c, null))}
              onQuantity={(id, q) => posCartStore.edit((c) => setLineQuantity(c, id, q))}
              onRemove={(id) => posCartStore.edit((c) => removeLine(c, id))}
              onPayMethod={(m) => {
                hapticSelect();
                posCartStore.edit((c) => setPayMethod(c, m));
              }}
              onCash={(cash) => posCartStore.edit((c) => setCashTendered(c, cash))}
              onClear={() => setClearOpen(true)}
              onAddMore={() => setView("pick")}
            />
            <View
              className="absolute inset-x-0 bottom-0 border-t border-slate-200 bg-white px-4 pt-2.5 dark:border-slate-800 dark:bg-slate-900"
              style={{ paddingBottom: barPad }}
            >
              <Pressable
                className={`flex-row items-center justify-center gap-2 rounded-2xl px-4 py-4 ${
                  payDisabled ? "bg-slate-200 dark:bg-slate-800" : "bg-emerald-600 active:opacity-85 dark:bg-emerald-500"
                }`}
                onPress={startPay}
                disabled={payDisabled}
                accessibilityRole="button"
                accessibilityState={{ disabled: payDisabled, busy: submitting }}
              >
                {submitting ? <ActivityIndicator size="small" color="#64748b" /> : null}
                <Text
                  className={`min-w-0 shrink text-base font-bold ${
                    payDisabled ? "text-slate-500 dark:text-slate-400" : "text-white"
                  }`}
                  style={TABULAR}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {payLabel}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </View>

      {scanOpen && ctx && !block && !done ? (
        <PosScanPane
          count={totals.totalQuantity}
          total={totals.total}
          paused={matches !== null}
          onCode={handleCode}
          onClose={() => setScanOpen(false)}
          onDone={() => {
            setScanOpen(false);
            setView("cart");
          }}
        />
      ) : null}

      <PosVariantSheet group={variantGroup} cart={cart} onAdd={addByTap} onClose={() => setVariantGroup(null)} />
      <PosMatchSheet
        matches={matches?.products ?? null}
        code={matches?.code ?? ""}
        cart={cart}
        onAdd={(p) => {
          if (addByTap(p)) playScanSound("success");
          setMatches(null);
        }}
        onClose={() => setMatches(null)}
      />
      <PosOversellSheet lines={oversell} busy={submitting} onConfirm={confirmOversell} onClose={() => setOversell(null)} />
      <PosPriceChangeSheet changes={priceChanges} onChoose={choosePrice} onClose={() => setPriceChanges(null)} />
      <PosTransferSheet
        open={transferOpen}
        bank={ctx?.bank ?? null}
        amount={pay.transfer}
        debtNote={
          pay.debt > 0 && cart.customer ? `Còn ${groupVN(pay.debt)} ₫ ghi nợ cho ${cart.customer.name}` : undefined
        }
        content={posTransferContent(cart.id)}
        busy={submitting}
        canSetBank={can?.settings ?? false}
        onConfirm={confirmTransfer}
        onClose={() => setTransferOpen(false)}
      />
      <PosClearCartSheet
        open={clearOpen}
        lineCount={totals.lineCount}
        onConfirm={() => {
          hapticTap();
          posCartStore.reset();
          flags.current = NO_FLAGS;
          setNotice(null);
          setClearOpen(false);
          setView("pick");
        }}
        onClose={() => setClearOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}
