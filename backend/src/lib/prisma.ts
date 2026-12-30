import { PrismaClient } from "@prisma/client";
import { productBudget } from "../config/products";
import { dbBudgetWrapEnabled, startDbBudgetLog, wrapWithDbBudget } from "./db-budget-prisma";
import { ingestPoolSize, laneDatabaseUrl, productPoolSize, productStatementTimeoutMs, resolveDatabaseUrl } from "./db-url";

// Một instance PrismaClient dùng chung cho toàn app.
// Tránh tạo nhiều kết nối database khi code tự reload lúc dev.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  prismaIngest: PrismaClient | undefined;
  prismaPacking: PrismaClient | undefined;
};

// Giới hạn pool kết nối ghép vào DATABASE_URL lúc khởi động (lib/db-url.ts):
// mặc định connection_limit=5, pool_timeout=30 — chỉnh bằng DB_CONNECTION_LIMIT /
// DB_POOL_TIMEOUT, không phải sửa chuỗi bí mật trên Dashboard.
const databaseUrl = resolveDatabaseUrl();

const basePrisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["warn", "error"],
    ...(databaseUrl ? { datasourceUrl: databaseUrl } : {}),
  });

// NGÂN SÁCH KẾT NỐI THEO SHOP (30/12/2026, lát C4 + C5 — lib/db-budget.ts): khi khởi động với DB_BUDGET_WRAP=1 thì bể
// chính được bọc một lớp đếm / xếp hàng theo chủ shop của request đang chạy. Không đặt biến = xuất đúng đối tượng cũ,
// không khác gì trước. Các làn riêng (webhook, nhẹ, Packing) KHÔNG bọc: chúng có bể riêng và luật riêng.
export const mainPoolBudgeted = dbBudgetWrapEnabled();
export const prisma: PrismaClient = mainPoolBudgeted ? wrapWithDbBudget(basePrisma) : basePrisma;
if (mainPoolBudgeted) startDbBudgetLog();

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

// LÀN CỦA HUBSELL PACKING (27/12/2026, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md lát S2): sản phẩm con KHÔNG dùng bể
// chính. Đo 27/12 (mục 16 của bản thiết kế): Packing bị dội thì mọi màn của Hubsell chậm theo vì chung một bể.
// Bật bằng PACKING_DB_POOL = số kết nối (đề nghị 2); không đặt = dùng bể chính như trước (đường lui: xóa biến).
// Làn này chờ ngắn (3 giây thay vì 30): hết chỗ thì Packing nhận "bận" sớm, không dồn hàng chục giây.
// Mọi tệp trong services/pack-video/ nhập `prismaPacking` — có test rào (services/pack-video/__tests__/lane-fence.test.ts).
const packingBudget = productBudget("packing");
const packingPool = productPoolSize(packingBudget.dbPoolEnv);
const packingUrl =
  packingPool > 0
    ? laneDatabaseUrl(
        packingPool,
        process.env,
        packingBudget.dbPoolTimeoutSec,
        productStatementTimeoutMs(packingBudget.statementTimeoutEnv)
      )
    : undefined;

export const prismaPacking: PrismaClient = packingUrl
  ? (globalForPrisma.prismaPacking ?? new PrismaClient({ log: ["warn", "error"], datasourceUrl: packingUrl }))
  : prisma;

/** true = Packing đang đi làn riêng. */
export const packingLaneEnabled = prismaPacking !== prisma;
/** Cỡ làn Packing đang chạy (0 = dùng chung bể chính). */
export const packingLanePool = packingLaneEnabled ? packingPool : 0;

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = basePrisma;
  if (ingestLaneEnabled) globalForPrisma.prismaIngest = prismaIngest;
  if (packingLaneEnabled) globalForPrisma.prismaPacking = prismaPacking;
}
