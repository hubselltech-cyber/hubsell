"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ArrowLeft, Loader2, MailCheck, Store, Video } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { PhoneInput } from "@/components/auth/phone-input";
import {
  InAppBrowserNotice,
  LegalLink,
  SocialAuthButtons,
  useInAppBrowser,
} from "@/components/auth/social-buttons";
import { AD_SPEND_BAND_OPTIONS, AD_SPEND_BAND_VALUES } from "@/lib/ad-spend-band";
import { PRIVACY_URL, QUY_CHE_URL, TERMS_URL } from "@/lib/legal";
import { cn } from "@/lib/utils";
import {
  login,
  register as apiRegister,
  fetchMe,
  forgotPassword,
  setToken,
  setStoredUser,
  ApiError,
  type AuthUser,
} from "@/lib/api";
import { homePathFor } from "@/lib/permissions";
import {
  HUBSELL_LOGO,
  PACKING_LOGO,
  PACKING_PRODUCT,
  PACKING_PRODUCT_PARAM,
  PACKING_VIDEO_CONSENT,
  forgetLastProduct,
  lastProductIsPacking,
} from "@/lib/packing";

// ----- Validation bằng zod -----

// Ô đăng nhập chấp nhận CẢ username lẫn email — backend phân biệt theo "@".
const loginSchema = z.object({
  identifier: z.string().trim().min(3, "Nhập tên đăng nhập hoặc email"),
  password: z.string().min(6, "Mật khẩu phải có ít nhất 6 ký tự"),
});

// 12/11/2026 rút form 7 ô còn 4 ô + một câu chọn: bỏ "Tên đăng nhập" (backend tự
// sinh từ email như khách đăng ký Google; đăng nhập bằng email vẫn được) và bỏ
// "Nhập lại mật khẩu" (ô mật khẩu có nút xem, quên thì đặt lại qua email). Lý do:
// khách bấm quảng cáo TikTok điền form trên điện thoại — xem
// hubsell-marketing/chien-luoc/nghien-cuu/reports/Tệp khách và kênh lấy khách.md.
const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Vui lòng nhập họ tên"),
  country: z.string().length(2),
  // Số thuần trong nước (PhoneInput đã lọc chỉ còn chữ số) — backend sẽ ghép
  // mã vùng theo country và chuẩn hoá E.164 trước khi lưu.
  phone: z
    .string()
    .regex(/^\d{6,15}$/, "Vui lòng nhập số điện thoại hợp lệ (6-15 chữ số)"),
  email: z.string().trim().email("Email không hợp lệ"),
  password: z.string().min(6, "Mật khẩu phải có ít nhất 6 ký tự"),
  // Mức chi quảng cáo sàn/tháng — một chạm, dùng để gọi đúng khách và đo kênh.
  adSpendBand: z.enum(AD_SPEND_BAND_VALUES, {
    message: "Chọn mức chi quảng cáo mỗi tháng",
  }),
  // Click-wrap: tick = giao kết hợp đồng điện tử (Luật GDĐT 2023 Đ.34-35).
  // Backend từ chối nếu thiếu; FE chặn sớm để báo đúng chỗ.
  acceptTerms: z.boolean().refine((v) => v === true, {
    message: "Bạn cần đồng ý Điều khoản dịch vụ và Chính sách bảo mật",
  }),
});

const forgotSchema = z.object({
  email: z.string().trim().email("Email không hợp lệ"),
});

// HUBSELL PACKING (26/12/2026, lib/packing.ts): khách tới từ trang Hubsell Packing (/login?product=packing) chỉ quay video
// đóng hàng → form không hỏi mức chi quảng cáo; ô đồng ý có thêm câu về video (tem có thông tin người mua, kho ngoài Việt
// Nam) nên vào là quay, không phải bấm thêm thẻ "Đồng ý và bắt đầu".
const packingRegisterSchema = registerSchema.extend({
  adSpendBand: z.enum(AD_SPEND_BAND_VALUES).optional(),
});

type LoginValues = z.infer<typeof loginSchema>;
// Một kiểu cho cả hai chế độ: ô mức chi quảng cáo có thể vắng (chế độ Packing không hỏi).
type RegisterValues = z.infer<typeof packingRegisterSchema>;
type ForgotValues = z.infer<typeof forgotSchema>;

