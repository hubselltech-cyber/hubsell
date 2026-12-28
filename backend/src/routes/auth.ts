import { Router, type Request } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { onLightLane } from "../lib/light-lane";
import { prisma } from "../lib/prisma";
import { seesOnboardingChoice } from "../lib/onboarding-choice";
import { requireAuth, signToken, type AuthRequest } from "../middleware/auth";
import { formatE164 } from "../lib/phone";
import { isMailerConfigured, resetPasswordEmailHtml, sendMail } from "../lib/mailer";
import {
  buildGoogleAuthorizeUrl,
  exchangeGoogleCode,
  isGoogleConfigured,
  signGoogleState,
  verifyGoogleState,
} from "../services/google-oauth";
import {
  decodeOauthStateOrigin as decodeShopeeStateOrigin,
  handleShopeeCallback,
  verifyOauthState,
} from "../integrations/shopee/service";
import {
  decodeOauthStateOrigin as decodeLazadaStateOrigin,
  handleLazadaCallback,
  verifyOauthState as verifyLazadaOauthState,
} from "../integrations/lazada/service";
import { appChannelsUrl, decodeOauthStateClient } from "../integrations/app-return";
import { findReferrerByCode } from "../services/referral-wallet";
import { ensureDefaultSubscription, getDefaultTrialDays } from "../services/subscription-service";
import { sendPackingWelcomeMail, sendPasswordChangedMail, sendWelcomeMail } from "../services/customer-mails";
import { isPackingProduct } from "../config/packing";
import {
  PackingSignupClosedError,
  assertPackingSignupOpen,
  attachPackingSignup,
  attachPackingSignupTx,
  ensurePackingPlan,
  notePackingSignup,
  takePackingSignupSlot,
} from "../services/packing/account";
import { deleteOwnAccount } from "../services/account-deletion";
import { userFeatures } from "../services/pack-video/subject";
import {
  SocialLoginError,
  isAppleSignInConfigured,
  isGoogleAppConfigured,
  exchangeAppleAuthorizationCode,
  upsertSocialUser,
  verifyAppleIdentityToken,
  verifyGoogleIdToken,
  type SocialLoginErrorCode,
} from "../services/social-login";
import { generateUsername, normalizeUsername } from "../lib/username";
import { parseAdSpendBand } from "../lib/ad-spend-band";
import { PRIVACY_VERSION, TERMS_VERSION, type TermsAcceptanceSource } from "../lib/legal";

const router = Router();

// ---------- Bằng chứng đồng ý Điều khoản (hợp đồng điện tử click-wrap) ----------
// Render đứng sau proxy → IP thật nằm ở phần tử đầu x-forwarded-for.
function clientIp(req: Request): string | null {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return first || req.ip || null;
}

function termsAcceptanceData(req: Request, userId: string, source: TermsAcceptanceSource) {
  return {
    userId,
    termsVersion: TERMS_VERSION,
    privacyVersion: PRIVACY_VERSION,
    source,
    ip: clientIp(req),
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 512) || null,
  };
}

/** Bằng chứng đồng ý cho lối Google/Apple (services/social-login tự ghi TermsAcceptance). */
function termsMeta(req: Request) {
  return {
    ip: clientIp(req),
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 512) || null,
  };
}

/**
 * Tài khoản chủ shop MỚI tạo bằng Google từ form Hubsell Packing (26/12/2026): gán gói Packing + ghi đồng ý về video, CHỜ
 * xong mới trả lời để lượt /me ngay sau đã thấy đúng gói. Gán hỏng → rơi về lối Hubsell thường (gói mặc định + thư chào
 * Hubsell), không để tài khoản nằm ở trạng thái không gói.
 */
async function afterPackingGoogleSignup(req: Request, user: { id: string; email: string | null; fullName: string }): Promise<void> {
  const ok = await attachPackingSignup(user.id, termsMeta(req));
  if (!ok) {
    afterSocialSignup(user, "google");
    return;
  }
  notePackingSignup();
  sendPackingWelcomeMail({ id: user.id, email: user.email, fullName: user.fullName, source: "google" });
}

/** Việc sau khi tạo chủ shop mới qua Google/Apple: gói mặc định + thư chào mừng (không chặn phản hồi). */
function afterSocialSignup(
  user: { id: string; email: string | null; fullName: string },
  source: "google" | "apple"
) {
  void ensureDefaultSubscription(user.id);
  void getDefaultTrialDays().then((trialDays) =>
    sendWelcomeMail({ id: user.id, email: user.email, fullName: user.fullName, source, trialDays })
  );
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// ISO 3166-1 alpha-2 (VN, US, TH...). Chỉ kiểm dạng — danh mục đầy đủ ở FE.
const COUNTRY_REGEX = /^[A-Z]{2}$/;

// ============================================================
// RATE-LIMIT ĐĂNG NHẬP (in-memory, đủ cho 1 instance Render).
// Cú pháp "chủ/nhânviên" làm lộ cấu trúc 2 lớp của tài khoản → chặn brute-force
// theo (IP + identifier): quá MAX lần sai trong WINDOW thì 429. Đăng nhập đúng
// là xoá bộ đếm ngay. Map tự dọn phần tử hết hạn khi phình to.
// ============================================================
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFails = new Map<string, { count: number; resetAt: number }>();

function loginFailKey(req: { ip?: string }, identifier: string): string {
  return `${req.ip ?? "?"}|${identifier}`;
}

function isLoginBlocked(key: string): boolean {
  const entry = loginFails.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    loginFails.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILS;
}

function recordLoginFail(key: string) {
  // Dọn rác khi map phình — tránh giữ vô hạn bộ nhớ vì bị quét identifier.
  if (loginFails.size > 10_000) {
    const now = Date.now();
    for (const [k, v] of loginFails) if (now > v.resetAt) loginFails.delete(k);
  }
  const entry = loginFails.get(key);
  if (entry && Date.now() <= entry.resetAt) {
    entry.count += 1;
  } else {
    loginFails.set(key, { count: 1, resetAt: Date.now() + LOGIN_FAIL_WINDOW_MS });
  }
}

/** Bộ trường public của User trả về FE — dùng chung mọi route auth. */
const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  username: true,
  // Tên đăng nhập nhân viên (null với chủ shop) — FE hiển thị "chủ/nhânviên".
  staffUsername: true,
  fullName: true,
  country: true,
  phone: true,
  // Ảnh đại diện data URL base64 (~vài chục KB) — header FE hiển thị thay icon.
  avatar: true,
  role: true,
  // Cây quyền của nhân viên — FE dựa vào đây để ẩn/hiện menu (lớp chặn thật
  // vẫn là requirePermission ở backend).
  permissions: true,
  // Cờ quản trị nền tảng — FE dựa vào đây để hiện mục "Hệ thống" trên sidebar.
  isPlatformAdmin: true,
  // ownerId chỉ để tính platformWorkspace (xem isPlatformWorkspace) — FE không dùng.
  ownerId: true,
} as const;

