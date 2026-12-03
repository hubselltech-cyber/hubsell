"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  CircleCheck,
  HelpCircle,
  History,
  Landmark,
  LayoutGrid,
  Maximize,
  Minimize,
  Printer,
  Rows3,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";

import { DebtCollectDialog } from "@/components/finance/debts/debt-collect-dialog";
import { PosBankDialog } from "@/components/pos/pos-bank-dialog";
import { PosCartLines, PosCartTabs } from "@/components/pos/pos-cart-panel";
import {
  PosDebtConfirmDialog,
  PosDiscardDialog,
  PosOversellDialog,
  PosPriceChangedDialog,
  PosReplayedDialog,
  type PosDebtAsk,
  type PosShortRow,
} from "@/components/pos/pos-confirm-dialogs";
import { PosCustomerBar } from "@/components/pos/pos-customer-bar";
import { PosCustomerDialog } from "@/components/pos/pos-customer-dialog";
import { PosEmptyState } from "@/components/pos/pos-empty-state";
import { POS_CASH_INPUT_ID, POS_DISCOUNT_INPUT_ID, PosPaymentPanel } from "@/components/pos/pos-payment-panel";
import { PosPickDialog, type PosPickTarget } from "@/components/pos/pos-pick-dialog";
import { PosPrintDialog, usePosPrint } from "@/components/pos/pos-print-dialog";
import { PosProductGrid } from "@/components/pos/pos-product-grid";
import { POS_QUICK_RESULTS, PosSearchResults } from "@/components/pos/pos-search-results";
import { PosShortcutsDialog } from "@/components/pos/pos-shortcuts-dialog";
import { PosTransferDialog } from "@/components/pos/pos-transfer-dialog";
import { usePosGroups, usePosSearchTerm } from "@/components/pos/use-pos-groups";
import { posOverlayOpen, usePosScan } from "@/components/pos/use-pos-scan";
import { AccessDenied } from "@/components/shared/access-denied";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import {
  ApiError,
  apiErrorMessage,
  collectPosDebt,
  createPosSale,
  fetchPosContext,
  fetchPosCustomer,
  getStoredUser,
  lookupPosCode,
  type DebtCustomer,
  type PosBank,
  type PosContext,
  type PosGroup,
  type PosPriceChange,
  type PosProduct,
  type PosSale,
  type PosShortLine,
} from "@/lib/api";
import { beep } from "@/lib/beep";
import { formatNumber, formatVND } from "@/lib/format";
import {
  addToCart,
  applyPriceChanges,
  cartPayment,
  cartTotals,
  lineTitle,
  newCartId,
  POS_MAX_LINES,
  removeLine,
  removeUnavailable,
  setCashTendered,
  setCustomer,
  setDiscount,
  setLinePrice,
  setLineQuantity,
  setNote,
  setPayMethod,
  setTransferPart,
  toSaleInput,
  type PosCart,
  type PosCartCustomer,
} from "@/lib/pos-cart";
import {
  activeCart,
  closeCart,
  loadPosCarts,
  loadPosView,
  openNewCart,
  POS_MAX_CARTS,
  posCartsKey,
  savePosCarts,
  savePosView,
  switchCart,
  takePosFlash,
  updateActiveCart,
  type PosCartsState,
  type PosViewMode,
} from "@/lib/pos-held-store";
import { hasNonAsciiCode } from "@/lib/pos-scan";
import { qk } from "@/lib/query-keys";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";
import { posTransferContent } from "@/lib/vietqr";

// ============================================================
// MÀN BÁN TẠI QUẦY — /pos (lát 1b, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 5, 15, 22).
//
// Tệp này RÁP các khối trong components/pos và giữ ba thứ:
//   1. tập giỏ (hóa đơn đang bán + hóa đơn chờ) — mọi thay đổi ghi xuống máy ngay (lib/pos-held-store);
//   2. luồng thanh toán: kiểm sổ tại máy → mã QR (nếu chuyển khoản) → gọi máy chủ → xử lý từng mã lỗi;
//   3. phím tắt + máy quét của cả màn.
// Tính tiền nằm ở lib/pos-cart; máy chủ tính lại và là bên quyết định.
// Lát 1c + 2 (mục 23, 24): dòng KHÁCH của hóa đơn (F4) → trả thiếu thành ghi nợ, thu nợ ngay tại quầy; in phiếu
// thanh toán; nút sang màn Lịch sử.
// ============================================================

type Notice =
  | { kind: "text"; tone: "ok" | "warn" | "error"; text: string }
  | { kind: "sale"; sale: PosSale };

/**
 * BỀ RỘNG HAI CỘT THEO TỈ LỆ MÀN (03/12/2026, anh Trung: "màn hình nhỏ thì cắt bớt cột sản phẩm để có không gian bên
 * phần thanh toán"). Trước đây cột Hóa đơn cố định 27 / 30rem theo mốc màn — màn 1280–1366 lưới hàng vẫn 4–5 cột còn
 * hóa đơn + thanh toán bị ép hẹp. Nay cột Hóa đơn lấy 45 % bề ngang, chặn dưới 27rem (đủ một dòng hàng + ô tiền) và
 * chặn trên 38rem (màn rộng thì phần dư trả về lưới hàng). Lưới tự bớt cột theo chỗ còn lại (auto-fill ở
 * pos-product-grid). Các con số 45 % / 38 % và hai mốc chặn là mức tự chọn sau khi đo 1024 → 1920 (docs mục 25).
 */
