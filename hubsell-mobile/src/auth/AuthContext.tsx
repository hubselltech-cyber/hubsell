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
import { setAuthToken, setOnUnauthorized, setProductApiBases } from "../api/client";
import {
  login as apiLogin,
  loginWithApple as apiLoginWithApple,
  loginWithGoogle as apiLoginWithGoogle,
  register as apiRegister,
  fetchMe,
} from "../api/auth";
import { getAppleCredential, getGoogleIdToken } from "./social";
import type { AuthUser, LoginResponse } from "../types/api";
import { LAST_PRODUCT_KEY, lastProductOf, type SignupProduct } from "../lib/packing";
import * as storage from "./storage";
import { applyUpdateAfterSignIn, useTrackPendingUpdate } from "../lib/first-launch-update";

const TOKEN_KEY = "hubsell.token";
const USER_KEY = "hubsell.user";

/**
 * Bản lưu xuống máy KHÔNG kèm ảnh đại diện: ảnh là data URL vài chục KB, trong
 * khi SecureStore chỉ hợp với giá trị nhỏ (~2 KB). Ảnh lấy lại từ /me mỗi lần
 * mở app.
 */
function serializeUser(user: AuthUser): string {
  const { avatar: _avatar, ...rest } = user;
  return JSON.stringify(rest);
}

type AuthStatus = "loading" | "signedOut" | "signedIn";

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  signIn: (identifier: string, password: string) => Promise<AuthUser>;
  /** Màn Đăng ký trong app (1.3.1) — tạo chủ shop mới rồi vào thẳng như đăng nhập. */
  signUp: (input: { fullName: string; email: string; password: string; product?: SignupProduct }) => Promise<AuthUser>;
  /** Nút "Tiếp tục với Google" (1.3.0) — ném SocialCancelledError khi người dùng đóng bộ chọn. */
  signInWithGoogle: () => Promise<AuthUser>;
  /** Nút "Đăng nhập bằng Apple" (iOS, 1.3.0). */
  signInWithApple: () => Promise<AuthUser>;
  signOut: () => Promise<void>;
  /** Đọc lại người dùng từ máy chủ (/me) — sau khi cổng tính năng đổi (bật Video đóng hàng). Lỗi mạng thì giữ nguyên. */
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Việc phải làm TRƯỚC khi xóa phiên (còn Bearer để gọi API): gỡ token push
 * của máy khỏi backend (NotificationsContext). Tối đa 3 s, lỗi bỏ qua —
 * đăng xuất không bao giờ bị kẹt vì mạng.
 */
