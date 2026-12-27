// ============================================================
// RÀO LÀN KẾT NỐI CỦA PACKING (lát S2, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md, luật 3: sản phẩm con không dùng bể chính).
//
// Mọi tệp của sản phẩm Packing phải nhập `prismaPacking` (làn riêng), không nhập `prisma` (bể chính của Hubsell).
// Ngoại lệ có LÝ DO, liệt kê dưới đây: mã mà phần LÕI gọi vào — nếu chạy trên làn của Packing thì Packing quá tải sẽ
// kéo chậm đăng nhập / thanh toán của Hubsell (lây ngược chiều).
// Thêm tệp mới vào sản phẩm thì nó tự vào rào này.
// ============================================================
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../..");

/** Tệp của Packing được dùng bể chính, kèm lý do. */
const ON_MAIN_POOL: Record<string, string> = {
  "services/pack-video/subject.ts": "userFeatures chạy trong /api/auth/* của mọi tài khoản (lõi)",
  "services/pack-video/consent.ts": "ownerPackVideoConsented được userFeatures gọi trong /api/auth/* của mọi tài khoản (lõi)",
  "services/pack-video/hours-payment.ts": "ghi tiền trong giao dịch thanh toán của lõi (webhook payOS, services/gateway-checkout.ts)",
};

function productFiles(): string[] {
  const dir = path.join(SRC, "services", "pack-video");
  return [
    ...fs.readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => `services/pack-video/${f}`),
    "routes/pack-videos.ts",
  ];
}

const importLine = (rel: string) =>
  fs.readFileSync(path.join(SRC, rel), "utf8").split(/\r?\n/).find((l) => /from "(\.\.\/)+lib\/prisma"/.test(l)) ?? null;

describe("rào làn kết nối của Packing", () => {
  it("tệp nào chạm database cũng đi làn của Packing, trừ các ngoại lệ có lý do", () => {
    const wrong: string[] = [];
    for (const rel of productFiles()) {
      const line = importLine(rel);
      if (!line) continue;
      const onLane = /\bprismaPacking\b/.test(line) && !/[{,]\s*prisma\s*[,}]/.test(line);
      if (rel in ON_MAIN_POOL ? onLane : !onLane) wrong.push(`${rel}: ${line.trim()}`);
    }
    expect(wrong).toEqual([]);
  });

  it("danh sách ngoại lệ không có mục chết", () => {
    for (const rel of Object.keys(ON_MAIN_POOL)) {
      expect(fs.existsSync(path.join(SRC, rel)), rel).toBe(true);
      expect(importLine(rel), `${rel} không còn nhập lib/prisma — bỏ khỏi danh sách`).not.toBeNull();
    }
  });

  it("có đủ tệp để rào có nghĩa", () => {
    expect(productFiles().filter((f) => importLine(f)).length).toBeGreaterThanOrEqual(10);
  });

  // Lây NGƯỢC chiều: phần lõi (/api/auth/*) gọi vào mã của Packing. Mọi tệp của Packing mà subject.ts nhập để chạm
  // database phải nằm trên bể chính, nếu không Packing quá tải sẽ làm chậm đăng nhập của mọi tài khoản Hubsell.
  it("mã của Packing mà phần lõi gọi vào (qua subject.ts) không được chạy trên làn của Packing", () => {
    const subject = fs.readFileSync(path.join(SRC, "services/pack-video/subject.ts"), "utf8");
    const imported = [...subject.matchAll(/from "\.\/([a-z0-9-]+)"/g)].map((m) => `services/pack-video/${m[1]}.ts`);
    expect(imported.length).toBeGreaterThan(0);
    const onLane = imported.filter((rel) => {
      const line = importLine(rel);
      return line !== null && /\bprismaPacking\b/.test(line);
    });
    expect(onLane, "các tệp này chạm database trên làn Packing nhưng lại được /api/auth/* gọi").toEqual([]);
  });
});
