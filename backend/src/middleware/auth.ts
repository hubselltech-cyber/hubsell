import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Role } from "@prisma/client";
import { onLightLane } from "../lib/light-lane";
import { prisma } from "../lib/prisma";
import { SERVER_BUSY_CODE } from "../lib/request-ledger";
import { notePoolTimeout } from "../lib/request-scoreboard";
import { admitAfterAuth } from "./request-gate";
import { runInRequestContext } from "../lib/request-context";
import { hasPermission } from "../config/permission-registry";
import { hasHqPermission } from "../config/platform-permission-registry";

// Khóa bí mật để ký token. Ở môi trường thật PHẢI đặt trong biến môi trường.
const JWT_SECRET = process.env.JWT_SECRET ?? "hubsell_dev_jwt_secret_change_me";
const TOKEN_EXPIRES_IN = "7d"; // token sống 7 ngày

// Request đã gắn thông tin người dùng sau khi xác thực
export interface AuthRequest extends Request {
  userId?: string; // id của chính người đang đăng nhập
  ownerId?: string; // id CHỦ SHOP — mọi dữ liệu đều thuộc về chủ shop.
  // Với Admin: ownerId = userId. Với Staff: ownerId = id của chủ shop.
  userRole?: Role;
  // Email của CHÍNH người đăng nhập (null với nhân viên "chủ/nhânviên" không
  // email) — dùng cho các cổng thí điểm theo tài khoản (vd module Hóa đơn & Thuế).
  userEmail?: string | null;
  // Quản trị NỀN TẢNG Hubsell (cờ trên User, không thuộc enum Role) — chỉ dùng
  // để gác nhóm API /api/admin, không ảnh hưởng phân quyền dữ liệu shop.
  isPlatformAdmin?: boolean;
  // Phạm vi gian hàng: null = xem TẤT CẢ; mảng = chỉ các gian này (kể cả mảng rỗng).
  // ADMIN luôn null; nhân viên luôn là mảng (lấy từ StaffChannel).
  allowedChannelIds?: string[] | null;
  // Cây phân quyền của NHÂN VIÊN — mảng khóa lá từ permission-registry.
  // ĐỌC TƯƠI TỪ DB MỖI REQUEST (không nhét vào JWT): chủ shop đổi quyền là
  // request kế tiếp có hiệu lực ngay, không chờ token 7 ngày hết hạn.
  permissions?: string[];
}

/**
 * Ai được xem số liệu tài chính (giá vốn, lợi nhuận, chi phí vận hành)?
 * Chủ shop, và nhân viên được cấp BẤT KỲ quyền Tài chính nào — triết lý
 * "tick gì thấy nấy" (anh Trung chốt 10/08): đã tin giao mảng Tài chính thì
 * không giấu lãi/lỗ nửa vời nữa.
 */
export function canSeeFinancials(req: AuthRequest): boolean {
  return (
    req.userRole === Role.ADMIN ||
    hasPermission(req.permissions ?? [], "finance")
  );
}

// Tạo token đăng nhập cho một user
export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: TOKEN_EXPIRES_IN });
}

