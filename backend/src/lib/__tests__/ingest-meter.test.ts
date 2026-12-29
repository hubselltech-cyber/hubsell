// Thước đo làn webhook (29/12/2026) — thuần: cộng đúng, tìm đúng giây dồn nhất và gian chiếm nhiều nhất, cửa sổ rỗng không in.
import { describe, expect, it } from "vitest";
import { createIngestMeter } from "../ingest-meter";

function setup(startIso = "2026-12-27T15:40:07.000Z") {
  let t = new Date(startIso).getTime();
  const meter = createIngestMeter(() => t);
  return { meter, tick: (ms: number) => (t += ms) };
}

describe("thước đo làn webhook", () => {
  it("cửa sổ không có sự kiện nào thì không in dòng", () => {
    expect(setup().meter.drain()).toBeNull();
  });

  it("cộng số sự kiện, lỗi, thời gian chờ và giao dịch (trung bình + đỉnh), đỉnh cùng lúc", () => {
    const { meter } = setup();
    meter.enter("shopA");
    meter.enter("shopA");
    meter.enter("shopB");
    meter.leave({ waitMs: 10, workMs: 30, ok: true });
    meter.leave({ waitMs: 50, workMs: 90, ok: true });
    meter.leave({ waitMs: 2000, workMs: 0, ok: false });
    const line = meter.drain()!;
    expect(line).toContain("3 sự kiện · lỗi 1");
    expect(line).toContain("chờ kết nối tb 687 ms / đỉnh 2000 ms");
    // Trung bình giao dịch chỉ tính lượt ghi xong: (30 + 90) / 2.
    expect(line).toContain("giao dịch tb 60 ms / đỉnh 90 ms");
    expect(line).toContain("cùng lúc nhiều nhất 3");
    // Sau khi in, cửa sổ mới bắt đầu từ 0.
    expect(meter.drain()).toBeNull();
  });

  it("dựng lại tối 27/12: tìm đúng giây dồn nhất (giờ Việt Nam) và gian chiếm nhiều nhất", () => {
    const { meter, tick } = setup("2026-12-27T15:40:09.000Z"); // 22:40:09 giờ Việt Nam
    for (let i = 0; i < 15; i++) meter.enter("7494000000000042535");
    tick(1000); // 22:40:10
    for (let i = 0; i < 150; i++) meter.enter("7494000000000042535");
    meter.enter("shop-khac");
    tick(1000); // 22:40:11
    for (let i = 0; i < 14; i++) meter.enter("shop-khac");
    for (let i = 0; i < 180; i++) meter.leave({ waitMs: 5, workMs: 5, ok: true });
    const line = meter.drain()!;
    expect(line).toContain("giây dồn nhất 22:40:10 có 151 sự kiện (gian …42535: 150)");
    expect(line).toContain("cùng lúc nhiều nhất 180");
  });

  it("số âm do đồng hồ lệch không làm hỏng tổng", () => {
    const { meter } = setup();
    meter.enter("s");
    meter.leave({ waitMs: -5, workMs: -1, ok: true });
    expect(meter.drain()).toContain("chờ kết nối tb 0 ms / đỉnh 0 ms");
  });
});
