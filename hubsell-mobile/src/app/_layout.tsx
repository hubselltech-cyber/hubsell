import "../global.css";
import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "@/auth/AuthContext";
import { BiometricGate } from "@/auth/BiometricGate";
import { PlanProvider } from "@/plan/PlanContext";
import { NotificationsProvider } from "@/notifications/NotificationsContext";
import { ThemeProvider } from "@/theme/ThemeContext";
import { PackVideoQueueResume } from "@/components/PackVideoQueueResume";
import { hasPackVideoNative } from "@/lib/pack-video-access";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { installGlobalErrorHandler } from "@/lib/crash-report";

// Lỗi JS lọt ngoài mọi lớp chặn: báo về Hubsell và giữ app sống thay vì tắt app (02/12/2026).
installGlobalErrorHandler();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          {/* Video đóng hàng: gửi tiếp các video còn trong hàng chờ trên máy — thẻ rỗng. Chỉ bản app có phần gốc
              camera quay video mới có gì để gửi (bản cũ nhận mã này qua cập nhật từ xa thì bỏ qua). */}
          {hasPackVideoNative() ? <PackVideoQueueResume /> : null}
          <PlanProvider>
          {/* Chuông + push: ở gốc vì màn Thông báo / Cài đặt nằm ngoài nhóm (admin);
              tự im khi chưa đăng nhập hoặc không phải chủ shop. */}
          <NotificationsProvider>
          <BiometricGate>
            {/* style auto: chữ status bar tự đảo theo scheme sáng/tối */}
            <StatusBar style="auto" />
            {/* Lớp chặn lỗi cuối cùng: màn nào hỏng lúc vẽ thì hiện ô báo + Thử lại, không tắt app. */}
            <ErrorBoundary where="toàn app (lúc vẽ màn)" fullScreen>
            <Stack screenOptions={{ headerShown: false }}>
              {/* Trợ lý Hubsell — trượt lên dạng modal từ orb nổi ở Trang chủ */}
              <Stack.Screen name="assistant" options={{ presentation: "modal" }} />
            </Stack>
            </ErrorBoundary>
          </BiometricGate>
          </NotificationsProvider>
          </PlanProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
