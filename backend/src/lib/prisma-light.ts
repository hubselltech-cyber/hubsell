// ============================================================
// BỂ KẾT NỐI CỦA LÀN NHẸ (28/12/2026, tầng C của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md).
//
// Bể riêng cho các câu kiểm đăng nhập / có gian chưa / đếm thông báo, để chúng không xếp hàng sau báo cáo trên bể chính.
// Bật bằng LIGHT_DB_POOL = số kết nối (đề nghị 2); không đặt = không có bể này, mọi thứ dùng bể chính như trước
// (đường lui: xóa biến). PrismaClient chỉ mở kết nối khi có câu đầu tiên, nên tiến trình không phục vụ request
// (worker) có nạp tệp này cũng không tốn kết nối nào.
//
// KHÔNG nhập tệp này ở nơi khác ngoài lib/light-lane.ts: mọi câu của làn phải đi qua `onLightLane`, nơi làn bận / hỏng
// thì tự rơi về bể chính. Có test rào (lib/__tests__/light-lane-fence.test.ts).
//
// Nằm ở tệp riêng chứ không trong lib/prisma.ts vì hàng trăm test giả lập lib/prisma chỉ với `{ prisma }`; thêm một
// export bắt buộc vào đó là làm đỏ hết các test ấy.
// ============================================================

import { PrismaClient } from "@prisma/client";

import { LIGHT_POOL_TIMEOUT_SEC, laneDatabaseUrl, lightPoolSize, lightStatementTimeoutMs } from "./db-url";

const globalForLight = globalThis as unknown as { prismaLight: PrismaClient | undefined };

/** Cỡ làn nhẹ theo LIGHT_DB_POOL (0 = tắt) và giới hạn mỗi câu của nó (0 = không đặt). */
export const lightLanePool = lightPoolSize();
export const lightLaneStatementTimeoutMs = lightLanePool > 0 ? lightStatementTimeoutMs() : 0;

const lightUrl = lightLanePool > 0 ? laneDatabaseUrl(lightLanePool, process.env, LIGHT_POOL_TIMEOUT_SEC, lightLaneStatementTimeoutMs) : undefined;

/** Bể của làn nhẹ; null = làn tắt (dùng bể chính). */
export const prismaLightOrNull: PrismaClient | null = lightUrl
  ? // `log: []`: lỗi của làn đã được `onLightLane` đếm và ghi vào dòng tổng 10 phút; để Prisma tự in thì mỗi lượt rơi
    // về bể chính là một khối lỗi dài trong log.
    (globalForLight.prismaLight ?? new PrismaClient({ log: [], datasourceUrl: lightUrl }))
  : null;

if (process.env.NODE_ENV !== "production" && prismaLightOrNull) globalForLight.prismaLight = prismaLightOrNull;