/**
 * User có thuộc KHÔNG GIAN ĐIỀU HÀNH HUBSELL không? (chủ nền tảng, hoặc nhân
 * viên do chủ nền tảng tạo). FE dựa vào cờ này để vẽ sidebar Điều hành thay
 * cho sidebar shop — chỉ là lớp trải nghiệm; lớp chặn thật vẫn là
 * requirePlatformPermission ở /api/admin.
 */
async function isPlatformWorkspace(
  user: {
    isPlatformAdmin: boolean;
    ownerId: string | null;
  },
  /** Bể kết nối dùng để đọc; GET /me truyền làn nhẹ. */
  db: Pick<typeof prisma, "user"> = prisma
): Promise<boolean> {
  if (user.isPlatformAdmin) return true;
  if (!user.ownerId) return false;
  const owner = await db.user.findUnique({
    where: { id: user.ownerId },
    select: { isPlatformAdmin: true },
  });
  return owner?.isPlatformAdmin === true;
}

// Nơi FE hiển thị kết quả sau khi Shopee redirect về (callback là route BE).
// FE dev chạy HTTP thường — mặc định https từng làm Chrome báo ERR_SSL_PROTOCOL_ERROR.
const FRONTEND_BASE_URL = process.env.APP_FRONTEND_URL ?? "http://localhost:3000";

