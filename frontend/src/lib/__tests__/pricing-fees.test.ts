// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pricing-fees.test.ts"
// Bảng phí ba sàn + cây phí theo ngành của màn "Tính giá bán" — docs/TINH-GIA-BAN.md.
import assert from "node:assert/strict";
import { test } from "node:test";

import { categoryRate, flattenCategories, searchCategories } from "../pricing/category-fees";
import { FEE_SCHEDULES, PRICING_PLATFORMS, scheduleFor, vietnamDate } from "../pricing/fee-schedule";

test("mỗi sàn: các bản xếp tăng dần theo ngày hiệu lực, mã khoản phí không trùng", () => {
  for (const platform of PRICING_PLATFORMS) {
    const list = FEE_SCHEDULES[platform];
    assert.ok(list.length > 0);
    assert.deepEqual(list.map((s) => s.effectiveFrom), list.map((s) => s.effectiveFrom).sort());
    for (const s of list) {
      const ids = [...s.required, ...s.programs].map((l) => l.id);
      assert.equal(new Set(ids).size, ids.length, `${platform} trùng mã khoản phí`);
      // Khoản chính thức phải có mức; khoản chưa có nguồn phải để trống cho khách nhập.
      for (const l of [...s.required, ...s.programs]) {
        if (l.basis === "unknown") assert.equal(l.percent, null);
        else assert.ok(l.percent !== null || l.perOrder > 0, `${platform} ${l.id} thiếu mức`);
      }
    }
  }
});

test("chọn bản theo ngày: trước ngày của bản đầu thì dùng bản đầu và báo upcoming", () => {
  assert.deepEqual(
    [scheduleFor("SHOPEE", "2026-12-25").upcoming, scheduleFor("SHOPEE", "2026-12-25").schedule.effectiveFrom],
    [true, "2027-01-01"]
  );
  assert.equal(scheduleFor("SHOPEE", "2027-01-01").upcoming, false);
  assert.equal(scheduleFor("LAZADA", "2027-06-30").schedule.effectiveFrom, "2027-01-01");
  assert.equal(scheduleFor("TIKTOK", "2026-12-25").upcoming, false);
});

test("ngày Việt Nam: 17:00 UTC ngày 31/12 đã là 01/01 ở Việt Nam", () => {
  assert.equal(vietnamDate(new Date("2026-12-31T16:59:59Z")), "2026-12-31");
  assert.equal(vietnamDate(new Date("2026-12-31T17:00:00Z")), "2027-01-01");
});

test("cây phí theo ngành: nạp được cả ba sàn, số lá khớp, mức nằm trong khoảng hợp lý", async () => {
  for (const platform of PRICING_PLATFORMS) {
    for (const schedule of FEE_SCHEDULES[platform]) {
      const file = await schedule.loadCategories();
      assert.equal(file.platform, platform);
      assert.equal(file.effectiveFrom, schedule.effectiveFrom);
      const leaves = flattenCategories(file);
      assert.equal(leaves.length, file.leafCount);
      assert.equal(new Set(leaves.map((l) => l.key)).size, leaves.length, `${platform} trùng khóa ngành`);
      for (const leaf of leaves) {
        for (const rate of [leaf.normal, leaf.mall]) {
          if (rate !== null) assert.ok(rate > 0 && rate < 30, `${platform} ${leaf.key}: ${rate}`);
        }
        assert.ok(leaf.normal !== null || leaf.mall !== null);
      }
    }
  }
});

test("mức mẫu đã soát bằng mắt trên tệp gốc của sàn", async () => {
  const find = async (platform: (typeof PRICING_PLATFORMS)[number], key: string) => {
    const leaves = flattenCategories(await FEE_SCHEDULES[platform][0].loadCategories());
    const leaf = leaves.find((l) => l.key === key);
    assert.ok(leaf, `${platform} thiếu ngành ${key}`);
    return leaf;
  };
  const laptop = await find("SHOPEE", "Máy tính & Laptop > Laptop");
  assert.deepEqual([laptop.normal, laptop.mall], [2.04, 3.87]);
  const allInOne = await find("SHOPEE", "Máy tính & Laptop > Máy Tính Bàn > Máy Tính All in one");
  assert.deepEqual([allInOne.normal, allInOne.mall], [2.55, 3.87]);
  const coolingPad = await find("TIKTOK", "Thiết bị điện tử > Máy tính & Thiết bị Văn phòng > Thiết bị ngoại vi & Phụ kiện > Tấm làm mát");
  assert.deepEqual([coolingPad.normal, coolingPad.mall], [7.5, 12.5]);
  const headphone = await find("LAZADA", "Điện tử > Âm thanh > Các loại tai nghe > Tai nghe chụp tai");
  assert.deepEqual([headphone.normal, headphone.id], [12.22, "6036"]);
});

/** Tên (đã bỏ dấu) bắt đầu bằng chữ cho trước. */
const toWordStart = (name: string, start: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().startsWith(start);

test("tìm ngành: không cần dấu, khớp tên lá xếp trước, lọc theo loại shop, cắt theo limit", async () => {
  const leaves = flattenCategories(await FEE_SCHEDULES.TIKTOK[0].loadCategories());
  const hit = searchCategories(leaves, "tam lam mat", "normal");
  assert.equal(hit.items[0].name, "Tấm làm mát");
  // "thoi trang" khớp hàng trăm ngành ở cấp cha → cắt còn limit, total vẫn là số thật.
  const many = searchCategories(leaves, "thoi trang", "normal", 20);
  assert.equal(many.items.length, 20);
  assert.ok(many.total > 300);
  assert.equal(searchCategories(leaves, "khong co nganh nay xyz", "normal").total, 0);
  assert.equal(searchCategories(leaves, "", "normal", 5).items.length, 5);
  // Khớp ĐẦU TỪ: "ao" ra ngành có từ "Áo…", không ra "Bảo quản", "Máy sấy quần áo" thì có (từ "áo").
  const ao = searchCategories(leaves, "ao", "normal", 1000);
  assert.ok(ao.total > 0);
  assert.ok(ao.items.every((l) => / ao/.test(l.haystack)));
  assert.ok(!ao.items.some((l) => l.name === "Bảo quản camera"));
  // Xếp theo độ sát: tên bắt đầu bằng chữ gõ đứng trước; gõ có dấu thì tên đúng dấu đứng đầu.
  assert.ok(toWordStart(ao.items[0].name, "ao"));
  assert.ok(searchCategories(leaves, "áo", "normal", 3).items.every((l) => l.name.toLowerCase().includes("áo")));
  // Gõ dở từ cuối vẫn ra: "tai ng" khớp "Tai nghe".
  assert.ok(searchCategories(leaves, "tai ng", "normal").total > 0);

  // Shopee: hai tệp thường / Mall đặt tên vài ngành khác nhau → ngành chỉ có ở một tệp không hiện cho loại shop kia.
  const shopee = flattenCategories(await FEE_SCHEDULES.SHOPEE[0].loadCategories());
  const onlyNormal = shopee.find((l) => l.mall === null);
  assert.ok(onlyNormal);
  assert.equal(categoryRate(onlyNormal, "mall"), null);
  assert.ok(!searchCategories(shopee, onlyNormal.name, "mall", 500).items.some((l) => l.key === onlyNormal.key));
});
