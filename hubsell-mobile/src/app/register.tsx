import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/auth/AuthContext";
import { homePathFor } from "@/lib/permissions";
import { ApiError } from "@/api/client";
import { useKeyboardScroll } from "@/lib/useKeyboardScroll";
import {
  PACKING_SIGNUP_CONSENT,
  SIGNUP_PRODUCTS,
  signupProductCopy,
  signupProductFromParam,
  type SignupProduct,
} from "@/lib/packing";

const TERMS_URL = "https://hubsell.vn/terms";
const PRIVACY_URL = "https://hubsell.vn/privacy";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INPUT_CLS =
  "rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";
const LABEL_CLS = "mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300";

/**
 * MÀN ĐĂNG KÝ TRONG APP (bản 1.3.1, anh Trung chốt 18/10: "Thêm cả màn đăng ký
 * nữa. Salework được thì mình cũng được"). Đảo quyết định 08/10 (gỡ sau khi
 * Apple từ chối 3.1.1 lần 2): khi đó luồng đăng ký dẫn tới dùng thử / mua gói
 * ngoài IAP; từ 10/10 iOS mua gói qua App Store (màn /plan) nên tài khoản mới
 * có đường mua hợp lệ trong app.
 *
 * Điều kiện giữ để không bị bắt lại (docs DANG-NHAP-GOOGLE-APPLE mục 12.4):
 * chỉ Họ tên / Email / Mật khẩu (+ nhập lại) + ô tick Điều khoản — KHÔNG chữ
 * "dùng thử", "miễn phí", "gói", "giá". Gọi POST /api/auth/register sẵn có
 * (client="app" → bằng chứng đồng ý nguồn register_app), nhận token → vào app
 * như đăng nhập. Chủ shop mới chưa có gian → thẻ "Chưa có gian hàng nào" ở
 * Trang chủ dẫn sang app.hubsell.vn/channels.
 *
 * 27/12/2026 — BƯỚC CHỌN SẢN PHẨM trước form (lib/packing.ts): "Quản lý bán hàng đa sàn" (tài khoản Hubsell như cũ) hoặc
 * "Chỉ quay video đóng hàng" (tài khoản Hubsell Packing: gửi product="packing", vào thẳng giao diện gọn). Mở bằng
 * /register?product=packing thì bỏ qua bước chọn. Chữ của bước chọn cũng giữ điều kiện trên (không gói / giá / tặng).
 * Các ô đã gõ được giữ khi khách bấm "Đổi" để chọn lại.
 */
const PRODUCT_LOGO: Record<SignupProduct, number> = {
  hubsell: require("@/assets/images/logo-hubsell.png"),
  packing: require("@/assets/images/logo-hubsell-packing.png"),
};

/**
 * Logo sản phẩm trong khung vuông bo góc. Hai tệp ảnh KHÁC kiểu: logo Packing tràn kín khung (hình chiếm 79 % bề ngang),
 * logo Hubsell là dấu H trên nền trắng có lề (dấu chỉ chiếm 68 %). Đặt cùng cỡ khung thì dấu H trông nhỏ hẳn → phóng ảnh
 * Hubsell 1,16 lần rồi cắt theo khung (68 % × 1,16 ≈ 79 %) cho hai hình nặng ngang nhau. Số đo lấy từ chính hai tệp ảnh;
 * đổi tệp logo thì đo lại.
 */
const LOGO_ZOOM: Record<SignupProduct, number> = { hubsell: 1.16, packing: 1 };

function ProductLogo({ product, size }: { product: SignupProduct; size: number }) {
  const inner = Math.round(size * LOGO_ZOOM[product]);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        backgroundColor: "#ffffff",
        // Nền trắng của logo Hubsell cần viền mảnh để không lẫn vào thẻ trắng; logo Packing đã có nền xanh.
        borderWidth: product === "hubsell" ? 1 : 0,
        borderColor: "#e2e8f0",
      }}
    >
      <Image
        source={PRODUCT_LOGO[product]}
        style={{ width: inner, height: inner, flexShrink: 0 }}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

