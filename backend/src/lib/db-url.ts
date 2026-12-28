// ============================================================
// GIỚI HẠN POOL KẾT NỐI DB — ghép vào DATABASE_URL lúc khởi động (M1, 27/09/2026).
//
// Prisma mặc định mở connection_limit = số CPU × 2 + 1. Trên Render, os.cpus()
// trả số CPU của MÁY CHỦ (không phải 0,5 CPU của gói) → mỗi tiến trình có thể
// mở 17+ kết nối, trong khi Session pooler Supabase (compute Micro) chỉ có
// pool_size 15 về Postgres. Web + worker tách riêng mà không giới hạn thì
// tranh nhau pool giờ cao điểm. Ghép ở đây thay vì sửa tay chuỗi bí mật trên
// Dashboard: đổi số chỉ cần đặt env DB_CONNECTION_LIMIT / DB_POOL_TIMEOUT.
// Chuỗi đã có sẵn tham số thì GIỮ NGUYÊN (người vận hành đặt tay thắng).
//
// CÔNG TẮC KHẨN bộ nhớ database (01/10/2026): Prisma giữ lại các câu lệnh đã
// chuẩn bị cho TỪNG kết nối (statement_cache_size, Prisma mặc định 100), và
// Postgres giữ bộ nhớ cho từng câu ấy tới khi kết nối đóng. 30/09/2026 câu ghi
// sổ cái hàng nghìn tham số làm một kết nối giữ ~350 MB (đo trên DB dev), compute
// Micro 1 GB hết bộ nhớ. Câu ghi đã sửa (services/order-ledger.ts
// LedgerWriteStyle); biến DB_STATEMENT_CACHE_SIZE để hạ con số này mà không
// phải sửa mã khi bộ nhớ database phình lại vì một câu lệnh khác cùng kiểu.
// KHÔNG đặt biến → không ghép gì, Prisma dùng mặc định của nó. Đặt 0 = không giữ
// câu nào (mỗi câu database phân tích + lập kế hoạch lại, tốn thêm CPU).
// ============================================================

export const DEFAULT_DB_CONNECTION_LIMIT = 5;
export const DEFAULT_DB_POOL_TIMEOUT_SEC = 30;

export function withPoolParams(
  url: string | undefined,
  opts: { connectionLimit?: number; poolTimeoutSec?: number; statementCacheSize?: number } = {}
): string | undefined {
  if (!url) return url;
  const limit = normalizePositiveInt(opts.connectionLimit, DEFAULT_DB_CONNECTION_LIMIT);
  const timeout = normalizePositiveInt(opts.poolTimeoutSec, DEFAULT_DB_POOL_TIMEOUT_SEC);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url; // chuỗi lạ (VD file:) — không đụng
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) return url;
  if (!parsed.searchParams.has("connection_limit")) {
    parsed.searchParams.set("connection_limit", String(limit));
  }
  if (!parsed.searchParams.has("pool_timeout")) {
    parsed.searchParams.set("pool_timeout", String(timeout));
  }
  if (opts.statementCacheSize !== undefined && !parsed.searchParams.has("statement_cache_size")) {
    parsed.searchParams.set("statement_cache_size", String(opts.statementCacheSize));
  }
  return parsed.toString();
}

/** Đọc số dương từ env; thiếu/sai → mặc định. */
export function normalizePositiveInt(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Đọc số nguyên KHÔNG ÂM từ env (0 hợp lệ); thiếu/sai → undefined (không ghép tham số). */
export function normalizeNonNegativeInt(v: unknown): number | undefined {
  if (v === undefined || v === null || String(v).trim() === "") return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** DATABASE_URL đã ghép giới hạn pool theo env — nguồn duy nhất cho PrismaClient. */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return withPoolParams(env.DATABASE_URL, {
    connectionLimit: normalizePositiveInt(env.DB_CONNECTION_LIMIT, DEFAULT_DB_CONNECTION_LIMIT),
    poolTimeoutSec: normalizePositiveInt(env.DB_POOL_TIMEOUT, DEFAULT_DB_POOL_TIMEOUT_SEC),
    statementCacheSize: normalizeNonNegativeInt(env.DB_STATEMENT_CACHE_SIZE),
  });
}

// ============================================================
// LÀN KẾT NỐI RIÊNG (26/12/2026, lát 1 của docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md).
//
// Web có MỘT bể kết nối cho khách, báo cáo và webhook của sàn. Vài báo cáo dài chiếm hết bể là webhook
// không mở nổi giao dịch trong 2 giây (P2028) và bị trả 500 — 800–1.200 lượt mỗi ngày (đo 20–25/12/2026).
// Một làn = một PrismaClient thứ hai, cùng database, bể riêng nhỏ; việc của làn nào chỉ chờ việc của làn đó.
// ============================================================

/** Trần số kết nối của một làn. Bộ gộp Supabase đang cho 30 kết nối cho cả web + worker (đo 26/12/2026: dùng 14). */
export const MAX_LANE_POOL = 10;

/** Số kết nối của làn webhook theo INGEST_DB_POOL. 0 = không tách làn (webhook dùng bể chính như trước). */
export function ingestPoolSize(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.INGEST_DB_POOL);
  return Number.isInteger(n) && n >= 1 && n <= MAX_LANE_POOL ? n : 0;
}

