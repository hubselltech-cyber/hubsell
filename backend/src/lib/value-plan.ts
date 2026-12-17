// ============================================================
// ÉP POSTGRES LẬP KẾ HOẠCH THEO GIÁ TRỊ THẬT (18/12/2026 — docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.12 (i))
//
// Prisma gửi câu lệnh chuẩn bị sẵn, mọi giá trị là tham số. Chạy vài lượt trên cùng kết nối, Postgres có thể chuyển
// sang "kế hoạch chung" — lập một lần, KHÔNG nhìn giá trị. Với cột lệch hẳn về một giá trị (97 % đơn có
// returnStatus = NONE), kế hoạch chung đoán "returnStatus IN (6 trạng thái hoàn)" là MỌI đơn nên bỏ chỉ mục. Đo
// production cùng một câu, cùng chỉ mục: kế hoạch chung 3.478 ms / 9.211 trang, theo giá trị thật 20 ms / 480 trang.
//
// Dùng khi: câu Prisma lọc theo cột lệch + có chỉ mục riêng cho phần hiếm. Câu viết SQL tay thì viết thẳng hằng vào câu
// (như complaintDueCandidateSql), không cần tệp này.
//
// Các câu chạy LẦN LƯỢT trên MỘT kết nối (web chỉ có 5). Dùng dạng mảng của $transaction: chờ kết nối theo hạn của bể
// (30 giây), không dính hạn 2 giây của giao dịch tương tác (P2028).
// ============================================================

import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type Queries = Record<string, Prisma.PrismaPromise<unknown> | null>;

/** Chạy các câu Prisma trong một giao dịch, lập kế hoạch theo giá trị thật. Mục `null` = lượt này không cần câu đó → trả `null`. */
export async function withValuePlan<T extends Queries>(queries: T): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const wanted = Object.entries(queries).filter((e): e is [string, Prisma.PrismaPromise<unknown>] => e[1] !== null);
  const [, ...results] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`,
    ...wanted.map(([, q]) => q),
  ]);
  const byKey = new Map(wanted.map(([key], i) => [key, results[i]]));
  return Object.fromEntries(Object.keys(queries).map((key) => [key, byKey.get(key) ?? null])) as {
    [K in keyof T]: Awaited<T[K]>;
  };
}
