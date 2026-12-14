import { createContext, useCallback, useContext, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { AUTO_REFRESH_INTERVAL_MS, shouldAutoReload, type AutoRefreshSignal } from "./auto-refresh";

/**
 * Trang của Trang chủ vuốt ngang (Tổng quan / Tài chính / Quảng cáo) có đang là trang HIỆN trên màn không.
 * `app/(admin)/home.tsx` bọc từng trang bằng Provider này; màn không nằm trong trang vuốt nhận mặc định `true`.
 */
export const PagerPageInView = createContext(true);

/**
 * SỐ "TƯƠI" — mở app để cả ngày số không đứng yên (anh Trung 03/10/2026).
 *
 * Gọi lại `reload` (tải NỀN, không spinner) cho màn ĐANG ĐƯỢC NHÌN khi:
 *   · khách quay lại màn (đổi tab rồi về, đóng màn phủ lên trên) — luôn tải;
 *   · app từ nền quay lại màn hình (AppState → "active"), vuốt sang trang này ở Trang chủ, hoặc tới nhịp
 *     `intervalMs` (mặc định 60 giây) — chỉ tải khi lượt tải gần nhất đã cách ≥ 30 giây.
 * Mọi tín hiệu đi qua MỘT cửa `shouldAutoReload` (lib/auto-refresh.ts): màn đang ẩn không tải; ba tín hiệu
 * dồn cùng lúc (app quay lại + nhịp hẹn giờ bị dồn + hộp khóa sinh trắc đóng) chỉ ra MỘT lượt tải.
 * Vì sao đổi (14/12/2026): xem đầu tệp lib/auto-refresh.ts.
 *
 * Lần tải đầu vẫn do màn hình tự gọi lúc dựng — hook lấy lúc dựng làm mốc "vừa tải".
 */
export function useAutoRefresh(reload: () => void, intervalMs = AUTO_REFRESH_INTERVAL_MS) {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  });

  const pageInView = useContext(PagerPageInView);
  const pageRef = useRef(pageInView);
  const focused = useRef(false);
  const mounted = useRef(false);
  const lastLoadAt = useRef(0);
  // Khai báo TRƯỚC các effect bên dưới: lúc dựng = lượt tải đầu của màn → mốc "vừa tải".
  useEffect(() => {
    lastLoadAt.current = Date.now();
  }, []);

  const reloadIfDue = useCallback((signal: AutoRefreshSignal) => {
    const now = Date.now();
    if (
      !shouldAutoReload({
        signal,
        inView: focused.current && pageRef.current,
        appActive: AppState.currentState === "active",
        lastLoadAt: lastLoadAt.current,
        now,
      })
    ) {
      return;
    }
    lastLoadAt.current = now;
    reloadRef.current();
  }, []);

  // Tab chứa màn được mở lại / màn phủ lên trên đóng lại.
  useFocusEffect(
    useCallback(() => {
      // Đặt cờ TRƯỚC khi xin tải: cửa shouldAutoReload chỉ cho qua khi màn đang được nhìn.
      focused.current = true;
      // Lần focus ĐẦU trùng lượt tải lúc dựng màn → bỏ qua, chỉ tải khi quay lại.
      if (mounted.current) reloadIfDue("focus");
      mounted.current = true;
      return () => {
        focused.current = false;
      };
    }, [reloadIfDue])
  );

  // Vuốt sang trang này ở Trang chủ.
  useEffect(() => {
    pageRef.current = pageInView;
    if (pageInView) reloadIfDue("shown");
  }, [pageInView, reloadIfDue]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") reloadIfDue("foreground");
    });
    const timer = setInterval(() => reloadIfDue("tick"), intervalMs);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [intervalMs, reloadIfDue]);
}