const BILL_COLUMN_WIDTH = "lg:w-[clamp(27rem,45%,38rem)]";
/** Chế độ Bán nhanh: cột Thanh toán đứng riêng bên phải bảng hàng — cùng cách tính, tỉ lệ nhỏ hơn vì bảng hàng cần 5 cột. */
const PAY_COLUMN_WIDTH = "lg:w-[clamp(24rem,38%,32rem)]";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** Dấu vân tay của một lượt thanh toán: giỏ đổi bất cứ gì thì các câu đã hỏi (sổ thiếu, đã nhận tiền) phải hỏi lại. */
function paySignature(cart: PosCart): string {
  return JSON.stringify(toSaleInput(cart));
}

export function PosScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ctxQuery = useApiQuery({ queryKey: qk.posContext(), queryFn: fetchPosContext, staleTime: 60_000 });
  const ctx: PosContext | undefined = ctxQuery.data;

  // ---------- 1. TẬP GIỎ ----------
  const [carts, setCarts] = React.useState<PosCartsState | null>(null);
  /** Nguồn chân lý tức thời: hai lượt quét liền nhau không được đọc phải giỏ cũ của lượt vẽ trước. */
  const cartsRef = React.useRef<PosCartsState | null>(null);
  const userIdRef = React.useRef("anon");
  const [saveFailed, setSaveFailed] = React.useState(false);
  const [view, setView] = React.useState<PosViewMode>("grid");

  React.useEffect(() => {
    userIdRef.current = getStoredUser()?.id ?? "anon";
    const loaded = loadPosCarts(storage(), userIdRef.current);
    cartsRef.current = loaded;
    setCarts(loaded);
    setView(loadPosView(storage()));
    // Lời nhắn từ màn khác (vd Lịch sử vừa sao chép một hóa đơn thành giỏ mới).
    try {
      const flashed = takePosFlash(window.sessionStorage);
      if (flashed) setNotice({ kind: "text", tone: flashed.tone, text: flashed.text });
    } catch {
      // sessionStorage bị chặn — bỏ qua lời nhắn
    }
    // Tab khác của cùng tài khoản vừa đổi giỏ (bán xong, thêm món) → theo bản mới nhất, không để hai tab mỗi bên một giỏ.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== posCartsKey(userIdRef.current)) return;
      const next = loadPosCarts(storage(), userIdRef.current);
      cartsRef.current = next;
      setCarts(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const commit = React.useCallback((fn: (state: PosCartsState) => PosCartsState | null) => {
    const current = cartsRef.current;
    if (!current) return;
    const next = fn(current);
    if (!next || next === current) return;
    cartsRef.current = next;
    setCarts(next);
    setSaveFailed(!savePosCarts(storage(), userIdRef.current, next));
  }, []);
  const editCart = React.useCallback((fn: (cart: PosCart) => PosCart) => commit((s) => updateActiveCart(s, fn)), [commit]);

  const cart = carts ? activeCart(carts) : null;
  const totals = React.useMemo(() => (cart ? cartTotals(cart) : null), [cart]);
  const payment = React.useMemo(() => (cart ? cartPayment(cart) : null), [cart]);

  // ---------- TÌM HÀNG ----------
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = React.useState("");
  const [searchFocused, setSearchFocused] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const term = usePosSearchTerm(text);
  const sellable = ctx !== undefined && ctx.hasProducts;
  const groupsView = usePosGroups(term, sellable && carts !== null && (view === "grid" || term !== ""));
  React.useEffect(() => setActiveIndex(-1), [term, view]);

  const focusSearch = React.useCallback((select = false) => {
    const el = searchRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (select) el.select();
  }, []);
  /** Sau một thao tác chuột: máy có bàn phím thì trả con trỏ về ô tìm (máy cảm ứng thì không, kẻo bật bàn phím ảo). */
  const refocusSearch = React.useCallback(() => {
    if (window.matchMedia("(pointer: fine)").matches) window.setTimeout(() => focusSearch(true), 60);
  }, [focusSearch]);

  // ---------- THÔNG BÁO + ĐÁNH DẤU DÒNG ----------
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [flash, setFlash] = React.useState<{ id: string; n: number } | null>(null);
  const [priceAsk, setPriceAsk] = React.useState<{ id: string; n: number } | null>(null);
  const tick = React.useRef(0);

  const [pick, setPick] = React.useState<PosPickTarget | null>(null);
  const [bankOpen, setBankOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [discarding, setDiscarding] = React.useState<PosCart | null>(null);
  const [mobilePane, setMobilePane] = React.useState<"goods" | "bill">("goods");
  const wideScreen = useMediaQuery("(min-width: 1024px)");

  // ---------- 2. THANH TOÁN ----------
  const [submitting, setSubmitting] = React.useState(false);
  /** Lời hứa của lượt gọi máy chủ đang chạy — mã quét tới giữa chừng xếp hàng sau nó, không rơi vào giỏ sắp đóng. */
  const submitRef = React.useRef<Promise<void> | null>(null);
  const [oversell, setOversell] = React.useState<PosShortRow[] | null>(null);
  const [priceChanges, setPriceChanges] = React.useState<PosPriceChange[] | null>(null);
  const [transferOpen, setTransferOpen] = React.useState(false);
  const [replayedSale, setReplayedSale] = React.useState<PosSale | null>(null);
  const [debtAsk, setDebtAsk] = React.useState<PosDebtAsk | null>(null);
  const payFlags = React.useRef({ signature: "", allowOversell: false, debtConfirmed: false, transferConfirmed: false });
  const bank: PosBank | null = ctx?.bank ?? null;

  // ---------- KHÁCH + CÔNG NỢ (lát 2) ----------
  const [customerAsk, setCustomerAsk] = React.useState<{ reason: string | null } | null>(null);
  const [collecting, setCollecting] = React.useState<PosCartCustomer | null>(null);
  const cartCustomer = cart?.customer ?? null;
  // Số nợ trên dòng khách đọc MỚI từ máy chủ (bản trong giỏ chỉ là lúc chọn — hóa đơn chờ có thể nằm cả buổi).
  const customerQuery = useQuery({
    queryKey: qk.posCustomer(cartCustomer?.id ?? ""),
    queryFn: () => fetchPosCustomer(cartCustomer!.id),
    enabled: cartCustomer !== null,
    staleTime: 15_000,
    retry: false,
  });
  const liveCustomer: PosCartCustomer | null = React.useMemo(() => {
    if (!cartCustomer) return null;
    const fresh = customerQuery.data?.customer;
    return fresh && fresh.id === cartCustomer.id
      ? { id: fresh.id, name: fresh.name, phone: fresh.phone, debtBalance: fresh.debtBalance }
      : cartCustomer;
  }, [cartCustomer, customerQuery.data]);
  const liveCustomerRef = React.useRef(liveCustomer);
  React.useEffect(() => {
    liveCustomerRef.current = liveCustomer;
  });

  /** Máy chủ vừa trả số nợ mới của một khách → mọi giỏ đang giữ khách đó và dòng khách cùng theo. */
  const syncCustomer = React.useCallback(
    (c: DebtCustomer) => {
      queryClient.setQueryData(qk.posCustomer(c.id), { customer: c });
      commit((s) => {
        let changed = false;
        const next = s.carts.map((x) => {
          if (x.customer?.id !== c.id) return x;
          if (x.customer.debtBalance === c.debtBalance && x.customer.name === c.name && x.customer.phone === c.phone) return x;
          changed = true;
          return setCustomer(x, c);
        });
        return changed ? { ...s, carts: next } : s;
      });
    },
    [commit, queryClient]
  );

  // ---------- IN PHIẾU (lát 1c) ----------
  const print = usePosPrint(ctx?.store, bank);
  const [printOpen, setPrintOpen] = React.useState(false);
  const autoPrintRef = React.useRef(false);
  React.useEffect(() => {
    autoPrintRef.current = print.prefs.autoPrint;
  });

  const addProduct = React.useCallback(
    (product: PosProduct, fromScanner: boolean) => {
      let full = false;
      editCart((c) => {
        const r = addToCart(c, product);
        if (!r.ok) {
          full = true;
          return c;
        }
        // Giỏ trống nhận món đầu tiên: giờ mở hóa đơn tính từ lúc này (nhãn tab "10:42 · 3 món").
        return c.lines.length === 0 ? { ...r.cart, createdAt: Date.now() } : r.cart;
      });
      if (full) {
        beep.error();
        setNotice({ kind: "text", tone: "error", text: `Hóa đơn đã đủ ${POS_MAX_LINES} dòng — thanh toán rồi mở hóa đơn mới cho các món còn lại.` });
        return;
      }
      tick.current += 1;
      setFlash({ id: product.id, n: tick.current });
      setSelectedId(product.id);
      if (fromScanner) beep.ok();
      if (product.price === 0) {
        // Chưa có giá bán: mở sẵn ô đơn giá của dòng vừa thêm.
        setPriceAsk({ id: product.id, n: tick.current });
        setNotice({ kind: "text", tone: "warn", text: `“${lineTitle(product)}” chưa có giá bán — nhập đơn giá cho hóa đơn này.` });
      } else {
        setNotice(null);
      }
    },
    [editCart]
  );

  const pickGroup = React.useCallback(
    (group: PosGroup) => {
      if (group.product) {
        addProduct(group.product, false);
        if (view === "quick") setText("");
        refocusSearch();
      } else {
        setPick({ kind: "group", key: group.key, name: group.name });
      }
    },
    [addProduct, refocusSearch, view]
  );

  /** Tra đúng một mã. Trả true khi đã xử lý (thêm vào giỏ / mở hộp chọn / đã báo lỗi). */
  const handleCode = React.useCallback(
    async (code: string, fromScanner: boolean): Promise<boolean> => {
      if (!code) return true;
      try {
        if (submitRef.current) await submitRef.current;
        const res = await lookupPosCode(code);
        if (res.matches.length === 1) {
          addProduct(res.matches[0], fromScanner);
          return true;
        }
        if (res.matches.length > 1) {
          if (fromScanner) beep.dup();
          setPick({ kind: "matches", code, products: res.matches });
          return true;
        }
        if (res.inactive > 0) {
          beep.error();
          setNotice({ kind: "text", tone: "error", text: `Sản phẩm mang mã “${code}” đang tắt bán — bật lại ở Tổng kho rồi mới bán được.` });
          return true;
        }
        if (!fromScanner) return false;
        beep.error();
        setNotice({
          kind: "text",
          tone: "error",
          text: hasNonAsciiCode(code)
            ? `Mã vừa quét có dấu tiếng Việt (“${code}”) — tắt bộ gõ tiếng Việt rồi quét lại, hoặc quét mã vạch 13 số.`
            : `Không có sản phẩm nào mang mã “${code}”.`,
        });
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return true;
        }
        beep.error();
        setNotice({ kind: "text", tone: "error", text: apiErrorMessage(err, "Chưa tra được mã, thử lại.") });
        return true;
      }
    },
    [addProduct, router]
  );

  // Mã quét chạy LẦN LƯỢT theo đúng thứ tự bắn (mạng chậm cũng không đảo dòng).
  const scanChain = React.useRef<Promise<unknown>>(Promise.resolve());
  const onScan = React.useCallback(
    (code: string) => {
      scanChain.current = scanChain.current.then(() => handleCode(code, true));
    },
    [handleCode]
  );
  usePosScan({ enabled: sellable && carts !== null, searchRef, onScan });

  async function submitSearch() {
    const code = text.trim();
    if (!code) return;
    const handled = await handleCode(code, false);
    if (handled) {
      // Đúng mã → ô tìm trống cho món kế; (hộp chọn mở thì cũng xóa để lưới về mặc định)
      setText("");
      return;
    }
    // Không có mã nào đúng y như vậy: đang hiện đúng MỘT món khớp thì Enter lấy món đó.
    if (term === code && !groupsView.stale && groupsView.groups.length === 1) pickGroup(groupsView.groups[0]);
  }

  const invalidateStock = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: qk.posGroupsAll() });
    void queryClient.invalidateQueries({ queryKey: qk.posVariantsAll() });
    // Màn Lịch sử (mở ở tab khác hoặc mở ngay sau đây) phải thấy hóa đơn vừa lập.
    void queryClient.invalidateQueries({ queryKey: qk.posSalesAll() });
    void queryClient.invalidateQueries({ queryKey: qk.posSummary() });
    void queryClient.invalidateQueries({ queryKey: qk.posShiftsAll() });
  }, [queryClient]);

  async function submitSale() {
    const current = cartsRef.current ? activeCart(cartsRef.current) : null;
    if (!current || submitRef.current) return;
    if (cartPayment(current).issue !== null) return;
    const input = toSaleInput(current, { allowOversell: payFlags.current.allowOversell });

    const run = (async () => {
      try {
        const { sale, replayed } = await createPosSale(input);
        const sameSale = sale.total === input.expectedTotal && sale.lineCount === input.lines.length;
        if (replayed && !sameSale) {
          // Hóa đơn cũ đã lưu từ lần bấm trước; giỏ hiện tại khác → giữ giỏ, cấp khóa mới để phần còn lại thành hóa đơn khác.
          const freshId = newCartId();
          commit((s) => ({
            carts: s.carts.map((c) => (c.id === current.id ? { ...c, id: freshId } : c)),
            activeId: s.activeId === current.id ? freshId : s.activeId,
          }));
          setReplayedSale(sale);
        } else {
          commit((s) => closeCart(s, current.id));
          setNotice({ kind: "sale", sale });
          setSelectedId(null);
          setText("");
          setMobilePane("goods");
          beep.ok();
          if (autoPrintRef.current) print.printSale(sale);
        }
        invalidateStock();
        if (sale.customerId) {
          // Số nợ của khách vừa đổi — dòng khách của các hóa đơn chờ + hộp chọn khách phải đọc lại.
          void queryClient.invalidateQueries({ queryKey: qk.posCustomer(sale.customerId) });
          void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
        }
      } catch (err) {
        handleSaleError(err);
      }
    })();
    submitRef.current = run;
    setSubmitting(true);
    await run;
    submitRef.current = null;
    setSubmitting(false);
    refocusSearch();
  }

  function handleSaleError(err: unknown) {
    if (!(err instanceof ApiError)) {
      beep.error();
      setNotice({ kind: "text", tone: "error", text: "Có lỗi khi lập hóa đơn. Bấm Thanh toán lại — hệ thống không lập trùng hóa đơn." });
      return;
    }
    if (err.status === 401) {
      // Giỏ đã nằm trong máy — đăng nhập lại là còn nguyên.
      router.replace("/login");
      return;
    }
    const body = err.body ?? {};
    if (err.code === "PRICE_CHANGED" && Array.isArray(body.changes)) {
      setPriceChanges(body.changes as PosPriceChange[]);
      return;
    }
    if (err.code === "INSUFFICIENT_STOCK" && Array.isArray(body.lines)) {
      const lines = body.lines as PosShortLine[];
      // Cập nhật số "sổ còn" trên dòng theo máy chủ để giỏ và hộp nói cùng một số.
      const fresh = new Map(lines.map((l) => [l.productId, l.available]));
      editCart((c) => ({ ...c, lines: c.lines.map((l) => (fresh.has(l.productId) ? { ...l, available: fresh.get(l.productId)! } : l)) }));
      setOversell(lines.map((l) => ({ productId: l.productId, name: l.name, skuCode: l.skuCode, quantity: l.quantity, available: l.available })));
      return;
    }
    beep.error();
    if (err.code === "CUSTOMER_NOT_FOUND") {
      editCart((c) => setCustomer(c, null));
      setNotice({ kind: "text", tone: "error", text: "Khách của hóa đơn này không còn trong danh sách. Hóa đơn CHƯA lập — chọn lại khách (F4) rồi thanh toán." });
      return;
    }
    if (err.code === "PRODUCT_UNAVAILABLE" && Array.isArray(body.products)) {
      const gone = body.products as { productId: string; name: string | null; skuCode: string | null }[];
      editCart((c) => removeUnavailable(c, gone.map((g) => g.productId)));
      const names = gone.map((g) => g.name ?? g.skuCode ?? "một món").slice(0, 3).join(", ");
      setNotice({
        kind: "text",
        tone: "error",
        text: `Đã bỏ khỏi giỏ ${gone.length} món vừa bị xóa hoặc ngừng bán (${names}${gone.length > 3 ? "…" : ""}). Hóa đơn CHƯA lập — kiểm lại tổng tiền rồi thanh toán.`,
      });
      return;
    }
    setNotice({
      kind: "text",
      tone: "error",
      text:
        err.status === 0
          ? "Mất kết nối tới máy chủ — chưa rõ hóa đơn đã lưu hay chưa. Bấm Thanh toán lại: nếu đã lưu, hệ thống nhận ra và không lập trùng."
          : err.message,
    });
  }

  /** Đi tiếp một lượt thanh toán: hỏi những gì chưa hỏi, đủ thì gọi máy chủ. */
  function continuePay() {
    const current = cartsRef.current ? activeCart(cartsRef.current) : null;
    if (!current) return;
    const pay = cartPayment(current);
    if (pay.issue !== null) return;
    const flags = payFlags.current;
    // (1) Kiểm sổ ngay tại máy theo số lúc thêm vào giỏ — hỏi TRƯỚC khi khách chuyển khoản, không phải sau.
    if (!flags.allowOversell) {
      const short = current.lines
        .filter((l) => l.quantity > l.available)
        .map((l) => ({ productId: l.productId, name: lineTitle(l), skuCode: l.skuCode, quantity: l.quantity, available: l.available }));
      if (short.length > 0) {
        setOversell(short);
        return;
      }
    }
    // (2) Trả thiếu (hóa đơn có khách) → hỏi lại một lần trước khi ghi nợ.
    if (pay.debt > 0 && !flags.debtConfirmed) {
      setDebtAsk({
        customerName: current.customer?.name ?? "khách",
        total: pay.total,
        paid: pay.total - pay.debt,
        debt: pay.debt,
        balanceBefore: liveCustomerRef.current?.id === current.customer?.id ? (liveCustomerRef.current?.debtBalance ?? 0) : (current.customer?.debtBalance ?? 0),
      });
      return;
    }
    // (3) Có phần chuyển khoản + quầy đã cài tài khoản → hiện mã QR, chờ thu ngân xác nhận tiền về.
    if (pay.transfer > 0 && bank && !flags.transferConfirmed) {
      setTransferOpen(true);
      return;
    }
    void submitSale();
  }

  function startPay() {
    const current = cartsRef.current ? activeCart(cartsRef.current) : null;
    if (!current || submitRef.current || posOverlayOpen()) return;
    if (cartPayment(current).issue !== null) return;
    const signature = paySignature(current);
    if (payFlags.current.signature !== signature) {
      payFlags.current = { signature, allowOversell: false, debtConfirmed: false, transferConfirmed: false };
    }
    continuePay();
  }

  function chooseCustomer(reason: string | null = null) {
    if (submitRef.current || posOverlayOpen()) return;
    setCustomerAsk({ reason });
  }

  // ---------- 3. PHÍM TẮT ----------
  const keyActions = React.useRef({ startPay, moveSelection, bumpSelected, newInvoice, focusField, chooseCustomer });
  React.useEffect(() => {
    keyActions.current = { startPay, moveSelection, bumpSelected, newInvoice, focusField, chooseCustomer };
  });
  React.useEffect(() => {
    if (!sellable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (posOverlayOpen()) return;
      const a = keyActions.current;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      if (plain && e.key === "F3") {
        e.preventDefault();
        focusSearch(true);
      } else if (plain && e.key === "F2") {
        e.preventDefault();
        a.focusField("cash");
      } else if (plain && e.key === "F4") {
        e.preventDefault();
        a.chooseCustomer();
      } else if (plain && e.key === "F6") {
        e.preventDefault();
        a.focusField("discount");
      } else if (plain && e.key === "F9") {
        e.preventDefault();
        a.startPay();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        a.newInvoice();
      } else if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        a.moveSelection(e.key === "ArrowDown" ? 1 : -1);
      } else if (plain && !isEditableTarget(e.target)) {
        if (e.key === "+") {
          e.preventDefault();
          a.bumpSelected(1);
        } else if (e.key === "-") {
          e.preventDefault();
          a.bumpSelected(-1);
        } else if (e.key === "?") {
          e.preventDefault();
          setShortcutsOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sellable, focusSearch]);

  function focusField(which: "cash" | "discount") {
    const current = cartsRef.current ? activeCart(cartsRef.current) : null;
    if (!current || current.lines.length === 0) return;
    if (which === "cash" && current.payMethod === "TRANSFER") editCart((c) => setPayMethod(c, "CASH"));
    setMobilePane("bill");
    // Chờ lượt vẽ kế (ô tiền mặt vừa hiện ra sau khi đổi phương thức / đổi ngăn).
    window.requestAnimationFrame(() => {
      const el = document.getElementById(which === "cash" ? POS_CASH_INPUT_ID : POS_DISCOUNT_INPUT_ID) as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
  }

  function moveSelection(step: 1 | -1) {
    const lines = cartsRef.current ? activeCart(cartsRef.current).lines : [];
    if (lines.length === 0) return;
    const at = lines.findIndex((l) => l.productId === selectedId);
    const next = at < 0 ? 0 : Math.min(lines.length - 1, Math.max(0, at + step));
    tick.current += 1;
    setSelectedId(lines[next].productId);
    setFlash({ id: lines[next].productId, n: tick.current });
  }

  function bumpSelected(step: 1 | -1) {
    const lines = cartsRef.current ? activeCart(cartsRef.current).lines : [];
    const line = lines.find((l) => l.productId === selectedId) ?? lines[0];
    if (!line) return;
    setSelectedId(line.productId);
    // Phím − dừng ở 1: xóa dòng phải bấm × (không để một phím bấm nhầm làm mất món).
    editCart((c) => setLineQuantity(c, line.productId, line.quantity + step));
  }

  function newInvoice() {
    const current = cartsRef.current;
    if (!current) return;
    const next = openNewCart(current);
    if (!next) {
      setNotice({ kind: "text", tone: "warn", text: `Đang mở ${POS_MAX_CARTS} hóa đơn — thanh toán hoặc bỏ bớt rồi mới mở thêm.` });
      return;
    }
    commit(() => next);
    setSelectedId(null);
    refocusSearch();
  }

  // ---------- TOÀN MÀN HÌNH ----------
  const [fullscreen, setFullscreen] = React.useState(false);
  React.useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  // Vào màn: con trỏ nằm sẵn ở ô tìm (máy có bàn phím).
  const ready = carts !== null && ctx !== undefined;
  React.useEffect(() => {
    if (ready && sellable) refocusSearch();
  }, [ready, sellable, refocusSearch]);

  // ---------- VẼ ----------
  if (ctxQuery.denied) return <AccessDenied />;
  if (!ready || !cart || !totals || !payment) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-sm text-muted-foreground" role="status">
        {ctxQuery.error ?? "Đang mở quầy…"}
      </div>
    );
  }
  if (!sellable) return <PosEmptyState ctx={ctx} onChanged={() => void ctxQuery.refetch()} />;

  const quickOpen = view === "quick" && term !== "" && searchFocused;
  const quickRows = groupsView.groups.slice(0, POS_QUICK_RESULTS);
  const wideLines = view === "quick" && wideScreen;

  const billTabs = (
    <PosCartTabs
      carts={carts.carts}
      activeId={carts.activeId}
      onSwitch={(id) => {
        commit((s) => switchCart(s, id));
        setSelectedId(null);
      }}
      onNew={newInvoice}
      onClose={(c) => (c.lines.length > 0 ? setDiscarding(c) : commit((s) => closeCart(s, c.id)))}
    />
  );
  const billCustomer = (
    <PosCustomerBar
      customer={liveCustomer}
      onChoose={() => chooseCustomer()}
      onCollect={() => liveCustomer && setCollecting(liveCustomer)}
      onClear={() => editCart((c) => setCustomer(c, null))}
    />
  );
  const billLines = (
    <PosCartLines
      cart={cart}
      wide={wideLines}
      selectedId={selectedId}
      flash={flash}
      priceAsk={priceAsk}
      onSelect={setSelectedId}
      onQuantity={(id, q) => editCart((c) => setLineQuantity(c, id, q))}
      onPrice={(id, p) => editCart((c) => setLinePrice(c, id, p))}
      onRemove={(id) => editCart((c) => removeLine(c, id))}
    />
  );
  const billPayment = (
    <PosPaymentPanel
      cart={cart}
      totals={totals}
      payment={payment}
      hasBank={bank !== null}
      isOwner={ctx.isOwner}
      submitting={submitting}
      onDiscount={(d) => editCart((c) => setDiscount(c, d))}
      onMethod={(m) => editCart((c) => setPayMethod(c, m))}
      onCash={(v) => editCart((c) => setCashTendered(c, v))}
      onTransferPart={(v) => editCart((c) => setTransferPart(c, v))}
      onNote={(v) => editCart((c) => setNote(c, v))}
      onPay={startPay}
      onOpenBank={() => setBankOpen(true)}
      onChooseCustomer={() => chooseCustomer("Khách trả chưa đủ — chọn khách để ghi phần còn thiếu vào sổ nợ.")}
    />
  );

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col" inert={submitting} aria-busy={submitting}>
        {/* ===== THANH CÔNG CỤ ===== */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2 md:px-4">
          <div className="relative min-w-0 flex-1 basis-64 lg:max-w-2xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (quickOpen && activeIndex >= 0 && quickRows[activeIndex]) pickGroup(quickRows[activeIndex]);
                  else void submitSearch();
                } else if (e.key === "Escape" && text !== "") {
                  e.preventDefault();
                  setText("");
                } else if (quickOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  const last = quickRows.length - 1;
                  setActiveIndex((i) => (e.key === "ArrowDown" ? Math.min(last, i + 1) : Math.max(-1, i - 1)));
                }
              }}
              placeholder="Quét mã vạch, hoặc gõ tên / mã SKU (F3)"
              aria-label="Tìm hàng"
              autoComplete="off"
              spellCheck={false}
              className="h-10 pl-9 pr-9"
            />
            {text !== "" && (
              <button
                type="button"
                onClick={() => {
                  setText("");
                  focusSearch();
                }}
                aria-label="Xóa ô tìm"
                className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            )}
            {quickOpen && <PosSearchResults view={groupsView} term={term} activeIndex={activeIndex} onHover={setActiveIndex} onPick={pickGroup} />}
          </div>

          {/* Lịch sử đứng NGAY SAU hai chế độ bán, cách một vạch dọc (03/12/2026, anh Trung: "chuyển phần lịch sử sang
              bên vị trí anh khoanh để nhìn cho dễ, tách bạch với hai khối bán nhanh và lưới"). Hai nút chế độ đổi cách
              bày màn này; Lịch sử rời sang màn khác → không nằm chung khối bo, có vạch ngăn + luôn hiện chữ.
              Thanh này KHÔNG hiện tên người bán: tên tài khoản đã có ở góc phải đầu trang (docs mục 30.4). */}
          <div className="flex shrink-0 items-center gap-3">
            <Segmented<PosViewMode>
              ariaLabel="Chế độ màn bán"
              value={view}
              onChange={(next) => {
                setView(next);
                savePosView(storage(), next);
                refocusSearch();
              }}
              items={[
                { key: "grid", label: "Lưới ảnh", icon: <LayoutGrid className="size-4" /> },
                { key: "quick", label: "Bán nhanh", icon: <Rows3 className="size-4" /> },
              ]}
            />
            <span aria-hidden className="h-6 w-px shrink-0 bg-border" />
            <Link
              href="/pos/sales"
              title="Lịch sử hóa đơn · Tổng kết hôm nay"
              className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}
              data-testid="pos-history-link"
            >
              <History className="size-4" />
              Lịch sử
            </Link>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {ctx.isOwner && (
              <Button variant="outline" onClick={() => setBankOpen(true)} title="Tài khoản nhận chuyển khoản (để hiện mã QR cho khách quét)">
                <Landmark className="size-4" />
                <span className="hidden 2xl:inline">Tài khoản nhận tiền</span>
              </Button>
            )}
            <Button variant="outline" size="icon" onClick={() => setPrintOpen(true)} aria-label="Cài đặt in phiếu" title="Cài đặt in phiếu">
              <Printer className="size-4" />
            </Button>
            <Button variant="outline" size="icon" onClick={() => setShortcutsOpen(true)} aria-label="Phím tắt" title="Phím tắt (?)">
              <HelpCircle className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
              title={fullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
              className="hidden md:inline-flex"
            >
              {fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
            </Button>
          </div>

          {/* Màn hẹp ở chế độ Lưới ảnh: lưới và hóa đơn không đứng cạnh nhau được → chuyển qua lại. */}
          {view === "grid" && (
            <Segmented<"goods" | "bill">
              ariaLabel="Phần đang xem"
              value={mobilePane}
              onChange={setMobilePane}
              items={[
                { key: "goods", label: "Chọn hàng" },
                { key: "bill", label: `Hóa đơn (${formatNumber(totals.totalQuantity)})` },
              ]}
              className="flex w-full lg:hidden [&>button]:flex-1 [&>button]:justify-center"
            />
          )}
        </div>

        {/* Dải báo NỔI trên đầu hai cột chứ không chen vào dòng chảy: dải hiện / tắt (tắt ngay khi món kế tiếp vào giỏ)
            mà đẩy lưới thẻ xê dịch 37 px thì cú bấm kế tiếp của thu ngân có thể rơi nhầm thẻ — bán nhầm món. */}
        <div className="relative z-20 h-0 shrink-0">
          <div className="absolute inset-x-0 top-0 shadow-sm">
            {saveFailed && (
              <NoticeStrip tone="warn" onClose={() => setSaveFailed(false)}>
                Trình duyệt không lưu được giỏ xuống máy (ổ đầy hoặc đang ở chế độ ẩn danh) — đừng tải lại trang khi hóa đơn còn dở.
              </NoticeStrip>
            )}
            {notice?.kind === "text" && (
              <NoticeStrip tone={notice.tone} onClose={() => setNotice(null)}>
                {notice.text}
              </NoticeStrip>
            )}
            {notice?.kind === "sale" && (
              <NoticeStrip
                tone="ok"
                onClose={() => setNotice(null)}
                action={
                  <button
                    type="button"
                    onClick={() => print.printSale(notice.sale)}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-white/70 px-2 py-0.5 text-xs font-medium hover:bg-white"
                    data-testid="pos-print-sale"
                  >
                    <Printer className="size-3.5" />
                    In phiếu
                  </button>
                }
              >
                Đã lập hóa đơn <span className="font-mono font-medium">{notice.sale.code}</span> · {formatNumber(notice.sale.totalQuantity)} món ·{" "}
                {formatVND(notice.sale.total)}
                {notice.sale.debtAmount > 0 && (
                  <>
                    {" · "}
                    <span className="font-semibold">
                      Ghi nợ {formatVND(notice.sale.debtAmount)}
                      {notice.sale.customerName ? ` cho ${notice.sale.customerName}` : ""}
                    </span>
                  </>
                )}
                {notice.sale.changeDue > 0 && (
                  <>
                    {" · "}
                    <span className="font-semibold">Tiền thừa trả khách {formatVND(notice.sale.changeDue)}</span>
                  </>
                )}
              </NoticeStrip>
            )}
          </div>
        </div>

        {/* ===== HAI CỘT ===== */}
        {view === "grid" ? (
          <div className="flex min-h-0 flex-1">
            <section aria-label="Chọn hàng" className={cn("min-h-0 min-w-0 flex-1 flex-col", mobilePane === "goods" ? "flex" : "hidden lg:flex")}>
              <PosProductGrid view={groupsView} term={term} onPick={pickGroup} />
            </section>
            <section
              aria-label="Hóa đơn"
              className={cn(
                "min-h-0 w-full shrink-0 flex-col bg-card lg:border-l",
                BILL_COLUMN_WIDTH,
                mobilePane === "bill" ? "flex" : "hidden lg:flex"
              )}
            >
              {billTabs}
              {billCustomer}
              {billLines}
              {billPayment}
            </section>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col bg-card lg:flex-row">
            <section aria-label="Hóa đơn" className="flex min-h-0 min-w-0 flex-1 flex-col">
              {billTabs}
              {billCustomer}
              {billLines}
            </section>
            <section aria-label="Thanh toán" className={cn("shrink-0 lg:border-l lg:[&>div]:border-t-0", PAY_COLUMN_WIDTH)}>
              {billPayment}
            </section>
          </div>
        )}
      </div>

      <PosPickDialog
        target={pick}
        onClose={() => {
          setPick(null);
          refocusSearch();
        }}
        onPick={(product) => {
          addProduct(product, false);
          setPick(null);
          if (view === "quick") setText("");
          refocusSearch();
        }}
      />
      <PosOversellDialog
        rows={oversell}
        submitting={submitting}
        onClose={() => setOversell(null)}
        onConfirm={() => {
          payFlags.current.allowOversell = true;
          setOversell(null);
          continuePay();
        }}
      />
      <PosPriceChangedDialog
        changes={priceChanges}
        submitting={submitting}
        onClose={() => setPriceChanges(null)}
        onAccept={() => {
          if (priceChanges) editCart((c) => applyPriceChanges(c, priceChanges, "accept"));
          setPriceChanges(null);
          setNotice({ kind: "text", tone: "warn", text: "Đã lấy giá mới — kiểm lại số Khách cần trả rồi bấm Thanh toán." });
        }}
        onKeep={() => {
          if (priceChanges) editCart((c) => applyPriceChanges(c, priceChanges, "keep"));
          setPriceChanges(null);
          // Tổng tiền không đổi → các câu đã hỏi (sổ thiếu, đã nhận tiền) còn nguyên giá trị: ký lại rồi gửi luôn.
          const current = cartsRef.current ? activeCart(cartsRef.current) : null;
          if (current) payFlags.current.signature = paySignature(current);
          void submitSale();
        }}
      />
      <PosDebtConfirmDialog
        ask={debtAsk}
        submitting={submitting}
        onClose={() => setDebtAsk(null)}
        onConfirm={() => {
          payFlags.current.debtConfirmed = true;
          setDebtAsk(null);
          continuePay();
        }}
      />
      <PosCustomerDialog
        open={customerAsk !== null}
        current={cartCustomer}
        reason={customerAsk?.reason}
        onClose={() => {
          setCustomerAsk(null);
          refocusSearch();
        }}
        onPick={(c) => {
          editCart((x) => setCustomer(x, c));
          setCustomerAsk(null);
          refocusSearch();
        }}
        onClear={() => {
          editCart((x) => setCustomer(x, null));
          setCustomerAsk(null);
          refocusSearch();
        }}
      />
      <DebtCollectDialog
        target={collecting}
        bank={bank}
        collect={collectPosDebt}
        onClose={() => {
          setCollecting(null);
          refocusSearch();
        }}
        onDone={(result) => {
          syncCustomer(result.customer);
          void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
          void queryClient.invalidateQueries({ queryKey: qk.posSummary() });
          void queryClient.invalidateQueries({ queryKey: qk.posShiftsAll() });
        }}
      />
      <PosPrintDialog
        open={printOpen}
        prefs={print.prefs}
        store={ctx.store}
        isOwner={ctx.isOwner}
        onPrefs={print.updatePrefs}
        onStoreSaved={(next) => queryClient.setQueryData<PosContext>(qk.posContext(), (old) => (old ? { ...old, store: next } : old))}
        onClose={() => setPrintOpen(false)}
      />
      {print.portal}
      <PosTransferDialog
        open={transferOpen}
        bank={bank}
        amount={payment.transfer}
        content={posTransferContent(cart.id)}
        submitting={submitting}
        onClose={() => setTransferOpen(false)}
        onConfirm={() => {
          payFlags.current.transferConfirmed = true;
          setTransferOpen(false);
          void submitSale();
        }}
      />
      <PosDiscardDialog
        quantity={discarding ? cartTotals(discarding).totalQuantity : null}
        onClose={() => setDiscarding(null)}
        onConfirm={() => {
          if (discarding) commit((s) => closeCart(s, discarding.id));
          setDiscarding(null);
          setSelectedId(null);
          refocusSearch();
        }}
      />
      <PosReplayedDialog sale={replayedSale} onClose={() => setReplayedSale(null)} />
      <PosShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {ctx.isOwner && (
        <PosBankDialog
          open={bankOpen}
          bank={bank}
          onClose={() => setBankOpen(false)}
          onSaved={(next) => queryClient.setQueryData<PosContext>(qk.posContext(), (old) => (old ? { ...old, bank: next } : old))}
        />
      )}
    </>
  );
}

const NOTICE_TONE = {
  ok: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", Icon: CircleCheck },
  warn: { box: "border-amber-200 bg-amber-50 text-amber-900", Icon: TriangleAlert },
  error: { box: "border-red-200 bg-red-50 text-red-800", Icon: CircleAlert },
} as const;

/** Dải báo một dòng dưới thanh công cụ — không chắn thao tác, không tự biến mất giữa lúc thu ngân đang đọc. */
function NoticeStrip({
  tone,
  onClose,
  action,
  children,
}: {
  tone: keyof typeof NOTICE_TONE;
  onClose: () => void;
  /** Nút việc-kế-tiếp của dải (vd "In phiếu") — đứng ngoài đoạn chữ, không bị đọc lẫn vào câu báo. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { box, Icon } = NOTICE_TONE[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("flex shrink-0 items-start gap-2.5 border-b px-3 py-2 text-sm md:px-4", box)}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1 break-words">{children}</p>
      {action}
      <button type="button" onClick={onClose} aria-label="Đóng thông báo" className="shrink-0 rounded-md p-0.5 opacity-70 hover:opacity-100">
        <X className="size-4" />
      </button>
    </div>
  );
}
