// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/pricing-fees.test.ts"
// Bảng phí ba sàn + cây phí theo ngành của màn "Tính giá bán" — docs/TINH-GIA-BAN.md.
import assert from "node:assert/strict";
import { test } from "node:test";

import { browseCategories, categoryRate, findCategory, flattenCategories, matchedAlias, searchCategories, type CategoryLeaf } from "../pricing/category-fees";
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
  const coolingPad = await find("TIKTOK", "Máy tính & Thiết bị Văn phòng > Thiết bị ngoại vi & Phụ kiện > Tấm làm mát");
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
  // "do gia dung" khớp hàng trăm ngành ở cấp cha → cắt còn limit, total vẫn là số thật.
  const many = searchCategories(leaves, "do gia dung", "normal", 20);
  assert.equal(many.items.length, 20);
  assert.ok(many.total > 80);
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

// ---- Cây xếp theo cây ngành khách thấy trên sàn (26/12/2026: khách không tìm thấy ngành của mình) ----

test("Shopee + TikTok: cây xếp như trên sàn, 'Khác' đứng cuối, bấm từng cấp tới được mọi ngành", async () => {
  for (const platform of ["SHOPEE", "TIKTOK"] as const) {
    const file = await FEE_SCHEDULES[platform][0].loadCategories();
    assert.ok(file.arranged, `${platform}: tệp chưa chạy xep-theo-cay-san.mjs`);
    const leaves = flattenCategories(file);
    for (const shopType of ["normal", "mall"] as const) {
      const reached = new Set<string>();
      const walk = (path: string[]) => {
        const rows = browseCategories(leaves, path, shopType);
        const names = rows.filter((r) => r.path.length > path.length).map((r) => r.name);
        assert.equal(new Set(names).size, names.length, `${platform} ${path.join(" > ")}: trùng dòng`);
        const other = names.indexOf("Khác");
        assert.ok(other < 0 || other === names.length - 1, `${platform} ${path.join(" > ")}: "Khác" không đứng cuối`);
        for (const row of rows) {
          if (row.leaf) reached.add(row.leaf.key);
          else {
            assert.ok(row.min <= row.max && row.count > 0);
            walk(row.path);
          }
        }
      };
      walk([]);
      assert.equal(reached.size, leaves.filter((l) => categoryRate(l, shopType) !== null).length, `${platform} ${shopType}`);
    }
  }
  // Shopee: thứ tự ngành cấp 1 của Seller Center, không phải thứ tự tệp PDF (PDF bắt đầu bằng Máy tính & Laptop).
  const shopee = flattenCategories(await FEE_SCHEDULES.SHOPEE[0].loadCategories());
  assert.deepEqual(browseCategories(shopee, [], "normal").slice(0, 3).map((r) => r.name), ["Thời Trang Nữ", "Thời Trang Nam", "Sắc Đẹp"]);
  // TikTok: cấp đầu là ngành cấp 1, không còn nhóm phí ("Thời trang", "Tạp hoá").
  const tiktok = flattenCategories(await FEE_SCHEDULES.TIKTOK[0].loadCategories());
  const top = browseCategories(tiktok, [], "normal").map((r) => r.name);
  assert.equal(top.length, 30);
  assert.ok(top.includes("Trang phục nữ & Đồ lót") && !top.includes("Thời trang") && !top.includes("Tạp hoá"));
});

test("Shopee: tìm theo tên trên Seller Center, tên trong tệp phí và tên ngành con sâu hơn đều ra", async () => {
  const leaves = flattenCategories(await FEE_SCHEDULES.SHOPEE[0].loadCategories());
  const first = (q: string): CategoryLeaf => {
    const hit = searchCategories(leaves, q, "normal").items[0];
    assert.ok(hit, `gõ "${q}" không ra ngành nào`);
    return hit;
  };
  // Tệp phí ghi "Áo Thể Thao" cho ngành Seller Center gọi là "Áo thun": cả hai chữ ra cùng một ngành, mức giữ nguyên.
  const tee = first("áo thun");
  assert.deepEqual([tee.key, tee.normal, tee.mall, tee.id], ["Thời Trang Nữ > Áo > Áo thun", 16.81, 19.45, "100352"]);
  assert.ok(searchCategories(leaves, "ao the thao", "normal").items.some((l) => l.key === tee.key));
  // Ngành cấp 4 của sàn (tệp phí dừng ở cấp 3): ra ngành cấp 3 chứa nó, kèm tên để ô chọn ghi "gồm …".
  const foundation = first("kem nền");
  assert.equal(foundation.name, "Trang điểm mặt");
  assert.equal(matchedAlias(foundation, "kem nền"), "Kem nền");
  assert.equal(matchedAlias(foundation, "trang điểm mặt"), null);
});

test("chữ người bán hay gõ: không ra thì thử chữ sàn dùng; khóa TikTok lưu trước khi bỏ nhóm phí vẫn nhận", async () => {
  const tiktok = flattenCategories(await FEE_SCHEDULES.TIKTOK[0].loadCategories());
  for (const typed of ["bỉm", "balo", "laptop", "ốp lưng", "tpcn", "cafe"]) {
    assert.ok(searchCategories(tiktok, typed, "normal").total > 0, `TikTok: gõ "${typed}" không ra`);
  }
  // Chữ đã ra kết quả thì KHÔNG trộn thêm chữ khác vào.
  assert.ok(searchCategories(tiktok, "tã", "normal", 5).items.every((l) => l.haystack.includes(" ta")));
  const old = "Thiết bị điện tử > Máy tính & Thiết bị Văn phòng > Thiết bị ngoại vi & Phụ kiện > Tấm làm mát";
  assert.equal(findCategory(tiktok, old)?.key, "Máy tính & Thiết bị Văn phòng > Thiết bị ngoại vi & Phụ kiện > Tấm làm mát");
  assert.equal(findCategory(tiktok, "Ngành không có"), null);
  assert.equal(findCategory(tiktok, null), null);
});
