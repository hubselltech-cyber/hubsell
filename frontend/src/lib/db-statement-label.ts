/**
 * NHÃN DỄ ĐỌC cho một câu lệnh database (thẻ HQ "Câu lệnh đọc đĩa nhiều nhất", lát 4.0 — 11/12/2026).
 *
 * Thẻ hiện câu SQL do Postgres ghi lại (hằng số đã thành $n) — người xem không đọc SQL vẫn cần biết
 * "việc gì, đụng bảng nào". Hàm này chỉ ĐOÁN TỪ CHỮ của câu lệnh:
 *   · vài câu đã lần ra nơi gọi trong mã (đo 11/12) thì gọi đúng tên việc;
 *   · còn lại: động từ đầu câu + bảng đầu tiên thấy sau FROM / INTO / UPDATE.
 * Nhãn là gợi ý để nhận mặt; câu đầy đủ luôn xem được khi bấm vào dòng.
 */

export interface StatementLabel {
  /** Tên việc, vd "Đọc · Order". */
  title: string;
  /** Nơi gọi trong mã, khi đã biết chắc. */
  origin?: string;
}

/** Câu đã lần ra nơi gọi (docs/HQ-SUC-KHOE.md mục 11/12/2026). Thứ tự = ưu tiên. */
const KNOWN: { test: RegExp; label: StatementLabel }[] = [
  {
    test: /^WITH selling AS\b/i,
    label: { title: "Cảnh báo vận hành · sắp hết hàng", origin: "services/ops-alerts.ts (detectStockouts)" },
  },
  {
    test: /^WITH lines AS MATERIALIZED\b[\s\S]*"OrderItem"/i,
    label: { title: "Giá vốn · điền vào dòng đơn", origin: "lib/cost-price.ts" },
  },
  {
    test: /^WITH lock AS MATERIALIZED \(SELECT pg_try_advisory_xact_lock/i,
    label: { title: "Hàng đợi · việc định kỳ của pg-boss", origin: "pg-boss (supervise)" },
  },
];

const VERB: Record<string, string> = {
  SELECT: "Đọc",
  INSERT: "Thêm",
  UPDATE: "Sửa",
  DELETE: "Xóa",
  WITH: "Câu ghép",
};

/** Bảng riêng pg-boss đặt cho một hàng đợi: `pgboss.j` + 56 ký tự hex. */
const PGBOSS_QUEUE_TABLE = /^pgboss\.j[0-9a-f]{40,}$/i;

/** Bảng đầu tiên sau FROM / INTO / UPDATE (bỏ qua `FROM (` của câu lồng). null = không thấy. */
export function firstTable(sql: string): string | null {
  const m = /\b(?:FROM|INTO|UPDATE)\s+((?:"?[A-Za-z_][\w$]*"?\s*\.\s*)?"?[A-Za-z_][\w$]*"?)/i.exec(sql);
  if (!m) return null;
  const name = m[1].replace(/["\s]/g, "").replace(/^public\./i, "");
  if (PGBOSS_QUEUE_TABLE.test(name)) return "pgboss (bảng riêng của một hàng đợi)";
  return name;
}

export function describeStatement(sample: string): StatementLabel {
  const sql = sample.replace(/^(\s|\/\*[\s\S]*?\*\/|--[^\n]*\n)+/, "");
  for (const k of KNOWN) if (k.test.test(sql)) return k.label;

  const first = (/^[A-Za-z]+/.exec(sql)?.[0] ?? "").toUpperCase();
  const verb = VERB[first] ?? "Lệnh";
  const table = firstTable(sql);
  const title = table ? `${verb} · ${table}` : first ? `${verb} · ${first}` : verb;
  return /\bpgboss\./i.test(sql) ? { title, origin: "pg-boss" } : { title };
}
