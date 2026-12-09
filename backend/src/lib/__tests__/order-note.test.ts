import { describe, expect, it } from "vitest";
import {
  buyerNoteChange,
  cleanOrderNote,
  ORDER_NOTE_MAX,
  orderNoteCreateFields,
  sellerNoteChange,
} from "../order-note";

describe("cleanOrderNote", () => {
  it("không phải chuỗi / toàn khoảng trắng → null", () => {
    for (const raw of [undefined, null, 5, {}, "", "   ", "\r\n \t\n", "​"]) {
      expect(cleanOrderNote(raw)).toBeNull();
    }
  });

  it("gộp khoảng trắng, bỏ ký tự điều khiển, giữ xuống dòng (bỏ dòng trống)", () => {
    expect(cleanOrderNote("  Gọi\ttrước   khi giao \r\n\r\n  nhé\u0007 shop ")).toBe("Gọi trước khi giao\nnhé shop");
  });

  it("giữ nguyên tiếng Việt có dấu và emoji", () => {
    expect(cleanOrderNote("Gói kỹ giúp em 🙏")).toBe("Gói kỹ giúp em 🙏");
  });

  it("dài quá trần: cắt đúng trần (đếm theo ký tự, không cắt đôi emoji), kết bằng …", () => {
    const cut = cleanOrderNote("🙏".repeat(ORDER_NOTE_MAX + 50))!;
    expect([...cut]).toHaveLength(ORDER_NOTE_MAX);
    expect(cut.endsWith("…")).toBe(true);
    expect([...cut].slice(0, -1).every((c) => c === "🙏")).toBe(true);
    const exact = "a".repeat(ORDER_NOTE_MAX);
    expect(cleanOrderNote(exact)).toBe(exact);
  });
});

describe("buyerNoteChange — lời nhắn người mua không xóa bằng rỗng", () => {
  it("sàn có chữ khác đang lưu → ghi; giống → không ghi", () => {
    expect(buyerNoteChange(null, "Gọi trước")).toBe("Gọi trước");
    expect(buyerNoteChange("Gọi trước", " Gọi trước ")).toBeUndefined();
    expect(buyerNoteChange("cũ", "mới")).toBe("mới");
  });
  it("sàn không trả / trả rỗng → không đụng, kể cả khi SYNC_WRITE_ALWAYS", () => {
    for (const incoming of [undefined, null, "", "  "]) {
      expect(buyerNoteChange("Gọi trước", incoming)).toBeUndefined();
      expect(buyerNoteChange("Gọi trước", incoming, true)).toBeUndefined();
    }
  });
  it("SYNC_WRITE_ALWAYS: có chữ thì ghi lại dù giống", () => {
    expect(buyerNoteChange("Gọi trước", "Gọi trước", true)).toBe("Gọi trước");
  });
});

describe("sellerNoteChange — theo đúng sàn", () => {
  it("sàn không trả trường (undefined) → không đụng", () => {
    expect(sellerNoteChange("ghi chú", undefined)).toBeUndefined();
    expect(sellerNoteChange("ghi chú", undefined, true)).toBeUndefined();
  });
  it("sàn trả rỗng mà đang có → xóa (null); đang trống → không ghi", () => {
    expect(sellerNoteChange("ghi chú", "")).toBeNull();
    expect(sellerNoteChange("ghi chú", null)).toBeNull();
    expect(sellerNoteChange(null, "")).toBeUndefined();
  });
  it("sàn có chữ khác → ghi; giống → không ghi", () => {
    expect(sellerNoteChange(null, "Tặng quà")).toBe("Tặng quà");
    expect(sellerNoteChange("Tặng quà", "Tặng quà")).toBeUndefined();
  });
});

describe("orderNoteCreateFields", () => {
  it("chỉ gồm cột có chữ", () => {
    expect(orderNoteCreateFields(undefined, undefined)).toEqual({});
    expect(orderNoteCreateFields(" a ", "")).toEqual({ buyerNote: "a" });
    expect(orderNoteCreateFields(null, "b")).toEqual({ sellerNote: "b" });
    expect(orderNoteCreateFields("a", "b")).toEqual({ buyerNote: "a", sellerNote: "b" });
  });
});
