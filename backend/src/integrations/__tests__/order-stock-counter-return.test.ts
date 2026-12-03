// Trả hàng tại quầy — chia số lượng trả về các vị trí đã trừ lúc bán (hàm thuần, lát 3, 03/12/2026).
// Rủi ro phải chặn: trả về vị trí nhiều hơn số vị trí đó đã xuất (tồn vị trí phình ảo), lần trả sau quên phần đã trả trước.
import "./load-env";
import { describe, expect, it } from "vitest";
import { allocateCounterReturn } from "../order-stock";

describe("allocateCounterReturn", () => {
  it("shop chưa dùng vị trí (locationId null): trả về chính ngăn đó", () => {
    expect(allocateCounterReturn([{ locationId: null, changeQuantity: -3 }], 2)).toEqual([{ locationId: null, quantity: 2 }]);
  });

  it("bán trừ ở hai vị trí: trả về theo thứ tự vị trí bị trừ trước, mỗi vị trí không quá số đã xuất", () => {
    const moves = [
      { locationId: "A", changeQuantity: -2 },
      { locationId: "B", changeQuantity: -3 },
    ];
    expect(allocateCounterReturn(moves, 1)).toEqual([{ locationId: "A", quantity: 1 }]);
    expect(allocateCounterReturn(moves, 4)).toEqual([
      { locationId: "A", quantity: 2 },
      { locationId: "B", quantity: 2 },
    ]);
  });

  it("lần trả sau trừ phần đã trả ở các lần trước", () => {
    const moves = [
      { locationId: "A", changeQuantity: -2 },
      { locationId: "B", changeQuantity: -3 },
      { locationId: "A", changeQuantity: 2 }, // lần trả trước đã về đủ A
      { locationId: "B", changeQuantity: 1 },
    ];
    expect(allocateCounterReturn(moves, 2)).toEqual([{ locationId: "B", quantity: 2 }]);
  });

  it("nhật ký thiếu dòng trừ: phần dư để sổ kho tự chọn vị trí mặc định, không mất số lượng", () => {
    expect(allocateCounterReturn([{ locationId: "A", changeQuantity: -1 }], 3)).toEqual([
      { locationId: "A", quantity: 1 },
      { locationId: undefined, quantity: 2 },
    ]);
    expect(allocateCounterReturn([], 2)).toEqual([{ locationId: undefined, quantity: 2 }]);
  });

  it("số lượng 0 / âm → không có gì để cộng", () => {
    expect(allocateCounterReturn([{ locationId: "A", changeQuantity: -1 }], 0)).toEqual([]);
    expect(allocateCounterReturn([{ locationId: "A", changeQuantity: -1 }], -2)).toEqual([]);
  });
});