/**
 * Chuỗi kết nối của một làn: như bể chính nhưng `connection_limit = limit`. Khác withPoolParams ở chỗ
 * ĐÈ con số có sẵn trong chuỗi — DATABASE_URL trên máy chủ có thể đã mang connection_limit của bể chính,
 * giữ nguyên thì làn sẽ to bằng bể chính.
 */
export function laneDatabaseUrl(
  limit: number,
  env: NodeJS.ProcessEnv = process.env,
  /** Đè hạn chờ của bể (giây). Bỏ trống = giữ như bể chính. */
  poolTimeoutSec?: number,
  /** Giới hạn thời gian một câu lệnh trên làn (mili giây), gửi qua tham số `options` lúc mở kết nối. 0 / bỏ trống = không đặt. */
  statementTimeoutMs?: number
): string | undefined {
  const base = resolveDatabaseUrl(env);
  if (!base) return base;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return base;
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) return base;
  parsed.searchParams.set("connection_limit", String(limit));
  if (poolTimeoutSec !== undefined) parsed.searchParams.set("pool_timeout", String(poolTimeoutSec));
  if (statementTimeoutMs && statementTimeoutMs > 0) {
    // Giữ nguyên `options` có sẵn (nếu có), nối thêm cài đặt của làn.
    const prev = parsed.searchParams.get("options");
    parsed.searchParams.set("options", `${prev ? `${prev} ` : ""}-c statement_timeout=${Math.trunc(statementTimeoutMs)}`);
  }
  return parsed.toString();
}

/**
 * Cỡ làn kết nối của một SẢN PHẨM theo biến môi trường của nó (lát S2 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md),
 * ví dụ PACKING_DB_POOL. 0 = không tách làn (sản phẩm dùng bể chính như trước; đường lui = xóa biến).
 */
/** Giới hạn thời gian câu lệnh của làn một sản phẩm theo biến môi trường của nó: 100–600.000 ms; ngoài khoảng / trống = 0 (không đặt). */
export function productStatementTimeoutMs(envName: string, env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env[envName]);
  return Number.isInteger(n) && n >= 100 && n <= 600_000 ? n : 0;
}

export function productPoolSize(envName: string, env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env[envName]);
  return Number.isInteger(n) && n >= 1 && n <= MAX_LANE_POOL ? n : 0;
}

// ============================================================
// LÀN NHẸ (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md = lát 3 của bản chặn lây).
//
// Hai cú nghẽn 28/12/2026 (15:05 và 18:01): vài shop mở loạt báo cáo, bể chính 5 kết nối kín, và câu kiểm đăng nhập
// của MỌI shop khác xếp hàng sau các báo cáo đó (auth/me chờ 35–120 giây). Làn nhẹ = bể riêng nhỏ cho đúng các câu
// "ai đang gọi, có gian chưa, mấy thông báo chưa đọc": chúng không còn đứng chung hàng với báo cáo.
//
// Làn này là nơi MỌI request đi qua, nên một câu chậm lọt vào là cả hệ thống đứng. Hai rào:
//   · chờ lấy kết nối tối đa LIGHT_POOL_TIMEOUT_SEC rồi rơi về bể chính (lib/light-lane.ts);
//   · mỗi câu trên làn bị database cắt sau LIGHT_STATEMENT_TIMEOUT_MS (đặt lúc mở kết nối), rồi cũng rơi về bể chính.
// Tức tệ nhất là thêm vài giây rồi chạy y như khi chưa có làn. Hai con số là MẶC ĐỊNH TỰ CHỌN, chưa có nguồn ngoài:
// câu của làn bình thường 1–5 mili giây, nên 3 và 5 giây là "chắc chắn có chuyện" chứ không phải "hơi chậm".
// ============================================================

/** Chờ lấy kết nối của làn nhẹ tối đa bấy nhiêu giây rồi rơi về bể chính. */
export const LIGHT_POOL_TIMEOUT_SEC = 3;
/** Database cắt một câu trên làn nhẹ sau bấy nhiêu mili giây. */
export const LIGHT_STATEMENT_TIMEOUT_MS = 5_000;

/** Số kết nối của làn nhẹ theo LIGHT_DB_POOL. 0 = không tách làn (đường lui: xóa biến). */
export function lightPoolSize(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.LIGHT_DB_POOL);
  return Number.isInteger(n) && n >= 1 && n <= MAX_LANE_POOL ? n : 0;
}

/**
 * Giới hạn thời gian một câu trên làn nhẹ: LIGHT_DB_STATEMENT_TIMEOUT_MS, 100–60.000; "0" = không đặt (đường lui nếu
 * bộ gộp kết nối không nhận tham số `options`); trống / sai = mặc định.
 */
export function lightStatementTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.LIGHT_DB_STATEMENT_TIMEOUT_MS ?? "").trim();
  if (raw === "0") return 0;
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 100 && n <= 60_000 ? n : LIGHT_STATEMENT_TIMEOUT_MS;
}
