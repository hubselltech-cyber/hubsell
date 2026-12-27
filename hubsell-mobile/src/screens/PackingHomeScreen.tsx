import React, { useCallback, useState } from "react";
import { Image, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchPackHours } from "@/api/pack-video";
import { useAuth } from "@/auth/AuthContext";
import { OpenHubsellCard } from "@/components/PackingProductSwitch";
import { hapticTap } from "@/lib/haptics";
import {
  canStartPackVideoConsent,
  hasPackVideoNative,
  packVideoGate,
  packVideoRecordCaps,
} from "@/lib/pack-video-access";
import { hoursLabel, outOfHours, parsePackHours, type PackHours } from "@/lib/pack-video-hours";

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * MÀN CHÍNH CỦA TÀI KHOẢN HUBSELL PACKING (26/12/2026, hubsell-packing/docs/LAT-1-THIET-KE.md lát 1E).
 *
 * Tài khoản này chỉ quay video đóng hàng, không có gian → không có Trang chủ / Đơn hàng / Kho. Màn này thay cho cả ba:
 * số giờ quay còn lại + nút vào màn quay (`/pack-video`, cửa đó tự kiểm bản app, cổng máy chủ và quyền).
 * Xem lại / tải video làm trên web — app chưa có danh sách video. App KHÔNG bán giờ quay nên màn này chỉ báo số dư.
 *
 * Màn này KHÔNG nhập thư viện camera (mã JS có thể tới bản app cũ qua cập nhật từ xa) — chỉ hỏi `hasPackVideoNative()`.
 */
export function PackingHomeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [hours, setHours] = useState<PackHours | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const native = hasPackVideoNative();
  const gate = packVideoGate(user);
  const caps = packVideoRecordCaps(user);
  const needConsent = canStartPackVideoConsent(user);
  const isOwner = user?.role === "ADMIN";

  const loadHours = useCallback(async () => {
    try {
      setHours(parsePackHours(await fetchPackHours()));
      setFailed(false);
    } catch {
      setFailed(true); // giữ số đang có; kéo xuống để thử lại
    }
  }, []);

  // Hỏi lại mỗi lần quay về màn này (vừa quay xong vài video thì số giờ đã đổi). Chưa đồng ý / chưa mở thì máy chủ
  // từ chối câu hỏi này → không hỏi.
  useFocusEffect(
    useCallback(() => {
      if (gate === "open") void loadHours();
    }, [gate, loadHours])
  );

  const open = (path: string) => {
    hapticTap();
    router.push(path as Href);
  };

  return (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: 24 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              if (gate !== "open") return;
              setRefreshing(true);
              void loadHours().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        <View className="flex-row items-center gap-3">
          {/* Logo sản phẩm: tệp gốc ở kho hubsell-packing, thư mục logo/ (xuat/icon-512.png chép sang). */}
          <Image
            source={require("@/assets/images/logo-hubsell-packing.png")}
            style={{ width: 44, height: 44, borderRadius: 11 }}
            accessibilityIgnoresInvertColors
          />
          <Text className="flex-1 text-2xl font-bold text-slate-900 dark:text-slate-100">Hubsell Packing</Text>
        </View>
        <Text className="mb-4 mt-2 text-sm text-slate-500 dark:text-slate-400">
          Quay video đóng hàng theo mã vận đơn, giữ làm bằng chứng khi có khiếu nại.
        </Text>

        {gate === "open" ? (
          <View className="mb-4 rounded-2xl bg-white p-4 dark:bg-slate-900" style={{ elevation: 2 }}>
            <Text className="text-xs font-medium text-slate-500 dark:text-slate-400">Giờ quay</Text>
            <Text
              className={`mt-1 text-xl font-bold ${
                outOfHours(hours) ? "text-rose-600 dark:text-rose-400" : "text-slate-900 dark:text-slate-100"
              }`}
            >
              {hours ? hoursLabel(hours) : failed ? "Chưa tải được" : "Đang tải…"}
            </Text>
            {failed ? (
              <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Kiểm tra mạng rồi kéo xuống để tải lại. Vẫn quay được, máy chủ tính giờ khi video tải lên.
              </Text>
            ) : outOfHours(hours) ? (
              <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Hết giờ quay thì app không mở video mới.
              </Text>
            ) : null}
          </View>
        ) : null}

        {!native ? (
          <Notice
            icon="cloud-download-outline"
            title="Bản app này chưa quay video được"
            body="Cập nhật app Hubsell lên bản mới nhất trên App Store / CH Play rồi mở lại."
          />
        ) : needConsent ? (
          <Action
            icon="videocam"
            label="Bật quay video"
            hint="Đọc và đồng ý một lần trước khi quay video đầu tiên"
            onPress={() => open("/pack-video")}
            primary
          />
        ) : gate === "consent" ? (
          <Notice
            icon="lock-closed-outline"
            title="Chủ shop chưa bật quay video"
            body="Nhờ chủ shop đăng nhập và bấm đồng ý một lần, sau đó mở lại app."
          />
        ) : !caps.pack && !caps.unbox ? (
          <Notice
            icon="lock-closed-outline"
            title="Tài khoản chưa quay video được"
            body={
              isOwner
                ? "Tính năng quay video chưa mở cho tài khoản này. Liên hệ Hubsell để được hỗ trợ."
                : "Nhờ chủ shop cấp quyền quay video đóng hàng hoặc quay video khui hàng hoàn."
            }
          />
        ) : (
          <>
            {caps.pack ? (
              <Action
                icon="videocam"
                label="Quay video đóng hàng"
                hint="Đưa tem vận đơn vào khung hình, app tự mở và cắt video theo từng tem"
                onPress={() => open("/pack-video")}
                primary
              />
            ) : null}
            {caps.unbox ? (
              <Action
                icon="cube-outline"
                label="Quay video khui hàng hoàn"
                hint="Quay lúc mở kiện hàng khách trả về"
                onPress={() => open("/pack-video?mode=unbox")}
                primary={!caps.pack}
              />
            ) : null}
          </>
        )}

        <View className="mt-2 flex-row gap-3 rounded-2xl bg-white p-4 dark:bg-slate-900" style={{ elevation: 2 }}>
          <Ionicons name="desktop-outline" size={20} color="#64748b" />
          <Text className="flex-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
            Xem lại, tìm theo mã vận đơn và tải video trên máy tính tại app.hubsell.vn, đăng nhập bằng chính tài khoản
            này.
          </Text>
        </View>

        {/* Lát 2: chủ shop mở thêm Hubsell ngay trên tài khoản này, hoặc gia hạn khi gói Hubsell đã hết hạn. */}
        {isOwner && !user?.staffUsername ? <OpenHubsellCard /> : null}
      </ScrollView>
    </View>
  );
}

