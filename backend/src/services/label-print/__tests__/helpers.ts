import { expect } from "vitest";
import type { TextMeasurer } from "../layout/measure";
import type { Composed } from "../layout/ops";

/** Bộ đo giả: mọi ký tự rộng nửa cỡ chữ; không có emoji / chữ Hán. */
export const fakeMeasurer: TextMeasurer = {
  width: (text, size) => [...text].length * size * 0.5,
  has: (cp) => cp < 0x2e80,
};

/** Mọi lệnh vẽ nằm trọn trong khung (chữ tính cả bề rộng). */
export function expectInside(c: Composed, m: TextMeasurer) {
  const { width, height } = c.frame;
  const eps = 0.01;
  for (const op of c.ops) {
    if (op.op === "rect") {
      expect(op.x).toBeGreaterThanOrEqual(-eps);
      expect(op.y).toBeGreaterThanOrEqual(-eps);
      expect(op.x + op.w).toBeLessThanOrEqual(width + eps);
      expect(op.y + op.h).toBeLessThanOrEqual(height + eps);
    } else if (op.op === "text") {
      expect(op.x).toBeGreaterThanOrEqual(-eps);
      expect(op.x + m.width(op.text, op.size, op.bold), `chữ "${op.text}" lọt mép phải`).toBeLessThanOrEqual(width + eps);
      expect(op.y - op.size * 0.8).toBeGreaterThanOrEqual(-eps);
      expect(op.y, `chữ "${op.text}" lọt đáy khung`).toBeLessThanOrEqual(height + eps);
    } else {
      for (const [x, y] of [[op.x1, op.y1], [op.x2, op.y2]]) {
        expect(x).toBeGreaterThanOrEqual(-eps);
        expect(x).toBeLessThanOrEqual(width + eps);
        expect(y).toBeGreaterThanOrEqual(-eps);
        expect(y).toBeLessThanOrEqual(height + eps);
      }
    }
  }
}
