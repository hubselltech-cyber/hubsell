// ============================================================
// HÀNG RÀO: không dùng `_count` QUAN HỆ của Prisma (23/12/2026 — lib/relation-count.ts,
// docs/KIEN-TRUC-QUY-MO-TRIEU-DON.md mục 10.13).
//
// Vì sao: `_count: { select: { <quan hệ>: true } }` trong select / include và
// `orderBy: { <quan hệ>: { _count } }` bị Prisma dịch thành LEFT JOIN một câu con gom CẢ bảng con
// của MỌI shop. Đã dính hai lần: 28/10/2026 (danh sách gian, cạn Disk IO) và 23/12/2026 (màn
// "Sửa sản phẩm" đứng 46 giây). Lần hai là sửa thiết kế + rào, không vá từng chỗ nữa.
//
// Test đọc mã nguồn bằng trình phân tích của TypeScript (không dò chữ) nên phân biệt được:
//   · ĐƯỢC: `_count` của aggregate / groupBy (đếm trên chính bảng đang truy vấn, có WHERE).
//   · CẤM: `_count: { select: {...} }` ở bất kỳ đâu (kể cả hằng SELECT đặt ngoài câu truy vấn),
//          `_count: true` nằm ngoài aggregate / groupBy, và `_count: "asc" | "desc"`.
// Cần đếm dòng con thì thêm hàm vào lib/relation-count.ts (đếm theo danh sách id cha, đi chỉ mục).
// ============================================================

import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const BACKEND = join(__dirname, "..", "..", "..");
const ROOTS = ["src", "scripts"];

/**
 * Chỗ được giữ `_count` quan hệ — "tệp:quan hệ" kèm lý do. Điều kiện: bảng con KHÔNG lớn theo số đơn /
 * số sản phẩm, và câu hỏi đúng là "đếm cả bảng". Thêm mục mới = phải nói rõ bảng con lớn cỡ nào ở 50.000 khách.
 */
const ALLOWED: Record<string, string> = {
  "src/routes/admin-plans.ts:subscriptions":
    "HQ bảng giá: bảng cha vài gói, liệt kê MỌI gói kèm số thuê bao nên vốn phải gom cả bảng subscriptions; bảng này mỗi chủ shop đúng một dòng (50.000 khách = 50.000 dòng), chỉ người HQ gọi",
};

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) tsFiles(full, out);
    else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const nameOf = (n: ts.PropertyName | undefined) =>
  n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : "";

/** `_count` này có phải tham số trực tiếp của một câu aggregate / groupBy không. */
function isAggregateArg(prop: ts.PropertyAssignment): boolean {
  const call = prop.parent.parent;
  return (
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    ["aggregate", "groupBy"].includes(call.expression.name.text)
  );
}

interface Offender {
  key: string;
  where: string;
  why: string;
}

/** Xuất ra để test tự kiểm bằng mã mẫu. */
export function findRelationCounts(file: string, src: string): Offender[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const found: Offender[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && nameOf(node.name) === "_count") {
      const at = `${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      const init = node.initializer;
      if (ts.isObjectLiteralExpression(init)) {
        const select = init.properties.find((p) => ts.isPropertyAssignment(p) && nameOf(p.name) === "select");
        if (select && ts.isPropertyAssignment(select)) {
          const relations = ts.isObjectLiteralExpression(select.initializer)
            ? select.initializer.properties.map((p) => nameOf(p.name)).filter(Boolean)
            : ["?"];
          for (const r of relations) found.push({ key: `${file}:${r}`, where: at, why: `_count: { select: { ${r} } }` });
        }
      } else if (init.kind === ts.SyntaxKind.TrueKeyword) {
        if (!isAggregateArg(node)) found.push({ key: `${file}:*`, where: at, why: "_count: true ngoài aggregate / groupBy" });
      } else if (ts.isStringLiteralLike(init) && (init.text === "asc" || init.text === "desc")) {
        const parent = node.parent.parent;
        const relation = ts.isPropertyAssignment(parent) ? nameOf(parent.name) : "?";
        found.push({ key: `${file}:${relation}`, where: at, why: `orderBy: { ${relation}: { _count: "${init.text}" } }` });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe("không dùng _count quan hệ của Prisma", () => {
  const files = ROOTS.flatMap((r) => tsFiles(join(BACKEND, r)));
  const all = files.flatMap((full) => {
    const src = readFileSync(full, "utf8");
    return src.includes("_count") ? findRelationCounts(relative(BACKEND, full).replace(/\\/g, "/"), src) : [];
  });

  it("có tệp nguồn để kiểm", () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it("bộ dò bắt đúng ba dạng cấm và bỏ qua aggregate / groupBy", () => {
    const sample = `
      const SEL = { id: true, _count: { select: { channelProducts: true, orderItems: { where: { a: 1 } } } } };
      prisma.user.findMany({ include: { _count: true } });
      prisma.channel.findFirst({ orderBy: [{ channelProducts: { _count: "asc" } }] });
      prisma.order.groupBy({ by: ["channelId"], _count: { _all: true }, orderBy: { _count: { id: "desc" } } });
      prisma.order.aggregate({ where: {}, _count: true });
      const dto = { _count: { orders: n.orders } };
    `;
    expect(findRelationCounts("x.ts", sample).map((o) => o.key)).toEqual([
      "x.ts:channelProducts",
      "x.ts:orderItems",
      "x.ts:*",
      "x.ts:channelProducts",
    ]);
  });

  it("mã nguồn không còn _count quan hệ ngoài danh sách cho phép", () => {
    const offenders = all.filter((o) => !(o.key in ALLOWED));
    expect(
      offenders.map((o) => `${o.where} ${o.why} — đếm theo danh sách id cha bằng hàm trong src/lib/relation-count.ts`),
      "Prisma gom CẢ bảng con của mọi shop cho kiểu đếm này"
    ).toEqual([]);
  });

  it("danh sách cho phép không có mục thừa", () => {
    const used = new Set(all.map((o) => o.key));
    for (const key of Object.keys(ALLOWED)) {
      expect(used.has(key), `${key} không còn trong mã — xóa khỏi ALLOWED`).toBe(true);
    }
  });
});