// POST /api/auth/register — Đăng ký tài khoản mới.
// Body: { email, password, fullName, username?, country?, phoneNumber?, client? }
// client="app" = màn Đăng ký trong app mobile (1.3.1) → bằng chứng đồng ý ghi
// nguồn register_app để tách thống kê với form web; mọi thứ khác giống nhau.
// Email vẫn BẮT BUỘC (nhận thông báo/thanh toán/reset pass); username là tên
// đăng nhập thay thế — bỏ trống thì tự sinh từ email. phoneNumber là số TRONG
// NƯỚC ("0912345678"/"912345678") — server ghép mã vùng theo country thành
// E.164 rồi mới lưu (xem src/phone.ts); nhận cả alias `countryCode`.
router.post("/register", async (req, res, next) => {
  try {
    const {
      email,
      password,
      fullName,
      username,
      country,
      countryCode,
      phoneNumber,
      referralCode,
      acceptTerms,
      client,
      adSpendBand,
      product,
    } = req.body ?? {};
    // 26/12/2026 — Hubsell Packing: khách tới từ trang Hubsell Packing (form gửi product="packing") → tài khoản chỉ quay
    // video đóng hàng: gói PACKING thay cho gói dùng thử, thư chào riêng, không hỏi mức chi quảng cáo.
    const packing = isPackingProduct(product);
    // Mức chi quảng cáo/tháng (form web 12/11/2026) — sai/thiếu thì null, không chặn.
    const spendBand = packing ? null : parseAdSpendBand(adSpendBand);
    const termsSource: TermsAcceptanceSource = packing ? "register_packing" : client === "app" ? "register_app" : "register_form";

    // Chặn ở tầng API chứ không chỉ FE: không có đồng ý thì không có hợp đồng,
    // không có hợp đồng thì không có căn cứ thu phí/khóa gói về sau.
    if (acceptTerms !== true) {
      res.status(400).json({
        error: "Bạn cần đồng ý Điều khoản dịch vụ và Chính sách bảo mật để tạo tài khoản",
      });
      return;
    }

    // Kiểm tra dữ liệu đầu vào
    if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
      res.status(400).json({ error: "Email không hợp lệ" });
      return;
    }
    if (typeof password !== "string" || password.length < 6) {
      res.status(400).json({ error: "Mật khẩu phải có ít nhất 6 ký tự" });
      return;
    }
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
      res.status(400).json({ error: "Vui lòng nhập họ tên" });
      return;
    }
    const uname = normalizeUsername(username);
    if (uname.error) {
      res.status(400).json({ error: uname.error });
      return;
    }
    const rawCountry = typeof countryCode === "string" ? countryCode : country;
    const normalizedCountry =
      typeof rawCountry === "string" && COUNTRY_REGEX.test(rawCountry.trim().toUpperCase())
        ? rawCountry.trim().toUpperCase()
        : "VN";

    // SĐT không bắt buộc ở tầng API (client cũ/Google flow không có), nhưng
    // ĐÃ GỬI thì phải hợp lệ — lưu dạng E.164 để dùng cho OTP SMS sau này.
    let phoneE164: string | null = null;
    if (phoneNumber != null && phoneNumber !== "") {
      const parsed = formatE164(normalizedCountry, phoneNumber);
      if (parsed.error) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      phoneE164 = parsed.value!;
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      res.status(409).json({ error: "Email này đã được đăng ký" });
      return;
    }
    if (uname.value) {
      const usernameTaken = await prisma.user.findUnique({
        where: { username: uname.value },
      });
      if (usernameTaken) {
        res.status(409).json({ error: "Tên đăng nhập này đã có người dùng" });
        return;
      }
    }

    // Mã hoá mật khẩu bằng bcrypt (10 vòng salt)
    const passwordHash = await bcrypt.hash(password, 10);

    // Affiliate Tiếp Thị: đăng ký qua link ?ref= thì ghi nhận người giới thiệu.
    // Mã sai/không tồn tại thì BỎ QUA trong im lặng — không được chặn đăng ký.
    const referrer = await findReferrerByCode(referralCode);
    // Mở bán theo nấc (lát S5 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): trần tài khoản Packing mỗi ngày + hạn tốc theo
    // địa chỉ mạng, kiểm sau khi dữ liệu đã hợp lệ và trước khi tạo bất cứ thứ gì.
    if (packing) {
      try {
        await assertPackingSignupOpen();
        if (!takePackingSignupSlot(clientIp(req))) throw new PackingSignupClosedError("ip");
      } catch (err) {
        if (err instanceof PackingSignupClosedError) {
          res.status(429).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }
    }
    // Gói PACKING phải có TRƯỚC khi mở giao dịch tạo tài khoản (upsert theo mã, gọi lại không đổi gì).
    const packingPlanId = packing ? await ensurePackingPlan() : null;

    // Tạo user + dòng log đồng ý trong CÙNG transaction: không bao giờ có tài
    // khoản mà thiếu bằng chứng đồng ý điều khoản.
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          username: uname.value ?? (await generateUsername(normalizedEmail)),
          passwordHash,
          passwordSetAt: new Date(), // mật khẩu thật do khách tự đặt
          fullName: fullName.trim(),
          country: normalizedCountry,
          phone: phoneE164,
          adSpendBand: spendBand,
          role: "ADMIN",
          referredById: referrer?.id ?? null,
        },
        select: PUBLIC_USER_SELECT,
      });
      await tx.termsAcceptance.create({
        data: termsAcceptanceData(req, created.id, termsSource),
      });
      // Tài khoản Packing: gán gói + ghi đồng ý về video NGAY trong giao dịch này — không có khoảng hở "đăng ký Packing mà
      // rơi vào gói dùng thử Hubsell".
      if (packingPlanId) await attachPackingSignupTx(tx, created.id, packingPlanId, termsMeta(req));
      return created;
    });

    if (packing) {
      notePackingSignup();
      sendPackingWelcomeMail({ id: user.id, email: user.email, fullName: user.fullName, source: "form", phone: user.phone });
    } else {
      // Gán gói mặc định (Starter — dùng thử 14 ngày) — fire-and-forget, không chặn luồng đăng ký.
      void ensureDefaultSubscription(user.id);
      // Thư chào (no-reply@) + báo HQ có khách mới — fire-and-forget.
      void getDefaultTrialDays().then((trialDays) =>
        sendWelcomeMail({
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          source: "form",
          trialDays,
          phone: user.phone,
          adSpendBand: spendBand,
        })
      );
    }

    // Tài khoản vừa đăng ký luôn là chủ shop thường — không thuộc khu điều hành.
    res.status(201).json({
      token: signToken(user.id),
      user: { ...user, platformWorkspace: false, features: await userFeatures(user) },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/check-username?username=... — CÔNG KHAI, cho form đăng ký báo
// "tên này đã có người sử dụng" NGAY KHI GÕ thay vì đợi submit dính 409.
// Chỉ trả một bit available — không lộ thêm thông tin gì về tài khoản; kẻ dò
// tên hàng loạt cũng chỉ biết điều mà nút Đăng ký sẽ nói ra ngay sau đó.
router.get("/check-username", async (req, res, next) => {
  try {
    const uname = normalizeUsername(req.query.username);
    if (uname.error || !uname.value) {
      // Tên chưa hợp lệ về văn phạm → coi như "không dùng được", FE tự hiển
      // thị thông điệp định dạng của nó, không cần phân biệt lý do ở đây.
      res.json({ available: false });
      return;
    }
    const clash = await prisma.user.findUnique({
      where: { username: uname.value },
      select: { id: true },
    });
    res.json({ available: !clash });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login — Đăng nhập bằng TÊN ĐĂNG NHẬP, EMAIL, hoặc TÀI KHOẢN
// NHÂN VIÊN dạng "chủ/nhânviên" (vd "darkman/kho01").
// Body: { identifier, password } — nhận cả { email } cũ để tương thích ngược.
// Ba nhánh KHÔNG BAO GIỜ nhập nhằng vì username cấm cả "@" lẫn "/":
//   có "@" → email · có "/" → nhân viên "chủ/nhânviên" · còn lại → username chủ shop
router.post("/login", async (req, res, next) => {
  try {
    const { identifier, email, password } = req.body ?? {};
    const rawId = typeof identifier === "string" ? identifier : email;
    if (typeof rawId !== "string" || !rawId.trim() || typeof password !== "string") {
      res.status(400).json({ error: "Thiếu tên đăng nhập/email hoặc mật khẩu" });
      return;
    }

    const id = rawId.trim().toLowerCase();

    const failKey = loginFailKey(req, id);
    if (isLoginBlocked(failKey)) {
      res.status(429).json({
        error: "Sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.",
      });
      return;
    }

    let user = null;
    if (id.includes("@")) {
      user = await prisma.user.findUnique({ where: { email: id } });
    } else if (id.includes("/")) {
      // Nhân viên "chủ/nhânviên": tách tại dấu "/" ĐẦU TIÊN. Tên hợp lệ không
      // chứa "/" nên chuỗi có ≥2 dấu "/" chắc chắn sai — cứ tra rồi ra null.
      const slash = id.indexOf("/");
      const ownerUsername = id.slice(0, slash);
      const staffUsername = id.slice(slash + 1);
      if (ownerUsername && staffUsername && !staffUsername.includes("/")) {
        const owner = await prisma.user.findUnique({
          where: { username: ownerUsername },
          select: { id: true },
        });
        if (owner) {
          user = await prisma.user.findUnique({
            where: {
              ownerId_staffUsername: { ownerId: owner.id, staffUsername },
            },
          });
        }
      }
    } else {
      user = await prisma.user.findUnique({ where: { username: id } });
    }

    // So sánh mật khẩu với hash đã lưu.
    // Dùng cùng MỘT thông báo lỗi cho mọi trường hợp (sai chủ shop, sai nhân
    // viên, sai mật khẩu) để không lộ tài khoản/shop nào tồn tại.
    // Tài khoản đã tự xóa (deletedAt) coi như không tồn tại — cùng thông báo.
    if (!user || user.deletedAt || !(await bcrypt.compare(password, user.passwordHash))) {
      recordLoginFail(failKey);
      res.status(401).json({ error: "Tài khoản hoặc mật khẩu không đúng" });
      return;
    }
    loginFails.delete(failKey);

    // Đăng nhập bằng mật khẩu thành công = chắc chắn có mật khẩu thật → tự chữa
    // cột passwordSetAt còn NULL (backfill 18/10 để NULL cho user có googleId vì
    // không phân biệt được đã đi Quên mật khẩu chưa). Fire-and-forget, không
    // chặn đăng nhập.
    if (!user.passwordSetAt) {
      void prisma.user
        .update({ where: { id: user.id }, data: { passwordSetAt: new Date() } })
        .catch((err) => console.warn("[auth] không ghi được passwordSetAt:", err));
    }

    res.json({
      token: signToken(user.id),
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        staffUsername: user.staffUsername,
        fullName: user.fullName,
        country: user.country,
        phone: user.phone,
        role: user.role,
        permissions: user.permissions,
        isPlatformAdmin: user.isPlatformAdmin,
        // FE cần cờ này NGAY LÚC LOGIN để redirect đúng trang chủ của khu
        // điều hành (homePathFor) — không đợi được tới lượt fetch /me.
        platformWorkspace: await isPlatformWorkspace(user),
        // Tính năng mở theo tài khoản (Video đóng hàng) — FE vẽ mục mở / mờ theo đây.
        features: await userFeatures(user),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me — Lấy thông tin người đang đăng nhập.
// Kèm hasChannels: shop đã kết nối gian hàng nào chưa (cho Onboarding overlay).
// Kèm hasMarketplaceChannel (03/12/2026, Bán tại quầy): shop có gian SÀN nào chưa — shop chỉ có gian quầy
// "Cửa hàng" thì hasChannels = true (dùng được app) nhưng vẫn được nhắc nối sàn (R22).
// Kèm user.hasPassword: false = tài khoản Google chưa từng đặt mật khẩu → Cài
// đặt hiện "Đặt mật khẩu" không đòi mật khẩu hiện tại (xem User.passwordSetAt).
router.get("/me", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    // Mọi câu đọc của route này là tra theo khóa trên bảng nhỏ → đi LÀN NHẸ (lib/light-lane.ts), không xếp hàng sau
    // báo cáo trên bể chính. Việc truyền vào chỉ đọc (làn bận thì nó được chạy lại trên bể chính).
    const userId = req.userId!;
    const ownerId = req.ownerId!;
    const loaded = await onLightLane("auth.me", async (db) => {
      const [row, channels, ownerRow] = await Promise.all([
        db.user.findUnique({
          where: { id: userId },
          select: { ...PUBLIC_USER_SELECT, createdAt: true, passwordSetAt: true, googleId: true, appleUserId: true },
        }),
        db.channel.findMany({ where: { userId: ownerId }, select: { isPos: true } }),
        // Ngày đăng ký của CHỦ SHOP (nhân viên đăng nhập thì khác người đang gọi) — cho cờ onboardingChoice.
        ownerId !== userId ? db.user.findUnique({ where: { id: ownerId }, select: { createdAt: true } }) : null,
      ]);
      return { row, channels, ownerRow, platformWorkspace: row ? await isPlatformWorkspace(row, db) : false };
    });
    const { row, channels, ownerRow } = loaded;
    if (!row) {
      res.status(401).json({ error: "Tài khoản không tồn tại" });
      return;
    }
    const { passwordSetAt, googleId, appleUserId, ...user } = row;
    res.json({
      user: {
        ...user,
        hasPassword: passwordSetAt !== null,
        // Đã liên kết đăng nhập Google / Apple (1.3.0) — Cài đặt hiện trạng thái.
        linked: { google: googleId !== null, apple: appleUserId !== null },
        platformWorkspace: loaded.platformWorkspace,
        features: await userFeatures(user),
      },
      hasChannels: channels.length > 0,
      hasMarketplaceChannel: channels.some((c) => !c.isPos),
      // 04/12/2026: shop đăng ký từ mốc "khách mới" thấy màn chọn Bán trên sàn / Bán tại cửa hàng; shop cũ
      // giữ màn "Liên kết gian hàng ngay" (lib/onboarding-choice.ts).
      onboardingChoice: seesOnboardingChoice((ownerRow ?? row).createdAt),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/change-password — người dùng TỰ đổi mật khẩu của CHÍNH MÌNH
// (dùng req.userId, không phải ownerId — nhân viên cũng đổi được mật khẩu riêng).
// Bắt buộc xác nhận mật khẩu hiện tại để chống chiếm phiên đổi trộm mật khẩu.
// NGOẠI LỆ (18/10/2026): tài khoản Google chưa từng đặt mật khẩu (passwordSetAt
// NULL — passwordHash chỉ là chuỗi ngẫu nhiên, khách không biết) → ĐẶT mật khẩu
// lần đầu, không đòi mật khẩu hiện tại; để khách đăng nhập app điện thoại.
router.post("/change-password", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof newPassword !== "string") {
      res.status(400).json({ error: "Thiếu mật khẩu mới" });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: "Mật khẩu mới phải có ít nhất 8 ký tự" });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: req.userId! } });
    if (!user) {
      res.status(401).json({ error: "Tài khoản không tồn tại" });
      return;
    }
    const hasPassword = user.passwordSetAt !== null;
    if (hasPassword) {
      if (typeof currentPassword !== "string" || !currentPassword) {
        res.status(400).json({ error: "Thiếu mật khẩu hiện tại" });
        return;
      }
      if (newPassword === currentPassword) {
        res.status(400).json({ error: "Mật khẩu mới phải khác mật khẩu hiện tại" });
        return;
      }
      if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
        res.status(401).json({ error: "Mật khẩu hiện tại không đúng" });
        return;
      }
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(newPassword, 10), passwordSetAt: new Date() },
    });
    // Báo cho chủ tài khoản (no-reply@) — người bị đổi trộm còn kịp đặt lại.
    sendPasswordChangedMail(user);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/me/delete — NGƯỜI DÙNG TỰ XÓA TÀI KHOẢN ngay trong app (Apple
// 5.1.1(v), Google Data safety). Body: { password } — đòi mật khẩu hiện tại để
// người khác cầm máy đang mở khóa không bấm xóa được. Xóa mềm + ẩn danh ngay,
// token đang cầm hết hiệu lực; chi tiết xem services/account-deletion.ts.
router.post("/me/delete", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    // Mật khẩu tùy chọn: tài khoản Google/Apple chưa đặt mật khẩu (hasPassword=false)
    // không có gì để gõ — service tự quyết theo passwordSetAt.
    const { password } = req.body ?? {};
    const result = await deleteOwnAccount(
      req.userId!,
      typeof password === "string" && password ? password : null
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, removedUsers: result.removedUsers });
  } catch (err) {
    next(err);
  }
});

// PUT /api/auth/me/avatar — đặt/gỡ ảnh đại diện của CHÍNH MÌNH (req.userId —
// nhân viên cũng có avatar riêng). Body: { avatar: string | null }; string là
// data URL base64 FE đã thu nhỏ ~256px, null = gỡ ảnh về icon mặc định.
router.put("/me/avatar", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const { avatar } = req.body ?? {};
    if (avatar !== null && typeof avatar !== "string") {
      res.status(400).json({ error: "Thiếu dữ liệu ảnh đại diện" });
      return;
    }
    if (typeof avatar === "string") {
      // Chỉ nhận đúng data URL ảnh — chặn nhét chuỗi lạ (script, URL ngoài…)
      // vào cột rồi render ngược ra <img> của người khác xem.
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar)) {
        res.status(400).json({ error: "Ảnh đại diện không đúng định dạng" });
        return;
      }
      // FE đã nén ~256px (vài chục KB); trần 90KB chuỗi để vừa giới hạn body
      // JSON 100kb của express.json và giữ DB không phình vì ảnh gốc ai đó
      // gọi API tay.
      if (avatar.length > 90_000) {
        res.status(400).json({ error: "Ảnh quá lớn — vui lòng chọn ảnh nhỏ hơn" });
        return;
      }
    }

    const user = await prisma.user.update({
      where: { id: req.userId! },
      data: { avatar },
      select: PUBLIC_USER_SELECT,
    });
    // Kèm platformWorkspace như /me — FE setStoredUser nguyên object này,
    // thiếu cờ là sidebar Điều hành "nhảy" về sidebar shop sau khi đổi avatar.
    res.json({
      user: { ...user, platformWorkspace: await isPlatformWorkspace(user), features: await userFeatures(user) },
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/auth/me/contact — cập nhật SĐT liên hệ của CHÍNH MÌNH.
// Body: { country?: ISO alpha-2, phoneNumber: số trong nước } — cùng cặp trường
// với /register, chuẩn hoá E.164 qua formatE164 rồi mới lưu.
// Vì sao có (anh Trung 27/09): tài khoản vào bằng Google không có SĐT, sale
// không gọi được; đây là chỗ khách tự bổ sung (thẻ "Thông tin liên hệ" ở
// /settings/general + dải nhắc dưới header). Không cho xoá số về rỗng: đã có
// số thì chỉ được đổi sang số khác.
// Báo HQ (email tới mọi platform admin) khi CHỦ SHOP vừa để lại SĐT lần đầu —
// anh Trung 27/09: khách để lại số thường là lúc đang cần hỗ trợ, sale gọi
// ngay. Chỉ lần ĐẦU (phone trống → có), đổi số sau không báo; cùng cơ chế với
// email yêu cầu mua gói (subscription.ts). Lỗi gửi mail không chạm response.
async function notifyHqPhoneAdded(input: {
  customerName: string;
  customerEmail: string | null;
  phone: string;
}): Promise<void> {
  try {
    if (!isMailerConfigured()) return;
    const admins = await prisma.user.findMany({
      where: { isPlatformAdmin: true, email: { not: null } },
      select: { email: true },
    });
    if (admins.length === 0) return;
    const subject = `[Hubsell] Khách vừa để lại SĐT: ${input.customerName}`;
    const html = `
    <div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px">
      <h2 style="margin:0 0 8px">Khách vừa để lại số điện thoại</h2>
      <p style="color:#444;margin:4px 0"><b>Khách:</b> ${input.customerName} (${input.customerEmail ?? "—"})</p>
      <p style="color:#444;margin:4px 0"><b>SĐT:</b> ${input.phone}</p>
      <p style="text-align:center;margin:24px 0">
        <a href="${FRONTEND_BASE_URL}/admin/customers"
           style="background:#18181b;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;display:inline-block">
          Mở trang Khách hàng
        </a>
      </p>
      <p style="color:#888;font-size:13px">Khách để lại số thường là lúc đang cần hỗ trợ — gọi sớm.</p>
    </div>`;
    await Promise.allSettled(admins.map((a) => sendMail({ to: a.email!, subject, html })));
  } catch (err) {
    console.error("[auth] Báo HQ khách để lại SĐT lỗi:", (err as Error).message);
  }
}

router.put("/me/contact", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const { country, phoneNumber } = req.body ?? {};
    const current = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { country: true, phone: true, ownerId: true, fullName: true, email: true },
    });
    if (!current) {
      res.status(404).json({ error: "Không tìm thấy tài khoản" });
      return;
    }
    const normalizedCountry =
      typeof country === "string" && COUNTRY_REGEX.test(country.trim().toUpperCase())
        ? country.trim().toUpperCase()
        : current.country;
    const parsed = formatE164(normalizedCountry, phoneNumber);
    if (parsed.error) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const user = await prisma.user.update({
      where: { id: req.userId! },
      data: { country: normalizedCountry, phone: parsed.value! },
      select: PUBLIC_USER_SELECT,
    });
    // Chủ shop (ownerId null) để lại số LẦN ĐẦU → báo sale. Nhân viên có số
    // hay chủ đổi số thì không.
    if (!current.phone && current.ownerId === null) {
      void notifyHqPhoneAdded({
        customerName: current.fullName || "Khách Hubsell",
        customerEmail: current.email,
        phone: parsed.value!,
      });
    }
    // Kèm platformWorkspace như /me — FE setStoredUser nguyên object này.
    res.json({
      user: { ...user, platformWorkspace: await isPlatformWorkspace(user), features: await userFeatures(user) },
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// QUÊN MẬT KHẨU — reset bằng TOKEN LINK gửi qua email (không OTP: 1 click là
// tới màn đặt lại, không cần UI nhập mã + chống brute-force mã 6 số).
// DB chỉ lưu SHA-256 của token (lộ DB không lộ link), hạn 30 phút, dùng 1 lần.
// ============================================================

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

// POST /api/auth/forgot-password — Body: { email }
// LUÔN trả 200 với thông điệp chung (không lộ email nào có tài khoản); chỉ trả
// 503 khi server chưa cấu hình SMTP (lỗi vận hành, cần lộ rõ).
router.post("/forgot-password", async (req, res, next) => {
  try {
    const { email } = req.body ?? {};
    if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
      res.status(400).json({ error: "Email không hợp lệ" });
      return;
    }
    if (!isMailerConfigured()) {
      res.status(503).json({
        error:
          "Máy chủ chưa cấu hình gửi email (SMTP_HOST/SMTP_USER/SMTP_PASS). Liên hệ quản trị viên.",
      });
      return;
    }

    const generic = {
      message:
        "Nếu email tồn tại trong hệ thống, link đặt lại mật khẩu đã được gửi. Kiểm tra cả hộp thư Spam.",
    };
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    // user?.email: email giờ nullable (nhân viên "chủ/nhânviên" không có email
    // — họ nhờ chủ shop reset hộ, không đi luồng này).
    if (!user?.email) {
      res.json(generic);
      return;
    }

    const token = crypto.randomBytes(32).toString("hex");
    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    });

    const resetUrl = `${FRONTEND_BASE_URL}/reset-password?token=${token}`;
    try {
      await sendMail({
        to: user.email,
        subject: "Hubsell — Đặt lại mật khẩu",
        html: resetPasswordEmailHtml(user.fullName, resetUrl),
        role: "noreply",
      });
    } catch (err) {
      // Máy chủ thư từ chối (30/10/2026: Zoho chặn tạm "550 5.4.6 Unusual
      // sending activity" sau đợt gửi 200 thư tối hôm trước) → khách thấy
      // "Lỗi máy chủ nội bộ" vô nghĩa. Trả 503 nói rõ việc cần làm; token đã
      // ghi tự hết hạn sau 30 phút, không cần dọn.
      console.error(
        `[Quên mật khẩu] Gửi thư tới ${user.email} lỗi:`,
        (err as Error).message
      );
      res.status(503).json({
        error:
          "Hệ thống gửi thư đang tạm gián đoạn, chưa gửi được link đặt lại mật khẩu. Vui lòng thử lại sau ít phút hoặc nhắn support@hubsell.vn để được đặt lại.",
      });
      return;
    }
    res.json(generic);
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/reset-password — Body: { token, newPassword }
router.post("/reset-password", async (req, res, next) => {
  try {
    const { token, newPassword } = req.body ?? {};
    if (typeof token !== "string" || !token.trim()) {
      res.status(400).json({ error: "Thiếu token đặt lại mật khẩu" });
      return;
    }
    if (typeof newPassword !== "string" || newPassword.length < 6) {
      res.status(400).json({ error: "Mật khẩu mới phải có ít nhất 6 ký tự" });
      return;
    }

    const tokenHash = crypto.createHash("sha256").update(token.trim()).digest("hex");
    const user = await prisma.user.findFirst({
      where: { resetTokenHash: tokenHash, resetTokenExpiresAt: { gt: new Date() } },
    });
    if (!user) {
      res.status(400).json({
        error: "Link đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu lại.",
      });
      return;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(newPassword, 10),
        passwordSetAt: new Date(), // tài khoản Google đi lối này cũng thành có mật khẩu thật
        resetTokenHash: null, // dùng một lần — vô hiệu ngay
        resetTokenExpiresAt: null,
      },
    });
    sendPasswordChangedMail(user);
    res.json({ ok: true, message: "Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới." });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// ĐĂNG NHẬP GOOGLE (OAuth 2.0 code flow) — xem ghi chú kiến trúc google-oauth.ts
// ============================================================

// GET /api/auth/google — chuyển hướng sang trang chọn tài khoản Google.
router.get("/google", async (req, res, next) => {
  if (!isGoogleConfigured()) {
    res.status(503).json({
      error:
        "Đăng nhập Google chưa được bật (thiếu GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET).",
    });
    return;
  }
  // ?entry=register khi bấm từ form Tạo tài khoản (đã tick ô đồng ý); mặc định
  // login. Ký vào state để callback biết ghi nguồn đồng ý nào — query string
  // không đi qua Google nên phải nhét vào state.
  const entry = req.query.entry === "register" ? "register" : "login";
  // ?product=packing: nút Google trên form Tạo tài khoản ở chế độ Hubsell Packing — chỉ có nghĩa khi tạo tài khoản MỚI.
  const packing = isPackingProduct(req.query.product);
  // Mở bán theo nấc (lát S5): hết chỗ hôm nay thì báo ngay ở đây, không đưa khách sang Google rồi mới từ chối. Tài khoản
  // Google ĐÃ CÓ vẫn đăng nhập được bằng nút Google ở form Đăng nhập (không mang product=packing).
  if (packing) {
    try {
      await assertPackingSignupOpen();
      if (!takePackingSignupSlot(clientIp(req))) throw new PackingSignupClosedError("ip");
    } catch (err) {
      if (!(err instanceof PackingSignupClosedError)) {
        next(err);
        return;
      }
      res.redirect(`${FRONTEND_BASE_URL}/login?${new URLSearchParams({ product: "packing", social: "error", msg: err.message }).toString()}`);
      return;
    }
  }
  res.redirect(buildGoogleAuthorizeUrl(signGoogleState(entry, packing)));
});

// GET /api/auth/google/callback — Google redirect về kèm ?code=&state=.
// Upsert user theo googleId → email; user MỚI: tự sinh username, mật khẩu là
// bcrypt của 32 byte ngẫu nhiên, passwordSetAt để NULL (không đăng nhập được
// bằng password — đặt mật khẩu ở Cài đặt → "Đặt mật khẩu" hoặc luồng Quên mật
// khẩu; app điện thoại cần mật khẩu). Xong phát JWT, redirect FE kèm token.
router.get("/google/callback", async (req, res) => {
  const fail = (msg: string) =>
    res.redirect(
      `${FRONTEND_BASE_URL}/login?${new URLSearchParams({ social: "error", msg }).toString()}`
    );
  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const stateInfo = code ? verifyGoogleState(state) : null;
    if (!stateInfo) {
      fail("Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn");
      return;
    }

    const profile = await exchangeGoogleCode(code);
    if (!profile.emailVerified) {
      fail("Email Google chưa được xác minh — không thể dùng để đăng nhập");
      return;
    }

    // Lõi tìm → liên kết → tạo dùng chung với app mobile (services/social-login).
    const { user, created } = await upsertSocialUser(
      {
        provider: "google",
        providerId: profile.sub,
        email: profile.email,
        emailVerified: profile.emailVerified,
        name: profile.name,
      },
      // Nguồn phân biệt tick tay (form đăng ký) với đồng ý ngầm (dòng "Bằng việc
      // tiếp tục..." dưới nút Google ở form đăng nhập).
      stateInfo.packing ? "google_packing" : stateInfo.entry === "register" ? "google_register" : "google_login",
      termsMeta(req)
    );
    // Email / tài khoản Google ĐÃ CÓ thì `created` = false: chỉ đăng nhập, không đụng gói — khách Hubsell cũ bấm từ trang
    // Packing vẫn là khách Hubsell.
    if (created) {
      if (stateInfo.packing) await afterPackingGoogleSignup(req, user);
      else afterSocialSignup(user, "google");
    }

    res.redirect(
      `${FRONTEND_BASE_URL}/login?${new URLSearchParams({
        social: "ok",
        token: signToken(user.id),
      }).toString()}`
    );
  } catch (err) {
    console.error("[google/callback] Lỗi xử lý callback:", err);
    fail((err as Error).message);
  }
});

// ============================================================
// ĐĂNG NHẬP XÃ HỘI TỪ APP MOBILE (bản 1.3.0) — docs/DANG-NHAP-GOOGLE-APPLE-TRONG-APP.md
// App lấy token bằng SDK native rồi gửi lên; backend kiểm chữ ký JWKS, tìm →
// liên kết → tạo, phát JWT Hubsell như /login. Rate-limit theo IP như /login.
// ============================================================

function socialErrorStatus(code: SocialLoginErrorCode): number {
  switch (code) {
    case "NOT_CONFIGURED":
      return 503;
    case "APPLE_NO_EMAIL":
      return 409;
    default:
      return 401;
  }
}

/** Thân phản hồi giống /login — app persistSession cùng một kiểu. */
async function socialLoginResponse(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: PUBLIC_USER_SELECT,
  });
  return {
    token: signToken(user.id),
    user: { ...user, platformWorkspace: await isPlatformWorkspace(user), features: await userFeatures(user) },
  };
}

const SOCIAL_RATE_LIMIT_MSG = "Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.";

// POST /api/auth/social/google — Body: { idToken }
router.post("/social/google", async (req, res, next) => {
  try {
    if (!isGoogleAppConfigured()) {
      res.status(503).json({
        error: "Đăng nhập Google trong app chưa được bật (thiếu GOOGLE_CLIENT_ID / GOOGLE_IOS_CLIENT_ID).",
      });
      return;
    }
    const { idToken } = req.body ?? {};
    if (typeof idToken !== "string" || !idToken) {
      res.status(400).json({ error: "Thiếu idToken" });
      return;
    }
    const failKey = loginFailKey(req, "social:google");
    if (isLoginBlocked(failKey)) {
      res.status(429).json({ error: SOCIAL_RATE_LIMIT_MSG });
      return;
    }
    try {
      const profile = await verifyGoogleIdToken(idToken);
      const { user, created } = await upsertSocialUser(profile, "google_app", termsMeta(req));
      if (created) afterSocialSignup(user, "google");
      loginFails.delete(failKey);
      res.json(await socialLoginResponse(user.id));
    } catch (err) {
      if (err instanceof SocialLoginError) {
        if (err.code !== "NOT_CONFIGURED") recordLoginFail(failKey);
        res.status(socialErrorStatus(err.code)).json({ error: err.message });
        return;
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/social/apple — Body: { identityToken, authorizationCode?, fullName?: { givenName, familyName } }
// fullName chỉ có ở lần đăng nhập đầu (Apple không gửi lại) — app phải gửi ngay lần đó.
router.post("/social/apple", async (req, res, next) => {
  try {
    if (!isAppleSignInConfigured()) {
      res.status(503).json({ error: "Đăng nhập Apple chưa được bật." });
      return;
    }
    const { identityToken, authorizationCode, fullName } = req.body ?? {};
    if (typeof identityToken !== "string" || !identityToken) {
      res.status(400).json({ error: "Thiếu identityToken" });
      return;
    }
    const failKey = loginFailKey(req, "social:apple");
    if (isLoginBlocked(failKey)) {
      res.status(429).json({ error: SOCIAL_RATE_LIMIT_MSG });
      return;
    }
    const name =
      fullName && typeof fullName === "object"
        ? { givenName: fullName.givenName, familyName: fullName.familyName }
        : null;
    try {
      const profile = await verifyAppleIdentityToken(identityToken, name);
      // refresh_token chỉ để thu hồi khi xóa tài khoản; thiếu key .p8 → null, không chặn.
      const appleRefreshToken =
        typeof authorizationCode === "string" && authorizationCode
          ? await exchangeAppleAuthorizationCode(authorizationCode)
          : null;
      const { user, created } = await upsertSocialUser(profile, "apple_app", termsMeta(req), {
        appleRefreshToken,
      });
      if (created) afterSocialSignup(user, "apple");
      loginFails.delete(failKey);
      res.json(await socialLoginResponse(user.id));
    } catch (err) {
      if (err instanceof SocialLoginError) {
        if (err.code === "INVALID_TOKEN") recordLoginFail(failKey);
        res.status(socialErrorStatus(err.code)).json({ error: err.message });
        return;
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// ============================================================
// GET /api/auth/shopee/callback — SHOPEE REDIRECT VỀ ĐÂY SAU KHI UỶ QUYỀN
//
// Endpoint CÔNG KHAI: Shopee mở bằng trình duyệt kèm ?code=&shop_id=&state=.
// Danh tính chủ shop nằm trong `state` (JWT đã ký lúc sinh URL), không dùng JWT
// đăng nhập. Xử lý xong thì redirect trình duyệt về trang Kênh bán của FE.
// ============================================================
router.get("/shopee/callback", async (req, res) => {
  // Luồng từ app mobile (state mang client=app) → nảy về deep link của app,
  // cùng bộ tham số với FE web (integrations/app-return.ts).
  const fromApp = decodeOauthStateClient(
    typeof req.query.state === "string" ? req.query.state : null
  ) === "app";
  const done = (params: Record<string, string>) => {
    if (fromApp) {
      res.redirect(appChannelsUrl(params));
      return;
    }
    const qs = new URLSearchParams(params).toString();
    res.redirect(`${FRONTEND_BASE_URL}/channels?${qs}`);
  };

  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const shopId = typeof req.query.shop_id === "string" ? req.query.shop_id : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";

    // Luồng uỷ quyền mới: đăng nhập bằng MAIN ACCOUNT sẽ trả main_account_id
    // thay cho shop_id — chưa hỗ trợ (cần đổi token cấp account rồi tách từng
    // shop). Hướng khách đăng nhập bằng tài khoản shop.
    if (!shopId && typeof req.query.main_account_id === "string" && req.query.main_account_id) {
      done({
        shopee: "error",
        msg: "Vui lòng đăng nhập bằng tài khoản shop (không dùng tài khoản chính/main account) rồi uỷ quyền lại",
      });
      return;
    }

    if (!code || !shopId) {
      done({ shopee: "error", msg: "Thiếu code hoặc shop_id từ Shopee" });
      return;
    }

    // TRẠM TRUNG CHUYỂN CHO DEV LOCAL (cùng cơ chế Lazada): redirect đăng ký
    // trên Console là domain Render, nhưng luồng có thể khởi phát từ app chạy
    // localhost — state khi đó ký bằng secret local nên Render không verify
    // được. Nếu state khai origin localhost (và khác FE của môi trường này)
    // thì bật nguyên `code`+`shop_id` về đó cho backend local đổi token;
    // ownerId lấy từ JWT đăng nhập ở local, không cần tin state. Origin đã
    // lọc chặt chỉ nhận localhost — không mở redirect bừa.
    const devOrigin = state ? decodeShopeeStateOrigin(state) : null;
    if (devOrigin && devOrigin !== FRONTEND_BASE_URL) {
      // App mobile chạy với backend dev local: bật code về app, app gọi
      // POST /shopee/connect ở backend local (cùng đường dev web).
      if (fromApp) {
        done({ shopee: "code", code, shop_id: shopId });
        return;
      }
      res.redirect(
        `${devOrigin}/channels?${new URLSearchParams({
          shopee: "code",
          code,
          shop_id: shopId,
        }).toString()}`
      );
      return;
    }

    const st = state ? verifyOauthState(state) : null;
    if (!st) {
      done({ shopee: "error", msg: "Phiên uỷ quyền hết hạn hoặc không hợp lệ" });
      return;
    }

    // targetChannelId (luồng Kết nối lại) → callback đối chiếu shop_id với gian
    // đích, tránh ghi token nhầm gian khi trình duyệt đăng nhập sai tài khoản.
    const saved = await handleShopeeCallback(st.ownerId, code, shopId, st.targetChannelId);
    // isNew LUÔN gửi ("1" gian vừa tạo / "0" gian đã có): FE chỉ nói câu "đang kéo
    // 3 tháng dữ liệu" với gian mới; thiếu tham số = backend bản cũ, FE giữ cách cũ.
    done({ shopee: "connected", shop: saved.shopName, isNew: saved.isNew ? "1" : "0" });
  } catch (err) {
    // Ghi log server-side để truy vết — redirect về FE chỉ mang được message ngắn.
    console.error("[shopee/callback] Lỗi xử lý callback:", err);
    done({ shopee: "error", msg: (err as Error).message });
  }
});

// ============================================================
// GET /api/auth/lazada/callback — LAZADA REDIRECT VỀ ĐÂY SAU KHI UỶ QUYỀN
//
// Endpoint CÔNG KHAI: Lazada mở bằng trình duyệt kèm ?code=&state=. Danh tính
// chủ shop nằm trong `state` (JWT đã ký lúc sinh URL). Callback đăng ký trên
// App Console là URL backend RENDER (Lazada bắt https) — luồng này chỉ chạy
// end-to-end trên bản deploy; test local dùng đường "dán code" ở routes/channels.
// ============================================================
router.get("/lazada/callback", async (req, res) => {
  // Luồng từ app mobile → nảy về deep link của app (như Shopee).
  const fromApp = decodeOauthStateClient(
    typeof req.query.state === "string" ? req.query.state : null
  ) === "app";
  const done = (params: Record<string, string>) => {
    if (fromApp) {
      res.redirect(appChannelsUrl(params));
      return;
    }
    const qs = new URLSearchParams(params).toString();
    res.redirect(`${FRONTEND_BASE_URL}/channels?${qs}`);
  };

  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";

    if (!code) {
      // Lazada từ chối ngay ở trang ủy quyền (vd seller chưa đăng ký gói với app
      // ISV) có thể trả ?error=&error_description= thay vì code — đưa nguyên văn
      // về FE, FE kèm hướng dẫn đăng ký gói.
      const err =
        (typeof req.query.error_description === "string" && req.query.error_description) ||
        (typeof req.query.error === "string" && req.query.error) ||
        "";
      done({ lazada: "error", msg: err ? `Lazada từ chối ủy quyền: ${err}` : "Thiếu code từ Lazada" });
      return;
    }

    // TRẠM TRUNG CHUYỂN CHO DEV LOCAL: callback đăng ký trên App Console là URL
    // Render, nhưng luồng có thể khởi phát từ app chạy localhost — state khi đó
    // ký bằng secret local nên Render không verify được. Nếu state khai origin
    // localhost (và khác FE của môi trường này) thì bật nguyên `code` về đó cho
    // backend local đổi token; ownerId lấy từ JWT đăng nhập ở local, không cần
    // tin state. Origin đã lọc chặt chỉ nhận localhost — không mở redirect bừa.
    const devOrigin = state ? decodeLazadaStateOrigin(state) : null;
    if (devOrigin && devOrigin !== FRONTEND_BASE_URL) {
      if (fromApp) {
        done({ lazada: "code", code });
        return;
      }
      res.redirect(
        `${devOrigin}/channels?${new URLSearchParams({ lazada: "code", code }).toString()}`
      );
      return;
    }

    // KHÔNG CÓ STATE = ủy quyền khởi phát TỪ PHÍA LAZADA (nút "use service" trên
    // Service Marketplace sau khi seller đăng ký gói, hoặc Console app ISV) —
    // Lazada nhảy thẳng về callback này mà không qua Hubsell nên không biết chủ
    // shop là ai. Không ném lỗi: bật code về trang Kênh bán, FE (đang đăng nhập)
    // mở popup với code điền sẵn, người dùng bấm xác nhận → đổi token bằng JWT
    // của chính họ (cùng đường /api/channels/lazada/connect của dev local).
    // Trình duyệt chưa đăng nhập Hubsell → trang login không giữ query, code
    // (sống ngắn) mất — FE nhắc bấm Kết nối gian hàng lại từ Hubsell là xong.
    if (!state) {
      done({ lazada: "code", code, via: "marketplace" });
      return;
    }

    const st = verifyLazadaOauthState(state);
    if (!st) {
      done({ lazada: "error", msg: "Phiên uỷ quyền hết hạn hoặc không hợp lệ — hãy bấm Kết nối gian hàng lại từ Hubsell" });
      return;
    }

    // targetChannelId (luồng Kết nối lại) → callback đối chiếu seller_id với
    // gian đích, tránh ghi token nhầm gian khi đăng nhập sai tài khoản Lazada.
    const saved = await handleLazadaCallback(st.ownerId, code, st.targetChannelId);
    // isNew: cùng quy ước với callback Shopee ở trên.
    done({ lazada: "connected", shop: saved.shopName, isNew: saved.isNew ? "1" : "0" });
  } catch (err) {
    // Ghi log server-side để truy vết — redirect về FE chỉ mang được message ngắn.
    console.error("[lazada/callback] Lỗi xử lý callback:", err);
    done({ lazada: "error", msg: (err as Error).message });
  }
});

export default router;