type Mode = "login" | "register" | "forgot";

function LoginForm({
  onSuccess,
  onForgot,
}: {
  onSuccess: (user: AuthUser) => void;
  onForgot: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const inApp = useInAppBrowser();
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: "", password: "" },
  });

  async function onSubmit(values: LoginValues) {
    setSubmitting(true);
    try {
      const res = await login(values.identifier, values.password);
      setToken(res.token);
      setStoredUser(res.user);
      toast.success(`Chào mừng trở lại, ${res.user.fullName}!`);
      onSuccess(res.user);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        {inApp && <InAppBrowserNotice app={inApp} />}
        <FormField
          control={form.control}
          name="identifier"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Tên đăng nhập hoặc Email</FormLabel>
              <FormControl>
                <Input
                  placeholder="tendangnhap, ban@email.com hoặc tenshop/nhanvien"
                  autoComplete="username"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center justify-between">
                <FormLabel>Mật khẩu</FormLabel>
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={onForgot}
                >
                  Quên mật khẩu?
                </button>
              </div>
              <FormControl>
                <PasswordInput
                  placeholder="••••••••"
                  autoComplete="current-password"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          Đăng nhập
        </Button>
        <SocialAuthButtons />
      </form>
    </Form>
  );
}

function RegisterForm({
  onSuccess,
  referralCode,
  packing,
}: {
  onSuccess: (user: AuthUser) => void;
  /** Mã giới thiệu Affiliate bắt từ ?ref= trên link — null nếu vào thẳng. */
  referralCode: string | null;
  /** Đăng ký tài khoản Hubsell Packing (chỉ quay video đóng hàng). */
  packing: boolean;
}) {
  const [submitting, setSubmitting] = useState(false);
  const inApp = useInAppBrowser();
  const form = useForm<RegisterValues>({
    // Chế độ thường: mức chi quảng cáo BẮT BUỘC (registerSchema); chế độ Packing: không hỏi.
    resolver: zodResolver(packing ? packingRegisterSchema : registerSchema),
    defaultValues: {
      fullName: "",
      country: "VN",
      phone: "",
      email: "",
      password: "",
      acceptTerms: false,
    },
  });
  const termsAccepted = form.watch("acceptTerms");

  async function onSubmit(values: RegisterValues) {
    setSubmitting(true);
    try {
      const res = await apiRegister({
        email: values.email,
        password: values.password,
        fullName: values.fullName,
        country: values.country,
        phoneNumber: values.phone,
        adSpendBand: packing ? undefined : values.adSpendBand,
        referralCode: referralCode ?? undefined,
        acceptTerms: true,
        ...(packing ? { product: PACKING_PRODUCT } : {}),
      });
      setToken(res.token);
      setStoredUser(res.user);
      toast.success(`Tạo tài khoản thành công. Xin chào, ${res.user.fullName}!`);
      onSuccess(res.user);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        {inApp && <InAppBrowserNotice app={inApp} />}
        {referralCode && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            Bạn đăng ký qua mã giới thiệu{" "}
            <span className="font-semibold tracking-wide">{referralCode}</span>
          </div>
        )}
        <FormField
          control={form.control}
          name="fullName"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Họ và tên</FormLabel>
              <FormControl>
                <Input placeholder="Nguyễn Văn A" autoComplete="name" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {/* Ô ghép Quốc gia + SĐT: field `phone` giữ số thuần, field `country`
            được PhoneInput set khi đổi mã vùng (validate riêng từng field). */}
        <FormField
          control={form.control}
          name="phone"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Số điện thoại (Zalo)</FormLabel>
              <FormControl>
                <PhoneInput
                  country={form.watch("country")}
                  phone={field.value}
                  onCountryChange={(code) =>
                    form.setValue("country", code, { shouldValidate: true })
                  }
                  onPhoneChange={field.onChange}
                  onPhoneBlur={field.onBlur}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Email</FormLabel>
              <FormControl>
                <Input
                  type="email"
                  inputMode="email"
                  placeholder="ban@email.com"
                  autoComplete="email"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Mật khẩu</FormLabel>
              <FormControl>
                <PasswordInput
                  placeholder="Ít nhất 6 ký tự"
                  autoComplete="new-password"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {!packing && (
        <FormField
          control={form.control}
          name="adSpendBand"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Mỗi tháng shop chi bao nhiêu cho quảng cáo sàn?</FormLabel>
              <div role="radiogroup" className="flex flex-wrap gap-2">
                {AD_SPEND_BAND_OPTIONS.map((o) => {
                  const selected = field.value === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => field.onChange(o.value)}
                      onBlur={field.onBlur}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-sm transition-colors",
                        selected
                          ? "border-primary bg-primary font-medium text-primary-foreground"
                          : "border-input text-foreground hover:bg-muted"
                      )}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        )}
        <FormField
          control={form.control}
          name="acceptTerms"
          render={({ field }) => (
            <FormItem>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm leading-snug">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={field.value}
                  onChange={(e) => field.onChange(e.target.checked)}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
                <span className="text-muted-foreground">
                  Tôi đã đọc và đồng ý với{" "}
                  <LegalLink href={TERMS_URL}>Điều khoản dịch vụ</LegalLink> và{" "}
                  <LegalLink href={PRIVACY_URL}>Chính sách bảo mật</LegalLink> của Hubsell.
                  {packing && (
                    <>
                      {" "}
                      {PACKING_VIDEO_CONSENT}
                    </>
                  )}
                </span>
              </label>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          Tạo tài khoản
        </Button>
        {/* Google từ form đăng ký cũng phải qua ô tick — chưa tick thì báo tại ô
            thay vì bay sang Google rồi tạo tài khoản không có đồng ý rõ ràng. */}
        <SocialAuthButtons
          entry="register"
          product={packing ? PACKING_PRODUCT : undefined}
          disabled={!termsAccepted}
          onBlocked={() =>
            form.setError("acceptTerms", {
              message: "Bạn cần đồng ý Điều khoản dịch vụ và Chính sách bảo mật",
            })
          }
        />
      </form>
    </Form>
  );
}

// Màn QUÊN MẬT KHẨU: nhập email → nhận link đặt lại (hạn 30 phút).
function ForgotForm({ onBack }: { onBack: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: "" },
  });

  async function onSubmit(values: ForgotValues) {
    setSubmitting(true);
    try {
      await forgotPassword(values.email);
      setSentTo(values.email);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không kết nối được máy chủ");
    } finally {
      setSubmitting(false);
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-4 text-center">
        <MailCheck className="mx-auto size-10 text-emerald-500" />
        <p className="text-sm text-muted-foreground">
          Nếu <b className="text-foreground">{sentTo}</b> có tài khoản Hubsell, link
          đặt lại mật khẩu đã được gửi tới hộp thư (hạn 30 phút). Kiểm tra cả mục
          Spam nhé.
        </p>
        <Button variant="outline" className="w-full" onClick={onBack}>
          <ArrowLeft className="size-4" /> Về trang đăng nhập
        </Button>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Email đã đăng ký</FormLabel>
              <FormControl>
                <Input placeholder="ban@email.com" autoComplete="email" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          Gửi link đặt lại mật khẩu
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
          <ArrowLeft className="size-4" /> Quay lại đăng nhập
        </Button>
      </form>
    </Form>
  );
}

const MODE_COPY: Record<Mode, { title: string; description: string }> = {
  login: {
    title: "Đăng nhập",
    description: "Dùng tên đăng nhập hoặc email để vào hệ thống.",
  },
  register: {
    title: "Tạo tài khoản mới",
    description: "Điền thông tin bên dưới để bắt đầu dùng Hubsell.",
  },
  forgot: {
    title: "Quên mật khẩu",
    description: "Nhập email đã đăng ký — chúng tôi sẽ gửi link đặt lại mật khẩu.",
  },
};

/** Tiêu đề form tạo tài khoản ở chế độ Hubsell Packing. Số giờ tặng + giá: backend/src/config/pack-video.ts. */
const PACKING_REGISTER_COPY = {
  title: "Tạo tài khoản Hubsell Packing",
  description: "Quay video đóng hàng, không cần nối gian. Tặng 2 giờ quay đầu tiên, sau đó 2.000 đ một giờ.",
};

/** Khóa sessionStorage mà trang /channels/tiktok/callback giữ mã ủy quyền khi người
 *  bán cài Hubsell từ App Store của Seller Center lúc chưa đăng nhập. Có mã → đăng
 *  nhập / tạo tài khoản xong quay lại đó hoàn tất kết nối thay vì về Tổng quan. */
const TIKTOK_STORE_CODE_KEY = "tiktok_store_code";

function afterLoginPath(user: AuthUser): string {
  if (sessionStorage.getItem(TIKTOK_STORE_CODE_KEY)) {
    return "/channels/tiktok/callback?resume=1";
  }
  return homePathFor(user);
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  // Đến từ luồng cài app trên App Store TikTok Shop (?from=tiktok-store) → nói rõ
  // vì sao phải đăng nhập, và mở sẵn form tạo tài khoản khi khách chưa có.
  const [fromTiktokStore, setFromTiktokStore] = useState(false);
  // Mã giới thiệu Affiliate bắt từ ?ref= — giữ trong sessionStorage để sống
  // sót qua chuyến khứ hồi Google OAuth (backend redirect về /login sạch query).
  const [refCode, setRefCode] = useState<string | null>(null);
  // Tới từ trang Hubsell Packing (?product=packing): mở thẳng form tạo tài khoản ở chế độ Packing. Chỉ đọc từ đường dẫn —
  // sau chuyến khứ hồi Google máy chủ đã biết (dấu nằm trong state đã ký), trang không cần nhớ.
  const [packing, setPacking] = useState(false);
  const brandLogo = packing ? PACKING_LOGO : HUBSELL_LOGO;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get(PACKING_PRODUCT_PARAM) === PACKING_PRODUCT) {
      setPacking(true);
      setMode("register");
    } else if (!params.get("ref") && params.get("from") !== "tiktok-store" && lastProductIsPacking()) {
      // Máy này lần trước dùng tài khoản chỉ quay video (đăng xuất / hết phiên / mở lại trang): giữ mặt Hubsell Packing,
      // ở form ĐĂNG NHẬP. Link giới thiệu và luồng cài app từ TikTok Shop là việc của Hubsell → mặt Hubsell.
      setPacking(true);
    }
    const fromUrl = params.get("ref")?.trim().toUpperCase() || null;
    if (fromUrl) {
      sessionStorage.setItem("hubsell_ref", fromUrl);
      setRefCode(fromUrl);
      setMode("register"); // vào bằng link giới thiệu → mở thẳng form đăng ký
      return;
    }
    setRefCode(sessionStorage.getItem("hubsell_ref"));
    // Thư "Mật khẩu vừa được đổi" dẫn về /login?mode=forgot — mở thẳng form
    // Quên mật khẩu cho người không tự đổi.
    if (params.get("mode") === "forgot") setMode("forgot");
    if (
      params.get("from") === "tiktok-store" &&
      sessionStorage.getItem(TIKTOK_STORE_CODE_KEY)
    ) {
      setFromTiktokStore(true);
    }
  }, []);

  function goToDashboard(user: AuthUser) {
    // Nhân viên kho không vào được Tổng quan → đưa thẳng tới Đơn hàng
    router.replace(afterLoginPath(user));
  }

  // Nhận kết quả đăng nhập Google: backend redirect về ?social=ok&token=...
  // (hoặc ?social=error&msg=). Dọn query ngay để token không nằm lại trong URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const social = params.get("social");
    if (!social) return;
    window.history.replaceState({}, "", "/login");
    if (social === "error") {
      toast.error(`Đăng nhập Google thất bại: ${params.get("msg") || "lỗi không rõ"}`);
      return;
    }
    const token = params.get("token");
    if (social === "ok" && token) {
      setToken(token);
      fetchMe()
        .then(({ user }) => {
          setStoredUser(user);
          toast.success(`Chào mừng, ${user.fullName}!`);
          router.replace(afterLoginPath(user));
        })
        .catch(() => toast.error("Không lấy được thông tin tài khoản, hãy thử lại."));
    }
    // router ổn định trong app router — chạy đúng một lần khi mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-md space-y-6">
        {/* Logo */}
        <div className="flex flex-col items-center gap-2">
          {/* unoptimized: để trình duyệt tự thu từ bản gốc 417px — optimizer
              của Next resize + nén WebP làm nét mảnh của logo bị nhòe */}
          <Image
            key={brandLogo.src}
            src={brandLogo.src}
            alt={brandLogo.alt}
            width={brandLogo.size}
            height={brandLogo.size}
            priority
            unoptimized
            className="size-16 rounded-2xl shadow-sm"
          />
          <div className="text-center">
            <p className="text-xl font-bold">{packing ? "Hubsell Packing" : "Hubsell"}</p>
            <p className="flex items-center justify-center gap-1 text-sm text-muted-foreground">
              {packing ? (
                <>
                  <Video className="size-3.5" /> Quay video đóng hàng
                </>
              ) : (
                <>
                  <Store className="size-3.5" /> Trợ lý quảng cáo đa sàn
                </>
              )}
            </p>
          </div>
        </div>

        {fromTiktokStore && mode !== "forgot" && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            Gian TikTok Shop của bạn đã ủy quyền cho Hubsell. Đăng nhập, hoặc tạo tài
            khoản nếu chưa có, để hoàn tất kết nối.
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{packing && mode === "register" ? PACKING_REGISTER_COPY.title : MODE_COPY[mode].title}</CardTitle>
            <CardDescription>
              {packing && mode === "register" ? PACKING_REGISTER_COPY.description : MODE_COPY[mode].description}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {mode === "login" && (
              <LoginForm onSuccess={goToDashboard} onForgot={() => setMode("forgot")} />
            )}
            {mode === "register" && (
              // key: đổi chế độ thì dựng lại form — bộ kiểm tra của form được chọn một lần lúc dựng.
              <RegisterForm key={packing ? "packing" : "hubsell"} onSuccess={goToDashboard} referralCode={refCode} packing={packing} />
            )}
            {mode === "forgot" && <ForgotForm onBack={() => setMode("login")} />}

            {mode !== "forgot" && (
              <p className="mt-4 text-center text-sm text-muted-foreground">
                {mode === "login" ? (
                  <>
                    Chưa có tài khoản?{" "}
                    <button
                      type="button"
                      className="font-medium text-primary hover:underline"
                      onClick={() => setMode("register")}
                    >
                      Đăng ký ngay
                    </button>
                  </>
                ) : (
                  <>
                    Đã có tài khoản?{" "}
                    <button
                      type="button"
                      className="font-medium text-primary hover:underline"
                      onClick={() => setMode("login")}
                    >
                      Đăng nhập
                    </button>
                  </>
                )}
              </p>
            )}
          </CardContent>
        </Card>

        {/* KHÔNG in tài khoản demo ra đây nữa: URL production công khai
            (Vercel), lộ credentials admin là lộ dữ liệu shop thật. */}
        <p className="text-center text-xs text-muted-foreground">
          {packing ? "Hubsell Packing · Quay video đóng hàng" : "Hubsell · Trợ lý quảng cáo đa sàn"}
        </p>
        {/* Mặt Hubsell Packing là do máy nhớ / do đường dẫn — người cần Hubsell (quản lý bán hàng) đổi về bằng một chạm,
            và máy thôi nhớ. Tài khoản thì dùng chung: đăng nhập ở mặt nào cũng vào được. */}
        {packing && mode !== "forgot" && (
          <p className="text-center text-xs text-muted-foreground">
            Cần quản lý đơn hàng, kho, quảng cáo?{" "}
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => {
                forgetLastProduct();
                setPacking(false);
              }}
            >
              Sang trang Hubsell
            </button>
          </p>
        )}
        {/* 09/10/2026: NĐ 248/2026 bắt công khai chính sách ngay trên nền tảng
            nơi khách đăng ký/thanh toán, không chỉ trên landing (Sở Công Thương
            từ chối hồ sơ thông báo vì "nội dung công khai chưa đầy đủ"). */}
        <p className="text-center text-xs text-muted-foreground">
          <LegalLink href={TERMS_URL}>Điều khoản dịch vụ</LegalLink>
          {" · "}
          <LegalLink href={PRIVACY_URL}>Chính sách bảo mật</LegalLink>
          {" · "}
          <LegalLink href={QUY_CHE_URL}>Quy chế hoạt động nền tảng</LegalLink>
        </p>
      </div>
    </div>
  );
}
