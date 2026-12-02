import React from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { reportClientError } from "@/lib/crash-report";

/**
 * Ô BÁO "TRANG NÀY ĐANG GẶP LỖI" — dùng chung cho lớp chặn lỗi (bên dưới) và bộ ngắt
 * vòng lặp văng (PageGuard). Lời cho khách: nói điều họ làm được, không nói kỹ thuật.
 */
export function PageErrorCard({
  title = "Trang này đang gặp lỗi",
  body = "Hubsell đã ghi nhận và sẽ sửa sớm. Các mục khác của app vẫn dùng bình thường.",
  retryLabel = "Thử lại",
  onRetry,
  fullScreen,
}: {
  title?: string;
  body?: string;
  retryLabel?: string;
  onRetry: () => void;
  fullScreen?: boolean;
}) {
  return (
    <View
      className={`items-center justify-center bg-slate-50 px-6 dark:bg-slate-950 ${fullScreen ? "flex-1" : "flex-1 py-16"}`}
    >
      <View className="w-full max-w-[360px] items-center rounded-3xl bg-white p-6 dark:bg-slate-900">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-500/15">
          <Ionicons name="construct" size={22} color="#d97706" />
        </View>
        <Text className="mt-4 text-center text-base font-bold text-slate-900 dark:text-slate-100">{title}</Text>
        <Text className="mt-1.5 text-center text-[13px] leading-5 text-slate-500 dark:text-slate-400">{body}</Text>
        <Pressable
          className="mt-5 h-12 w-full items-center justify-center rounded-2xl bg-emerald-600 active:opacity-85"
          onPress={onRetry}
          accessibilityRole="button"
        >
          <Text className="text-[15px] font-bold text-white">{retryLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

interface Props {
  /** Tên chỗ này trong báo cáo lỗi gửi về Hubsell: "Trang chủ · Tài chính". */
  where: string;
  /** true = phủ cả màn (lớp chặn ở gốc app). */
  fullScreen?: boolean;
  /** Thứ hiện thay khi hỏng, cho mảnh nhỏ không đáng một ô báo (chuông, dải nhắc) — null = ẩn hẳn. */
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

interface State {
  failed: boolean;
  /** Tăng mỗi lần bấm Thử lại → dựng lại cây con từ đầu (state hỏng không sống sót). */
  attempt: number;
}

/**
 * LỚP CHẶN LỖI (02/12/2026). Trước đó app không có lớp nào: một dòng dữ liệu lạ làm
 * hỏng một thẻ là React gỡ cả cây, bản phát hành tắt app ngay — khách chỉ thấy app
 * "tự thoát" và không có câu lỗi nào về tới Hubsell. Nay lỗi lúc vẽ dừng ở ô báo của
 * đúng trang đó, các trang khác vẫn chạy, và câu lỗi tự gửi về HQ (lib/crash-report).
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    void reportClientError({
      where: this.props.where,
      error,
      componentStack: info.componentStack ?? undefined,
    });
  }

  private retry = () => {
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };

  render() {
    if (this.state.failed) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      return <PageErrorCard onRetry={this.retry} fullScreen={this.props.fullScreen} />;
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}
