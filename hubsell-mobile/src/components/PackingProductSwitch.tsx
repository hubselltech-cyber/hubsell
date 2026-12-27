import React, { useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { openHubsell, switchToPackingOnly } from "@/api/subscription";
import { useAuth } from "@/auth/AuthContext";
import { hapticTap } from "@/lib/haptics";
import { PACKING_HOME_PATH, PACKING_SIGNUP_CONSENT, hubsellStateOf } from "@/lib/packing";

/**
 * ĐỔI SẢN PHẨM CỦA TÀI KHOẢN trong app (Hubsell Packing lát 2, 27/12/2026; kho hubsell-packing docs/LAT-2-THIET-KE.md).
 * Web: frontend/src/components/packing/product-switch.tsx. Máy chủ quyết hết (POST /api/subscription/*); app chỉ hỏi lại
 * một lần trước khi gửi rồi nạp lại tài khoản để thanh tab đổi theo.
 *
 * ⚠️ Chữ ở đây hiện trong app iOS: KHÔNG nhắc "dùng thử", "miễn phí", "tặng", "gói", "giá" (cùng điều kiện của màn Đăng
 * ký — Apple 3.1.1). Việc mua / gia hạn Hubsell trên iOS đi qua màn Gói dịch vụ (App Store) sẵn có.
 */

const WEB_APP_URL = "https://app.hubsell.vn";

/** Thẻ ở cuối màn Quay video của tài khoản giao diện gọn. Chỉ chủ shop thấy (người gọi lọc). */
export function OpenHubsellCard() {
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const expired = hubsellStateOf(user) === "expired";

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await openHubsell();
      // Nạp lại tài khoản: cờ giao diện đổi → thanh tab đầy đủ; về Trang chủ để thấy màn chọn nơi bán.
      await refreshUser();
      router.replace("/(admin)/home" as Href);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Chưa mở được, thử lại sau");
      setBusy(false);
    }
  };

  if (expired) {
    // Gói Hubsell hết hạn: phần bán hàng tạm khóa, quay video vẫn chạy. iOS gia hạn ở màn sẵn có; Android làm trên web.
    return (
      <View className="mt-3 rounded-2xl bg-amber-50 p-4 dark:bg-amber-950">
        <Text className="text-sm font-semibold text-amber-900 dark:text-amber-100">Phần bán hàng đa sàn đang tạm khóa</Text>
        <Text className="mt-1 text-xs leading-5 text-amber-900 dark:text-amber-200">
          Đơn hàng, kho, quảng cáo mở lại sau khi gia hạn Hubsell. Bạn vẫn quay video đóng hàng bằng số giờ còn lại.
        </Text>
        <Pressable
          className="mt-3 items-center rounded-xl bg-slate-900 py-3 active:opacity-80 dark:bg-slate-700"
          onPress={() => {
            hapticTap();
            if (Platform.OS === "ios") router.push("/plan" as Href);
            else void Linking.openURL(`${WEB_APP_URL}/settings/plan`);
          }}
          accessibilityRole="button"
        >
          <Text className="text-sm font-semibold text-white">Gia hạn Hubsell</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="mt-3 rounded-2xl bg-white p-4 dark:bg-slate-900" style={{ elevation: 2 }}>
      <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cần quản lý bán hàng trên sàn?</Text>
      <Text className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
        Mở Hubsell ngay trên tài khoản này để có đơn hàng, kho, tài chính, quảng cáo trên Shopee, TikTok Shop, Lazada. Video đã quay và số giờ quay giữ
        nguyên.
      </Text>
      {error ? <Text className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</Text> : null}
      {asking ? (
        <View className="mt-3 flex-row gap-2">
          <Pressable
            className="flex-1 items-center rounded-xl border border-slate-200 py-3 active:opacity-70 dark:border-slate-700"
            onPress={() => !busy && setAsking(false)}
            accessibilityRole="button"
          >
            <Text className="text-sm font-medium text-slate-700 dark:text-slate-200">Để sau</Text>
          </Pressable>
          <Pressable
            className="flex-1 items-center rounded-xl bg-slate-900 py-3 active:opacity-80 dark:bg-slate-700"
            onPress={confirm}
            disabled={busy}
            accessibilityRole="button"
            testID="open-hubsell-confirm"
          >
            {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-sm font-semibold text-white">Xác nhận mở</Text>}
          </Pressable>
        </View>
      ) : (
        <Pressable
          className="mt-3 items-center rounded-xl border border-slate-200 py-3 active:opacity-70 dark:border-slate-700"
          onPress={() => {
            hapticTap();
            setAsking(true);
          }}
          accessibilityRole="button"
          testID="open-hubsell"
        >
          <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">Mở Hubsell</Text>
        </Pressable>
      )}
    </View>
  );
}

/** "Tôi chỉ cần quay video đóng hàng" ở màn chọn nơi bán của chủ shop mới (đăng ký nhầm cửa). */
export function SwitchToPackingLink() {
  const { refreshUser } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const confirm = async () => {
    if (busy || !agreed) return;
    setBusy(true);
    setError("");
    try {
      await switchToPackingOnly();
      await refreshUser();
      router.replace(PACKING_HOME_PATH as Href);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Chưa chuyển được, thử lại sau");
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Pressable
        className="mt-3 flex-row items-center justify-center gap-1.5 active:opacity-70"
        onPress={() => setOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        testID="switch-to-packing"
      >
        <Ionicons name="videocam-outline" size={16} color="#64748b" />
        <Text className="text-sm text-slate-500 underline dark:text-slate-400">Tôi chỉ cần quay video đóng hàng</Text>
      </Pressable>
    );
  }
  return (
    <View className="mt-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">Chuyển sang tài khoản chỉ quay video</Text>
      <Text className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
        Tài khoản chỉ còn phần quay video đóng hàng, không cần nối gian hàng. Khi cần quản lý bán hàng trên sàn, bạn mở lại Hubsell ngay trên tài khoản
        này.
      </Text>
      <Pressable
        className="mt-3 flex-row items-start gap-2.5 active:opacity-80"
        onPress={() => setAgreed((a) => !a)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agreed }}
        hitSlop={6}
      >
        <Ionicons name={agreed ? "checkbox" : "square-outline"} size={22} color={agreed ? "#059669" : "#94a3b8"} style={{ marginTop: -2 }} />
        <Text className="flex-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{PACKING_SIGNUP_CONSENT}</Text>
      </Pressable>
      {error ? <Text className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</Text> : null}
      <View className="mt-3 flex-row gap-2">
        <Pressable
          className="flex-1 items-center rounded-xl border border-slate-200 py-3 active:opacity-70 dark:border-slate-700"
          onPress={() => !busy && setOpen(false)}
          accessibilityRole="button"
        >
          <Text className="text-sm font-medium text-slate-700 dark:text-slate-200">Thôi</Text>
        </Pressable>
        <Pressable
          className={`flex-1 items-center rounded-xl py-3 active:opacity-80 ${agreed ? "bg-slate-900 dark:bg-slate-700" : "bg-slate-300 dark:bg-slate-800"}`}
          onPress={confirm}
          disabled={busy || !agreed}
          accessibilityRole="button"
          testID="switch-to-packing-confirm"
        >
          {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-sm font-semibold text-white">Chuyển</Text>}
        </Pressable>
      </View>
    </View>
  );
}
