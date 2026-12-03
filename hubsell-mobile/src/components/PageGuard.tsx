import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, View } from "react-native";
import { getItem, setItem } from "@/auth/storage";
import {
  GUARD_SURVIVE_MS,
  describeCrash,
  guardKey,
  guardPlan,
  parseGuardCount,
} from "@/lib/crash-guard";
import { reportClientError } from "@/lib/crash-report";
import { readPreviousTrace, traceEvent, traceStart } from "@/lib/crash-trace";
import { ErrorBoundary, PageErrorCard } from "@/components/ErrorBoundary";

type GuardPage = { key: string; label: string };

// Dấu trên máy là chuyện của LẦN MỞ TRƯỚC → mỗi lần chạy app chỉ đọc (và báo) MỘT lần.
// Trang chủ dựng lại trong cùng lần chạy (đăng xuất → đăng nhập lại) mà đọc lại từ máy thì
// có thể bắt gặp dấu của chính lần chạy này chưa kịp xóa → báo nhầm "app tắt đột ngột" (03/12/2026).
let runRead: Promise<void> | null = null;
const runCounts = new Map<string, number>();

function readOnce(list: readonly GuardPage[]): Promise<void> {
  runRead ??= Promise.all([
    Promise.all(list.map((p) => getItem(guardKey(p.key)).then(parseGuardCount, () => 0))),
    readPreviousTrace(),
  ])
    .then(([values, trace]) => {
      list.forEach((p, i) => runCounts.set(p.key, values[i]));
      const message = describeCrash(
        list.map((p, i) => ({ label: p.label, count: values[i] })),
        trace
      );
      if (message) {
        const error = new Error(message);
        // Ngăn xếp của lỗi tự tạo này chỉ lặp lại câu báo — bỏ, chừa chỗ cho nội dung.
        error.stack = "";
        void reportClientError({
          where: "Trang chủ (app tắt đột ngột)",
          error,
          // Số đếm đổi thì là thông tin mới (thu hẹp được trang gây chết) → báo cáo mới.
          fingerprint: `guard|${values.join("-")}`,
        });
      }
    })
    .catch(() => {});
  return runRead;
}

/**
 * Số đếm "chết khi đang mở" của một nhóm trang (lib/crash-guard.ts), và báo về Hubsell nếu
 * lần mở trước chết giữa chừng. Trả null khi đang đọc từ máy.
 */
export function useCrashCounts(pages: readonly GuardPage[]): Record<string, number> | null {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const pagesRef = useRef(pages);
  useEffect(() => {
    let alive = true;
    const list = pagesRef.current;
    void readOnce(list).then(() => {
      if (!alive) return;
      const next: Record<string, number> = {};
      list.forEach((p) => (next[p.key] = runCounts.get(p.key) ?? 0));
      setCounts(next);
    });
    return () => {
      alive = false;
    };
  }, []);
  return counts;
}

/**
 * BỌC MỘT TRANG: lớp chặn lỗi JS + bộ ngắt vòng lặp văng (xem lib/crash-guard.ts).
 * `crashCount` lấy từ useCrashCounts của màn cha; `active` = khách đang nhìn trang này.
 */
export function PageGuard({
  page,
  label,
  where,
  crashCount,
  active,
  children,
}: {
  page: string;
  label: string;
  where: string;
  crashCount: number;
  active: boolean;
  children: React.ReactNode;
}) {
  const plan = guardPlan(crashCount);
  const [mounted, setMounted] = useState(false);
  const arming = useRef(false);
  const armed = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const disarm = useCallback(
    (why: string) => {
      if (!armed.current) return;
      armed.current = false;
      runCounts.set(page, 0);
      traceEvent(why);
      // Ghi hỏng thì coi như dấu còn đó — lần xóa kế (app lui về nền / gỡ trang) thử lại.
      void setItem(guardKey(page), "0").catch(() => {
        armed.current = true;
      });
    },
    [page]
  );

  // Ghi số đếm XUỐNG MÁY xong mới dựng trang — app có chết ngay sau đó thì dấu đã nằm trên máy.
  const arm = useCallback(async () => {
    if (arming.current) return;
    arming.current = true;
    // App được đánh thức ở nền (tin đẩy) rồi bị hệ điều hành dọn không phải là "văng" → không đếm.
    if (AppState.currentState === "active") {
      try {
        await setItem(guardKey(page), String(crashCount + 1));
        armed.current = true;
        traceStart();
      } catch {
        // không ghi được thì vẫn dựng trang, chỉ mất lớp bảo vệ lần này
      }
      // Trong lúc chờ ghi mà trang đã bị gỡ (phiên hết hạn → về màn đăng nhập) hoặc app đã lui
      // về nền thì không còn ai xóa dấu nữa → xóa ngay, kẻo lần mở sau báo nhầm (03/12/2026).
      if (!alive.current) {
        disarm("trang bị gỡ khi đang ghi dấu → xóa dấu");
        return;
      }
      if (AppState.currentState !== "active") disarm("app rời màn hình khi đang ghi dấu → xóa dấu");
    }
    setMounted(true);
  }, [page, crashCount, disarm]);

  useEffect(() => {
    if (mounted) return;
    if (plan === "mount" || (plan === "lazy" && active)) void arm();
  }, [plan, active, mounted, arm]);

  // Trang sống đủ lâu, app lui về nền, hoặc trang được gỡ bình thường → xóa dấu.
  useEffect(() => {
    if (!mounted) return;
    const timer = setTimeout(() => disarm("trang sống đủ lâu → xóa dấu"), GUARD_SURVIVE_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") disarm(`app rời màn hình (${s}) → xóa dấu`);
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
      disarm("trang được gỡ → xóa dấu");
    };
  }, [mounted, disarm]);

  if (mounted) return <ErrorBoundary where={where}>{children}</ErrorBoundary>;

  if (plan === "blocked") {
    return (
      <PageErrorCard
        title={`Trang ${label} đang tạm đóng`}
        body="Lần trước app tự tắt khi mở trang này. Hubsell đã ghi nhận và đang sửa. Các mục khác của app vẫn dùng bình thường."
        retryLabel="Mở lại trang này"
        onRetry={() => void arm()}
      />
    );
  }

  return (
    <View className="flex-1 items-center bg-slate-50 py-16 dark:bg-slate-950">
      <ActivityIndicator size="large" color="#64748b" />
    </View>
  );
}
