import { PrismaClient } from "@prisma/client";
import { ingestPoolSize, laneDatabaseUrl, resolveDatabaseUrl } from "./db-url";

// Một instance PrismaClient dùng chung cho toàn app.
// Tránh tạo nhiều kết nối database khi code tự reload lúc dev.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  prismaIngest: PrismaClient | undefined;
};

// Giới hạn pool kết nối ghép vào DATABASE_URL lúc khởi động (lib/db-url.ts):
// mặc định connection_limit=5, pool_timeout=30 — chỉnh bằng DB_CONNECTION_LIMIT /
// DB_POOL_TIMEOUT, không phải sửa chuỗi bí mật trên Dashboard.
const databaseUrl = resolveDatabaseUrl();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["warn", "error"],
    ...(databaseUrl ? { datasourceUrl: databaseUrl } : {}),
  });

// LÀN WEBHOOK (26/12/2026, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md lát 1): bể kết nối riêng cho việc
// "ghi sự kiện của sàn + xếp việc" (services/webhook-inbox.ts), để báo cáo của khách chiếm hết bể chính
// thì webhook vẫn ghi được. Bật bằng INGEST_DB_POOL = số kết nối; không đặt = dùng bể chính như trước
// (đường lui: xóa biến). PrismaClient chỉ mở kết nối khi có câu đầu tiên, nên tiến trình không nhận
// webhook (worker) có tạo đối tượng này cũng không tốn kết nối nào.
const ingestPool = ingestPoolSize();
const ingestUrl = ingestPool > 0 ? laneDatabaseUrl(ingestPool) : undefined;

export const prismaIngest: PrismaClient = ingestUrl
  ? (globalForPrisma.prismaIngest ?? new PrismaClient({ log: ["warn", "error"], datasourceUrl: ingestUrl }))
  : prisma;

/** true = webhook đang đi làn riêng. */
export const ingestLaneEnabled = prismaIngest !== prisma;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  if (ingestLaneEnabled) globalForPrisma.prismaIngest = prismaIngest;
}