// Middleware: chặn mọi request chưa đăng nhập + nạp vai trò và phạm vi dữ liệu
export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Bạn chưa đăng nhập" });
    return;
  }

  // BƯỚC 1 — kiểm chữ ký token. Chỉ lỗi Ở ĐÂY mới là "phiên không hợp lệ" (401 → app đăng xuất).
  let userId: string;
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET) as jwt.JwtPayload;
    if (!payload.sub) throw new Error("Token thiếu thông tin user");
    userId = String(payload.sub);
  } catch {
    res.status(401).json({ error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn" });
    return;
  }

  // BƯỚC 2 — đọc tài khoản. Lỗi ở đây là lỗi DATABASE (quá tải, hết kết nối), KHÔNG phải phiên hỏng:
  // trả 503 để app báo "máy chủ bận" và giữ nguyên phiên. Bản cũ gộp chung một khối catch → 25/11/2026
  // database cạn Disk IO, mọi request nhận 401 và web / app đẩy khách ra màn đăng nhập
  // (docs/DONG-BO-GIAI-DOAN-3.md mục 8.8).
  // Hai câu đọc của chốt này đi LÀN NHẸ (lib/light-lane.ts): báo cáo của shop khác có chiếm hết bể chính thì việc
  // kiểm đăng nhập vẫn có chỗ. Làn tắt / bận / hỏng thì tự chạy trên bể chính như trước.
  try {
    const user = await onLightLane("auth.user", (db) =>
      db.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          role: true,
          ownerId: true,
          isPlatformAdmin: true,
          permissions: true,
          lastActiveAt: true,
          deletedAt: true,
        },
      })
    );
    // Đã tự xóa tài khoản trong app → token cũ còn hạn cũng không được vào.
    if (!user || user.deletedAt) {
      res.status(401).json({ error: "Tài khoản không còn tồn tại" });
      return;
    }

    // Dấu chân hoạt động cho chỉ số MAU/WAU (Báo cáo nhà đầu tư): chạm tối đa
    // 1 lần/6 giờ và KHÔNG await — request không gánh thêm độ trễ, lỗi ghi
    // (mất mạng thoáng qua) cũng không được phép làm hỏng xác thực.
    const SIX_HOURS = 6 * 60 * 60 * 1000;
    if (!user.lastActiveAt || Date.now() - user.lastActiveAt.getTime() > SIX_HOURS) {
      prisma.user
        .update({ where: { id: user.id }, data: { lastActiveAt: new Date() } })
        .catch(() => {});
    }

    req.userId = user.id;
    req.ownerId = user.ownerId ?? user.id; // Nhân viên dùng chung dữ liệu của chủ shop
    req.userRole = user.role;
    req.userEmail = user.email;
    req.isPlatformAdmin = user.isPlatformAdmin;
    req.permissions = user.permissions;

    // PHẠM VI GIAN HÀNG:
    // - ADMIN     : toàn bộ gian hàng của shop
    // - Nhân viên : đúng những gian được phân công trong StaffChannel. Chưa phân
    //   công gian nào thì chưa thấy đơn nào; mở sẵn toàn shop cho một tài khoản
    //   chưa cấu hình là mặc định nguy hiểm, thà để trống rồi báo chủ shop.
    //   (Nhân viên kiểu cũ SALES/WAREHOUSE đã XÓA HẲN trong migration 10/08 —
    //    chỉ là tài khoản test; mọi nhân viên từ nay đều là SALES nhánh này.)
    if (user.role === Role.SALES) {
      const perms = await onLightLane("auth.staffChannels", (db) =>
        db.staffChannel.findMany({
          where: { staffId: user.id },
          select: { channelId: true },
        })
      );
      req.allowedChannelIds = perms.map((p) => p.channelId);
    } else {
      req.allowedChannelIds = null;
    }

    // Cổng công bằng theo shop (lát 2 chặn lây, middleware/request-gate.ts): việc nặng của shop nào xếp hàng
    // trong hàng của shop đó. REQUEST_GATE_MODE trống = gọi thẳng next() như trước.
    // Từ đây trở đi là "request của shop này": mở ngữ cảnh để tầng gọi database chia ngân sách kết nối theo shop
    // (lib/db-budget.ts). Mở TRƯỚC cổng để phần chờ ở cổng và handler chạy sau đó đều nằm trong ngữ cảnh.
    // Ngữ cảnh chỉ là dữ liệu cho việc đếm: thiếu đường dẫn thì để trống, KHÔNG được làm hỏng bước đăng nhập.
    const path = String(req.originalUrl || req.url || "").split("?")[0];
    runInRequestContext({ ownerKey: req.ownerId, path }, () => admitAfterAuth(req, res, next));
  } catch (err) {
    replyServerBusy(res, "requireAuth", err);
  }
}

/**
 * Database không trả lời kịp trong một chốt kiểm tra (P2024 hết kết nối trong bể, P2028, mất mạng tới DB):
 * trả 503 + Retry-After, cùng mã SERVER_BUSY mà giao diện đã biết. Không ném tiếp — middleware `async`
 * của Express 4 ném lỗi là thành unhandled rejection và CẢ TIẾN TRÌNH thoát (25/11/2026: web tự thoát
 * 22:07:15 và 22:11:30 vì `requireChannel` gặp P2024).
 */
function replyServerBusy(res: Response, where: string, err: unknown): void {
  const e = err as { code?: string; message?: string };
  notePoolTimeout(err, Date.now(), res.req?.originalUrl);
  const lastLine = String(e?.message ?? err).trim().split(/\r?\n/).pop() ?? "";
  console.error(`[Auth] ${where}: database không trả lời (${e?.code ?? "?"}) — ${lastLine.slice(0, 200)}`);
  if (res.headersSent) return;
  res.setHeader("Retry-After", "10");
  res.status(503).json({
    error: "Máy chủ đang bận. Vui lòng thử lại sau ít giây.",
    code: SERVER_BUSY_CODE,
  });
}

