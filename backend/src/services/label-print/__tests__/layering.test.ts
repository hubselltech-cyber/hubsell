import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// Giữ phân tầng của đường chú thích (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.4):
// layout/ + blocks/ + template/ là hàm THUẦN — web và app sẽ vẽ khung xem trước từ kết quả
// của chúng, nên không được dính pdf-lib, database hay hệ thống tệp.
const ROOT = path.join(__dirname, "..");
const PURE_DIRS = ["layout", "blocks", "template"];
const FORBIDDEN = [/from\s+"pdf-lib"/, /@pdf-lib\//, /@prisma\/client/, /lib\/prisma"/, /from\s+"fs"/, /from\s+"path"/];

describe("phân tầng label-print", () => {
  for (const dir of PURE_DIRS) {
    it(`${dir}/ không import pdf-lib / prisma / fs`, () => {
      const files = fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith(".ts"));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const src = fs.readFileSync(path.join(ROOT, dir, file), "utf8");
        for (const pattern of FORBIDDEN) {
          expect(pattern.test(src), `${dir}/${file} không được import ${pattern}`).toBe(false);
        }
      }
    });
  }

  it("layout/ không import ngược từ blocks/ hay template/", () => {
    for (const file of fs.readdirSync(path.join(ROOT, "layout"))) {
      const src = fs.readFileSync(path.join(ROOT, "layout", file), "utf8");
      expect(/from\s+"\.\.\/(blocks|template|order-facts)/.test(src), file).toBe(false);
    }
  });
});
