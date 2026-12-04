import { describe, expect, expectTypeOf, it } from "vitest";
import { inSequence } from "../in-sequence";

/** Câu đọc giả: ghi lại lúc bắt đầu / kết thúc để soi có chồng nhau không. */
function fakeQuery<T>(log: string[], name: string, value: T, ms = 5) {
  return async (): Promise<T> => {
    log.push(`bắt đầu ${name}`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`xong ${name}`);
    return value;
  };
}

describe("inSequence — trang HQ mỗi lúc chỉ giữ một kết nối", () => {
  it("câu sau chỉ bắt đầu khi câu trước đã xong", async () => {
    const log: string[] = [];
    await inSequence([fakeQuery(log, "a", 1, 15), fakeQuery(log, "b", 2, 1), fakeQuery(log, "c", 3, 5)]);
    expect(log).toEqual(["bắt đầu a", "xong a", "bắt đầu b", "xong b", "bắt đầu c", "xong c"]);
  });

  it("không bao giờ có hai câu cùng chạy (Promise.all thì có)", async () => {
    let running = 0;
    let peak = 0;
    const q = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 3));
      running--;
      return 0;
    };
    await inSequence([q, q, q, q, q, q, q, q, q, q, q]);
    expect(peak).toBe(1);

    peak = 0;
    await Promise.all([q(), q(), q()]);
    expect(peak).toBe(3); // đối chứng: cách cũ chồng nhau
  });

  it("giữ đúng thứ tự và đúng kiểu từng phần tử", async () => {
    const [n, s, list] = await inSequence([
      async () => 7,
      async () => "gian",
      async () => [{ id: "x" }],
    ]);
    expect([n, s, list]).toEqual([7, "gian", [{ id: "x" }]]);
    expectTypeOf(n).toEqualTypeOf<number>();
    expectTypeOf(s).toEqualTypeOf<string>();
    expectTypeOf(list).toEqualTypeOf<{ id: string }[]>();
  });

  it("câu ném lỗi thì dừng, các câu sau không chạy", async () => {
    const log: string[] = [];
    const boom = async (): Promise<number> => {
      throw new Error("hỏng");
    };
    await expect(inSequence([fakeQuery(log, "a", 1), boom, fakeQuery(log, "c", 3)])).rejects.toThrow("hỏng");
    expect(log).toEqual(["bắt đầu a", "xong a"]);
  });

  it("danh sách rỗng trả mảng rỗng", async () => {
    expect(await inSequence([])).toEqual([]);
  });
});
