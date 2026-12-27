import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { setOnPlanLocked } from "@/api/client";
import { fetchMyPlan } from "@/api/subscription";
import { useAuth } from "@/auth/AuthContext";
import type { MyPlanResponse } from "@/types/api";
import { createInFlightGate } from "@/lib/auto-refresh";
import { hubsellStateOf, isPackingOnly } from "@/lib/packing";

/**
 * TRẠNG THÁI GÓI dùng chung toàn app (08/10) — một nguồn cho dải nhắc gia hạn
 * ở Trang chủ, dòng gói ở Tài khoản và thẻ khóa của các màn tầng nâng cao;
 * cùng vai với qk.mySubscription (React Query) trên web.
 *
 * Khối BỊ ĐỘNG: lỗi mạng / 403 thì giữ dữ liệu cũ hoặc null — không bao giờ
 * kéo cả app sang màn lỗi. Tải lại khi: đăng nhập, app quay lại foreground,
 * mỗi 5 phút, và NGAY khi có API trả 403 PLAN_LOCKED (client.ts bắn tín hiệu).
 */
const REFRESH_MS = 5 * 60 * 1000;

interface PlanContextValue {
  plan: MyPlanResponse | null;
  /** Tải lại ngay (sau khi khách bấm "Đã gia hạn, tải lại"). */
  refresh: () => Promise<void>;
}

const PlanContext = createContext<PlanContextValue | null>(null);

export function PlanProvider({ children }: { children: React.ReactNode }) {
  const { status, user } = useAuth();
  // Tài khoản Hubsell Packing (27/12/2026, lát S3 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): gói không có kỳ hạn,
  // không có trần đơn, app cũng giấu mục Gói dịch vụ → không có gì để nhắc hay khóa. KHÔNG hỏi gói, kể cả lần đầu.
  // Tài khoản chỉ quay video không có gói Hubsell để hỏi. Tài khoản Hubsell HẾT HẠN (cũng giao diện gọn, lát 2) thì vẫn
  // hỏi: màn Gói dịch vụ cần số liệu để gia hạn.
  const packingOnly = isPackingOnly(user) && hubsellStateOf(user) !== "expired";
  const [plan, setPlan] = useState<MyPlanResponse | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const my = ++seq.current;
    try {
      const res = await fetchMyPlan();
      if (my === seq.current) setPlan(res);
    } catch {
      // giữ bản cũ — dải nhắc có thể trễ một nhịp, không được che màn
    }
  }, []);

  useEffect(() => {
    if (status !== "signedIn" || packingOnly) {
      seq.current++; // lượt tải đang bay của phiên cũ không được ghi vào phiên mới
      return;
    }
    // Tải lần đầu khi vừa đăng nhập — cùng mẫu load("first") của các màn (baseline lint).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    // App quay lại màn hình + nhịp hẹn giờ bị dồn lúc nằm nền nổ cùng lúc (14/12/2026): lượt tải nền CÒN ĐANG
    // CHẠY thì không bắn thêm. Không chặn theo thời gian — khách vừa trả tiền gói ở trình duyệt rồi quay lại
    // phải thấy gói mới ngay. Lượt gọi refresh() trực tiếp (mua trong app, 403 PLAN_LOCKED) không qua đây.
    const gate = createInFlightGate();
    const background = () => {
      gate.run(() => refresh());
    };
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") background();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === "active") background();
    }, REFRESH_MS);
    setOnPlanLocked(() => void refresh());
    return () => {
      sub.remove();
      clearInterval(timer);
      setOnPlanLocked(null);
    };
  }, [status, packingOnly, refresh]);

  // Đăng xuất → coi như chưa có gói (không setState trong effect — react-compiler).
  // Tài khoản Hubsell Packing không hỏi gói: bản còn sót của phiên trước (nếu có) cũng không được lộ ra.
  const visible = status === "signedIn" && !packingOnly ? plan : null;
  const value = useMemo(() => ({ plan: visible, refresh }), [visible, refresh]);
  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

export function usePlan(): PlanContextValue {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error("usePlan phải nằm trong <PlanProvider>");
  return ctx;
}