// Middleware: bắt buộc shop đã kết nối ít nhất 1 gian hàng (Onboarding guard).
// Nếu chưa có kênh nào → chặn API dữ liệu và yêu cầu kết nối trước.
export async function requireChannel(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  let count: number;
  try {
    count = await onLightLane("auth.channelCount", (db) => db.channel.count({ where: { userId: req.ownerId! } }));
  } catch (err) {
    replyServerBusy(res, "requireChannel", err);
    return;
  }
  if (count === 0) {
    res.status(409).json({
      error:
        "Bạn cần kết nối ít nhất một gian hàng trước khi sử dụng tính năng này.",
      code: "NO_CHANNEL",
    });
    return;
  }
  next();
}

// Middleware: chỉ cho phép ADMIN (chủ shop) đi tiếp
export function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (req.userRole !== Role.ADMIN) {
    res.status(403).json({ error: "Bạn không có quyền truy cập" });
    return;
  }
  next();
}

// Middleware: chỉ cho phép QUẢN TRỊ NỀN TẢNG (cờ isPlatformAdmin) đi tiếp.
// Trả 403 y hệt các chặn quyền khác — không tiết lộ khu /admin tồn tại.
// Vẫn giữ cho các endpoint GHI/SỬA tương lai của khu /admin: nhân viên điều
// hành chỉ được ĐỌC qua requirePlatformPermission bên dưới.
export function requirePlatformAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.isPlatformAdmin) {
    res.status(403).json({ error: "Bạn không có quyền truy cập" });
    return;
  }
  next();
}

/**
 * Middleware PHÂN QUYỀN KHU ĐIỀU HÀNH HUBSELL (/api/admin): cho đi tiếp khi
 *  - chính user mang cờ isPlatformAdmin (chủ nền tảng), hoặc
 *  - user là NHÂN VIÊN ĐIỀU HÀNH: chủ của họ mang cờ isPlatformAdmin VÀ họ được
 *    cấp lá hq.* khớp `keys` (cây ở platform-permission-registry.ts).
 *
 * Cờ của CHỦ đọc tươi từ DB mỗi request (giống triết lý permissions trong
 * requireAuth) — thu hồi cờ là nhân viên mất quyền ngay. Nhân viên shop thường
 * không bao giờ qua được: quyền của họ toàn khóa shop, không có lá hq.* nào.
 */
export function requirePlatformPermission(...keys: string[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      if (req.isPlatformAdmin) {
        next();
        return;
      }
      if (req.ownerId && req.ownerId !== req.userId) {
        const perms = req.permissions ?? [];
        if (keys.some((k) => hasHqPermission(perms, k))) {
          const ownerId = req.ownerId;
          const owner = await onLightLane("auth.platformOwner", (db) =>
            db.user.findUnique({
              where: { id: ownerId },
              select: { isPlatformAdmin: true },
            })
          );
          if (owner?.isPlatformAdmin) {
            next();
            return;
          }
        }
      }
      res.status(403).json({
        error: "Bạn không có quyền truy cập chức năng này",
        code: "PERMISSION_DENIED",
      });
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Middleware: chỉ cho phép các vai trò được liệt kê đi tiếp.
 * Dùng để chặn nguyên một nhóm API theo vai trò ngay từ tầng định tuyến, thay vì
 * rải câu lệnh kiểm tra vai trò trong từng controller rồi bỏ sót một chỗ.
 */
export function requireRole(...roles: Role[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.userRole || !roles.includes(req.userRole)) {
      res.status(403).json({ error: "Bạn không có quyền truy cập" });
      return;
    }
    next();
  };
}

/**
 * Middleware PHÂN QUYỀN TÍNH NĂNG: cho đi tiếp khi là CHỦ SHOP, hoặc nhân viên
 * có BẤT KỲ quyền nào trong danh sách `keys` (lá khớp đúng lá; nhóm khớp mọi lá
 * con — xem hasPermission). Gác ở TẦNG MOUNT app.ts để "bẻ khóa URL" gọi thẳng
 * API chết ngay tầng cửa; route lẻ cần mịn hơn thì gắn thêm chính hàm này ở
 * cấp route trong router con.
 *
 * Trả 403 kèm code PERMISSION_DENIED — FE bắt code này để refetch /me và cập
 * nhật sidebar khi chủ shop rút quyền giữa phiên làm việc của nhân viên.
 */
export function requirePermission(...keys: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (req.userRole === Role.ADMIN) {
      next();
      return;
    }
    const perms = req.permissions ?? [];
    if (keys.some((k) => hasPermission(perms, k))) {
      next();
      return;
    }
    res.status(403).json({
      error: "Bạn không có quyền truy cập chức năng này",
      code: "PERMISSION_DENIED",
    });
  };
}
