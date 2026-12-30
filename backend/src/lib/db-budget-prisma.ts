// ============================================================
// GẮN NGÂN SÁCH KẾT NỐI VÀO PRISMA (30/12/2026, lát C4 + C5 — luật ở lib/db-budget.ts).
//
// Điểm chặn là `$extends` → `query.$allOperations`: đo ở máy với Prisma 6.19.3 (docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md
// mục 17.4) nó thấy mọi câu của model, câu SQL tay, và cả câu trong giao dịch; thêm khoảng 0,01 mili giây mỗi câu.
//
// "Câu này có nằm trong giao dịch không" đọc từ `__internalParams.transaction` — trường NỘI BỘ của Prisma, không có
// trong tài liệu. Vì vậy có test (`__tests__/db-budget-prisma-db.test.ts`) chạy giao dịch thật và đỏ nếu trường này
// biến mất sau một lần nâng Prisma: lúc đó câu trong giao dịch sẽ bị xếp hàng và tự khóa mình, KHÔNG được bật `on`.
//
// Bản đã bọc được trả về với kiểu PrismaClient để 273 tệp đang nhập `lib/prisma` không phải đổi. Khác biệt thật của
// bản bọc: không có `$on` (mã không dùng). Bọc hay không quyết định LÚC KHỞI ĐỘNG bằng biến DB_BUDGET_WRAP=1 (mặc định
// không bọc = đúng đối tượng cũ); đã bọc rồi thì chế độ tắt / bóng / bật đổi được lúc đang chạy (DB_BUDGET_MODE).
// ============================================================

import type { PrismaClient } from "@prisma/client";

import { processDbBudget, type DbBudget } from "./db-budget";
import { currentRequestContext } from "./request-context";

/** true = bọc bể chính lúc khởi động. Đọc một lần; đổi phải khởi động lại. */
export function dbBudgetWrapEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DB_BUDGET_WRAP === "1";
}

/** Câu đang chạy có nằm trong một giao dịch (dạng callback hoặc dạng mảng) không. */
export function isInTransaction(params: unknown): boolean {
  return Boolean((params as { __internalParams?: { transaction?: unknown } } | undefined)?.__internalParams?.transaction);
}

export function wrapWithDbBudget(client: PrismaClient, budget: DbBudget = processDbBudget): PrismaClient {
  const wrapped = client.$extends({
    name: "db-budget",
    query: {
      $allOperations(params) {
        return budget.run(currentRequestContext(), isInTransaction(params), () => params.query(params.args));
      },
    },
  });
  return wrapped as unknown as PrismaClient;
}

const LOG_WINDOW_MS = 10 * 60 * 1000;

/** Bật dòng tổng `[Bể chính]` mỗi 10 phút (timer unref). Chỉ gọi khi bể đã được bọc. */
export function startDbBudgetLog(budget: DbBudget = processDbBudget, log: (line: string) => void = console.log): void {
  setInterval(() => {
    const line = budget.drainLine();
    if (line) log(line);
  }, LOG_WINDOW_MS).unref();
}
