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
import { ErrorBoundary, PageErrorCard } from "@/components/ErrorBoundary";

/**
 * Đọc số đếm "chết khi đang mở" của một nhóm trang (lib/crash-guard.ts) MỘT lần khi
 * màn dựng, và báo về Hubsell nếu lần mở trước chết giữa chừng. Trả null khi đang đọc.
 */
export function useCrashCounts(pages: readonly { key: string; label: string }[]): Record<string, number> | null {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const pagesRef = useRef(pages);
  useEffect(() => {
    let alive = true;
    const list = pagesRef.current;
    Promise.all(list.map((p) => getItem(guardKey(p.key)).then(parseGuardCount, () => 0)))
      .then((values) => {
        if (!alive) return;
        const next: Record<string, number> = {};
        list.forEach((p, i) => (next[p.key] = values[i]));
        setCounts(next);
        const message = describeCrash(list.map((p, i) => ({ label: p.label, count: values[i] })));
        if (message) {
          void reportClientError({
            where: "Trang chủ (app tắt đột ngột)",
            error: new Error(message),
            // Số đếm đổi thì là thông tin mới (thu hẹp được trang gây chết) → báo cáo mới.
            fingerprint: `guard|${values.join("-")}`,
          });
        }
      })
      .catch(() => {
        if (alive) setCounts({});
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

  const disarm = useCallback(() => {
    if (!armed.current) return;
    armed.current = false;
    void setItem(guardKey(page), "0").catch(() => {});
  }, [page]);

  // Ghi số đếm XUỐNG MÁY xong mới dựng trang — app có chết ngay sau đó thì dấu đã nằm trên máy.
  const arm = useCallback(async () => {
    if (arming.current) return;
    arming.current = true;
    // App được đánh thức ở nền (tin đẩy) rồi bị hệ điều hành dọn không phải là "văng" → không đếm.
    if (AppState.currentState === "active") {
      try {
        await setItem(guardKey(page), String(crashCount + 1));
        armed.current = true;
      } catch {
        // không ghi được thì vẫn dựng trang, chỉ mất lớp bảo vệ lần này
      }
    }
    setMounted(true);
  }, [page, crashCount]);

  useEffect(() => {
    if (mounted) return;
    if (plan === "mount" || (plan === "lazy" && active)) void arm();
  }, [plan, active, mounted, arm]);

  // Trang sống đủ lâu, app lui về nền, hoặc trang được gỡ bình thường → xóa dấu.
  useEffect(() => {
    if (!mounted) return;
    const timer = setTimeout(disarm, GUARD_SURVIVE_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") disarm();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
      disarm();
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
