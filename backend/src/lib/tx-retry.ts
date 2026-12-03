// Chạy lại một giao dịch khi database báo khóa chéo / xung đột ghi — dùng chung cho quầy và sổ nợ.
// Chỉ dùng cho giao dịch TỰ CHỐNG LẶP (có khóa duy nhất hoặc mốc đọc dưới khóa dòng): giao dịch hỏng đã lùi sạch.

import { Prisma } from "@prisma/client";

/** Database hủy giao dịch vì khóa chéo / xung đột ghi (Postgres 40P01, 40001; Prisma P2034). */
export function isTxConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2034") return true;
    const pg = (err.meta as { code?: unknown } | undefined)?.code;
    if (pg === "40P01" || pg === "40001") return true;
  }
  const message = err instanceof Error ? err.message : "";
  return /\b(40P01|40001)\b|deadlock detected/i.test(message);
}

/** Nghỉ ngắn, lệch ngẫu nhiên, để hai bên vừa khóa chéo không lao vào nhau lần nữa. */
export function txBackoff(attempt: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1) + Math.floor(Math.random() * 60)));
}

export function isUniqueViolation(err: unknown): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Chạy `run` tối đa `attempts` lượt; hết lượt mà vẫn xung đột → null (nơi gọi tự báo "hệ thống bận"). */
export async function retryTxConflict<T>(run: () => Promise<T>, attempts = 4): Promise<{ value: T } | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return { value: await run() };
    } catch (err) {
      if (!isTxConflict(err)) throw err;
      await txBackoff(attempt);
    }
  }
  return null;
}