export default function RegisterScreen() {
  const { signUp } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ product?: string | string[] }>();
  // null = chưa chọn → hiện bước chọn. Tham số đường dẫn chỉ đặt giá trị BAN ĐẦU.
  const [product, setProduct] = useState<SignupProduct | null>(() => signupProductFromParam(params.product));
  // Khách đã đi qua bước chọn chưa. Tới bằng đường dẫn chọn sẵn sản phẩm thì chưa: nút lùi đưa về Đăng nhập; đã bấm
  // "Đổi" một lần thì bước chọn là bước trước đó, nút lùi đưa về nó.
  const [sawChoice, setSawChoice] = useState(() => signupProductFromParam(params.product) === null);
  const insets = useSafeAreaInsets();
  const { scrollRef, onInputFocus } = useKeyboardScroll();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (busy) return;
    setError("");
    if (fullName.trim().length < 2) {
      setError("Nhập họ tên của bạn");
      return;
    }
    if (!EMAIL_RE.test(email.trim())) {
      setError("Email không hợp lệ");
      return;
    }
    // Cùng ngưỡng với backend /register (6) — đổi mật khẩu sau đòi 8.
    if (password.length < 6) {
      setError("Mật khẩu cần ít nhất 6 ký tự");
      return;
    }
    if (password !== confirm) {
      setError("Mật khẩu nhập lại không khớp");
      return;
    }
    if (!agreed) {
      setError("Bạn cần đồng ý Điều khoản dịch vụ và Chính sách bảo mật");
      return;
    }
    setBusy(true);
    try {
      const user = await signUp({ fullName, email, password, product: product ?? "hubsell" });
      router.replace(homePathFor(user) as Href);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Có lỗi xảy ra, thử lại sau");
    } finally {
      setBusy(false);
    }
  };

  const goLogin = () => (router.canGoBack() ? router.back() : router.replace("/login"));
  // Ô đồng ý của hai sản phẩm KHÁC CHỮ (Packing thêm câu về video): quay về bước chọn là bỏ tick, để khách không bao giờ
  // mang một dấu tick của câu ngắn sang câu dài. Họ tên / email / mật khẩu thì giữ.
  const backToChoice = () => {
    setError("");
    setAgreed(false);
    setSawChoice(true);
    setProduct(null);
  };
  const chooseProduct = (next: SignupProduct) => {
    setError("");
    setAgreed(false);
    setProduct(next);
  };

  /** Nút lùi ở đầu màn: đang ở form (sau bước chọn) → về bước chọn; còn lại → về Đăng nhập. */
  const atForm = product !== null && sawChoice;
  const goBack = () => {
    if (busy) return;
    if (atForm) backToChoice();
    else goLogin();
  };

  return (
    <KeyboardAvoidingView className="flex-1 bg-slate-50 dark:bg-slate-950" behavior="padding">
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          padding: 24,
          paddingTop: insets.top + 12,
          paddingBottom: insets.bottom + 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="mb-6 flex-row items-center gap-2">
          <Pressable
            className="h-10 w-10 items-center justify-center rounded-full active:opacity-70"
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel={atForm ? "Quay lại bước chọn" : "Quay lại đăng nhập"}
            hitSlop={8}
          >
            <Ionicons name="chevron-back" size={24} color="#64748b" />
          </Pressable>
          {/* flex-1: dòng phụ của Packing dài, phải xuống dòng trong khung chứ không đẩy tràn mép phải. */}
          <View className="flex-1">
            <Text className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              Tạo tài khoản
            </Text>
            <Text className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {product ? signupProductCopy(product).formSubtitle : "Bạn cần Hubsell để làm gì?"}
            </Text>
          </View>
        </View>

        {product === null ? (
          <View className="gap-3">
            {SIGNUP_PRODUCTS.map((item) => (
              <Pressable
                key={item.key}
                className="flex-row items-center rounded-2xl border border-slate-200 bg-white p-4 active:opacity-80 dark:border-slate-700 dark:bg-slate-900"
                // Khoảng cách logo — chữ — mũi tên đặt thẳng bằng style. 27/12 dùng lớp gap-3.5 (lớp chưa từng có trong app)
                // thì bản web ở máy đo ra gap = 0, chữ dính sát logo; chưa rõ trên máy thật có bị không nên không dựa vào nó.
                style={{ gap: 14 }}
                onPress={() => chooseProduct(item.key)}
                accessibilityRole="button"
                accessibilityLabel={`${item.title}. ${item.description}`}
                testID={`signup-product-${item.key}`}
              >
                <ProductLogo product={item.key} size={48} />
                <View className="flex-1">
                  <Text className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </Text>
                  <Text className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                    {item.description}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#94a3b8" />
              </Pressable>
            ))}
          </View>
        ) : (
        <View
          className="rounded-2xl bg-white p-5 dark:bg-slate-900"
          style={{
            shadowColor: "#0f172a",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 3,
          }}
        >
          {/* Sản phẩm đã chọn + lối chọn lại. Các ô đã gõ giữ nguyên khi đổi. */}
          <View className="mb-4 flex-row items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
            <ProductLogo product={product} size={32} />
            <Text className="flex-1 text-sm font-medium text-slate-900 dark:text-slate-100">
              {signupProductCopy(product).title}
            </Text>
            <Pressable
              className="active:opacity-70"
              onPress={() => {
                if (!busy) backToChoice();
              }}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Chọn lại sản phẩm"
              testID="signup-product-change"
            >
              <Text className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">Đổi</Text>
            </Pressable>
          </View>

          <Text className={LABEL_CLS}>Họ tên</Text>
          <TextInput
            className={`mb-3 ${INPUT_CLS}`}
            placeholder="Nguyễn Văn A"
            placeholderTextColor="#94a3b8"
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            value={fullName}
            onChangeText={setFullName}
            onFocus={onInputFocus}
          />

          <Text className={LABEL_CLS}>Email</Text>
          <TextInput
            className={`mb-3 ${INPUT_CLS}`}
            placeholder="ban@example.com"
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
            value={email}
            onChangeText={setEmail}
            onFocus={onInputFocus}
          />

          <Text className={LABEL_CLS}>Mật khẩu</Text>
          <View className="mb-3 flex-row items-center rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950">
            <TextInput
              className="flex-1 px-3.5 py-3 text-sm text-slate-900 dark:text-slate-100"
              placeholder="Ít nhất 6 ký tự"
              placeholderTextColor="#94a3b8"
              secureTextEntry={!showPassword}
              autoComplete="new-password"
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              onFocus={onInputFocus}
            />
            <Pressable className="px-3" onPress={() => setShowPassword((s) => !s)} hitSlop={8}>
              <Ionicons
                name={showPassword ? "eye-off-outline" : "eye-outline"}
                size={18}
                color="#94a3b8"
              />
            </Pressable>
          </View>

          <Text className={LABEL_CLS}>Nhập lại mật khẩu</Text>
          <TextInput
            className={`mb-4 ${INPUT_CLS}`}
            placeholder="••••••••"
            placeholderTextColor="#94a3b8"
            secureTextEntry={!showPassword}
            autoComplete="new-password"
            textContentType="newPassword"
            value={confirm}
            onChangeText={setConfirm}
            onFocus={onInputFocus}
            onSubmitEditing={submit}
          />

          {/* Tick tay (hợp đồng click-wrap) — backend chặn khi acceptTerms !== true. */}
          <Pressable
            className="mb-4 flex-row items-start gap-2.5 active:opacity-80"
            onPress={() => {
              // Vừa bị nhắc "cần đồng ý" mà tick rồi thì dòng nhắc phải mất, không để khách tưởng tick chưa ăn.
              setAgreed((a) => !a);
              setError("");
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: agreed }}
            hitSlop={6}
          >
            <Ionicons
              name={agreed ? "checkbox" : "square-outline"}
              size={22}
              color={agreed ? "#059669" : "#94a3b8"}
              style={{ marginTop: -2 }}
            />
            <Text className="flex-1 text-xs leading-5 text-slate-600 dark:text-slate-300">
              Tôi đồng ý với{" "}
              <Text
                className="font-medium text-emerald-700 underline dark:text-emerald-300"
                onPress={() => void Linking.openURL(TERMS_URL)}
              >
                Điều khoản dịch vụ
              </Text>{" "}
              và{" "}
              <Text
                className="font-medium text-emerald-700 underline dark:text-emerald-300"
                onPress={() => void Linking.openURL(PRIVACY_URL)}
              >
                Chính sách bảo mật
              </Text>{" "}
              của Hubsell.
              {product === "packing" ? ` ${PACKING_SIGNUP_CONSENT}` : ""}
            </Text>
          </Pressable>

          {error ? (
            <Text className="mb-3 text-xs text-red-500 dark:text-red-400">{error}</Text>
          ) : null}

          <Pressable
            className="items-center rounded-xl bg-slate-900 py-3.5 active:opacity-80 dark:bg-slate-700"
            onPress={submit}
            disabled={busy}
            accessibilityRole="button"
          >
            {busy ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text className="text-sm font-semibold text-white">Tạo tài khoản</Text>
            )}
          </Pressable>
        </View>
        )}

        <Pressable className="mt-6 self-center active:opacity-70" onPress={goLogin} hitSlop={8}>
          <Text className="text-sm text-slate-500 dark:text-slate-400">
            Đã có tài khoản?{" "}
            <Text className="font-semibold text-emerald-700 dark:text-emerald-300">Đăng nhập</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