const beforeSignOutHooks = new Set<() => Promise<void> | void>();
export function addBeforeSignOut(fn: () => Promise<void> | void): () => void {
  beforeSignOutHooks.add(fn);
  return () => {
    beforeSignOutHooks.delete(fn);
  };
}
let signingOut = false;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  useTrackPendingUpdate();
  // Địa chỉ API riêng của sản phẩm con do máy chủ báo (lát S8, lib/api-base.ts) — áp mỗi khi có user mới / đăng xuất.
  useEffect(() => {
    setProductApiBases(user?.features?.apiBase);
  }, [user]);
  // Nhớ sản phẩm của người vừa đăng nhập để màn Đăng nhập lần sau hiện đúng mặt (lib/packing.ts). Đăng xuất (user = null)
  // thì giữ nguyên dấu cũ.
  const lastProduct = user ? (lastProductOf(user) ?? "") : null;
  useEffect(() => {
    if (lastProduct === null) return;
    void (lastProduct ? storage.setItem(LAST_PRODUCT_KEY, lastProduct) : storage.deleteItem(LAST_PRODUCT_KEY)).catch(() => undefined);
  }, [lastProduct]);

  const signOut = useCallback(async () => {
    if (signingOut) return;
    signingOut = true;
    try {
      await Promise.race([
        Promise.allSettled([...beforeSignOutHooks].map((fn) => Promise.resolve().then(fn))),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    } finally {
      setAuthToken(null);
      setUser(null);
      setStatus("signedOut");
      await Promise.all([storage.deleteItem(TOKEN_KEY), storage.deleteItem(USER_KEY)]);
      signingOut = false;
    }
  }, []);

  // QUYỀN ĐỔI GIỮA PHIÊN (23/11/2026): thanh tab + từng màn hiện theo quyền trong `user`,
  // mà `user` trước đây chỉ đọc lại /me lúc mở app từ đầu. Chủ shop vừa tick thêm / rút
  // quyền trên web thì nhân viên đưa app từ nền lên là nhận quyền mới — không phải đăng
  // xuất hay tắt hẳn app. Cách nhau ≥ 30 giây; giống hệt bản đang giữ thì không đụng state
  // (khỏi vẽ lại cả app mỗi lần mở máy); mất mạng thì giữ quyền cũ.
  const userRef = useRef<AuthUser | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    if (status !== "signedIn") return;
    let last = Date.now();
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active" || Date.now() - last < 30_000) return;
      last = Date.now();
      fetchMe()
        .then((me) => {
          const cur = userRef.current;
          if (!cur || cur.id !== me.user.id) return;
          if (JSON.stringify(cur) === JSON.stringify(me.user)) return;
          setUser(me.user);
          return storage.setItem(USER_KEY, serializeUser(me.user));
        })
        .catch(() => {});
    });
    return () => sub.remove();
  }, [status]);

  // Token hết hạn giữa chừng (401) → về màn đăng nhập thay vì mỗi màn tự lo.
  // Đang đăng xuất mà hook gỡ token push dính 401 thì bỏ qua (tránh gọi vòng).
  useEffect(() => {
    setOnUnauthorized(() => {
      if (!signingOut) void signOut();
    });
    return () => setOnUnauthorized(null);
  }, [signOut]);

  // Khôi phục phiên: hiện ngay bằng user đã cache, rồi refresh /me nền —
  // kho mở app phải vào thẳng màn quét, không bắt chờ mạng.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [token, rawUser] = await Promise.all([
        storage.getItem(TOKEN_KEY),
        storage.getItem(USER_KEY),
      ]);
      if (cancelled) return;
      if (!token || !rawUser) {
        setStatus("signedOut");
        return;
      }
      setAuthToken(token);
      try {
        setUser(JSON.parse(rawUser) as AuthUser);
        setStatus("signedIn");
      } catch {
        setStatus("signedOut");
        return;
      }
      try {
        const me = await fetchMe();
        if (!cancelled) {
          setUser(me.user);
          await storage.setItem(USER_KEY, serializeUser(me.user));
        }
      } catch {
        // offline hoặc 401 — 401 đã được onUnauthorized xử lý, offline thì
        // cứ chạy tiếp bằng user cache.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Đăng nhập và đăng ký cùng nhận {token, user} → một chỗ lưu phiên.
  const persistSession = useCallback(async (res: LoginResponse) => {
    setAuthToken(res.token);
    setUser(res.user);
    setStatus("signedIn");
    await Promise.all([
      storage.setItem(TOKEN_KEY, res.token),
      storage.setItem(USER_KEY, serializeUser(res.user)),
    ]);
    // Khách vừa tải app từ kho mà bản mới đã tải xong: nạp luôn ở đây (phiên đã lưu, mở lại là vào thẳng).
    await applyUpdateAfterSignIn();
    // Phản hồi đăng nhập không kèm ảnh đại diện — lấy nền từ /me, lỗi thì thôi.
    fetchMe()
      .then((me) => setUser((cur) => (cur && cur.id === me.user.id ? me.user : cur)))
      .catch(() => {});
    return res.user;
  }, []);

  const signIn = useCallback(
    (identifier: string, password: string) =>
      apiLogin(identifier, password).then(persistSession),
    [persistSession]
  );

  const signUp = useCallback(
    (input: { fullName: string; email: string; password: string; product?: SignupProduct }) =>
      apiRegister(input).then(persistSession),
    [persistSession]
  );

  const signInWithGoogle = useCallback(
    () => getGoogleIdToken().then(apiLoginWithGoogle).then(persistSession),
    [persistSession]
  );
  const signInWithApple = useCallback(
    () => getAppleCredential().then(apiLoginWithApple).then(persistSession),
    [persistSession]
  );

  const refreshUser = useCallback(async () => {
    const me = await fetchMe();
    setUser((cur) => (cur && cur.id === me.user.id ? me.user : cur));
    await storage.setItem(USER_KEY, serializeUser(me.user));
  }, []);

  const value = useMemo(
    () => ({ status, user, signIn, signUp, signInWithGoogle, signInWithApple, signOut, refreshUser }),
    [status, user, signIn, signUp, signInWithGoogle, signInWithApple, signOut, refreshUser]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth phải nằm trong <AuthProvider>");
  return ctx;
}