function Action({
  icon,
  label,
  hint,
  onPress,
  primary,
}: {
  icon: IconName;
  label: string;
  hint: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      className={`mb-3 flex-row items-center gap-3 rounded-2xl p-4 active:opacity-80 ${
        primary ? "bg-slate-900 dark:bg-slate-100" : "bg-white dark:bg-slate-900"
      }`}
      style={{ elevation: 2 }}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View
        className={`h-11 w-11 items-center justify-center rounded-xl ${
          primary ? "bg-white/10 dark:bg-slate-900/10" : "bg-slate-100 dark:bg-slate-800"
        }`}
      >
        {/* Máy quay đỏ trên nền đen — cùng nết với nút "Quay video" ở tab Đơn hàng của tài khoản Hubsell. */}
        <Ionicons name={icon} size={22} color={primary ? "#ef4444" : "#64748b"} />
      </View>
      <View className="flex-1">
        <Text
          className={`text-base font-semibold ${
            primary ? "text-white dark:text-slate-900" : "text-slate-900 dark:text-slate-100"
          }`}
        >
          {label}
        </Text>
        <Text
          className={`mt-0.5 text-xs ${
            primary ? "text-slate-300 dark:text-slate-600" : "text-slate-500 dark:text-slate-400"
          }`}
        >
          {hint}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color="#94a3b8" />
    </Pressable>
  );
}

function Notice({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <View className="mb-3 flex-row gap-3 rounded-2xl bg-amber-50 p-4 dark:bg-amber-500/10">
      <Ionicons name={icon} size={20} color="#d97706" />
      <View className="flex-1">
        <Text className="text-sm font-semibold text-amber-900 dark:text-amber-200">{title}</Text>
        <Text className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-200/80">{body}</Text>
      </View>
    </View>
  );
}
