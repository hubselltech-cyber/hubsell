// XẾP TỆP PHÍ THEO NGÀNH THEO ĐÚNG CÂY NGÀNH KHÁCH THẤY TRÊN SÀN — bước 2, chạy sau boc-bang-phi.py.
//
// Vì sao cần: tệp PDF phí của sàn không xếp và không đặt tên như ô chọn ngành lúc đăng sản phẩm.
//   Shopee: PDF xếp theo bảng chữ cái TIẾNG ANH, chỉ tới cấp 3, và 77 chỗ đặt tên khác Seller Center
//           ("Áo thun" ghi "Áo Thể Thao", "Bộ" ghi "Sets", "Phụ kiện tóc" ghi "Phụ kiện lông").
//   TikTok: PDF chia theo NHÓM PHÍ ("Thời trang", "Tạp hoá"), một ngành cấp 1 nằm rải ở nhiều nhóm.
// Khách tìm theo tên họ thấy trên sàn nên không ra ngành của mình (26/12/2026).
//
//   node tools/bang-phi-san/xep-theo-cay-san.mjs shopee [--cay <tệp cây đã lưu>] [--luu-cay <tệp>]
//   node tools/bang-phi-san/xep-theo-cay-san.mjs tiktok
//
// KHÔNG đổi một mức phí nào: cuối lượt tự so số lá + từng mức trước / sau, lệch thì dừng, không ghi tệp.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, "../../frontend/src/lib/pricing/data");
const SHOPEE_GUIDE = "https://banhang.shopee.vn/help/api/v3/global_category/list/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

/** So tên: bỏ dấu, bỏ ký hiệu, coi "&" và "và" như nhau. */
const norm = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bva\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const isOther = (name) => norm(name) === "khac";
const hasRate = (n) => n.r !== undefined || n.m !== undefined;

/** Dấu vân tay các mức phí: mỗi lá một dòng "mức thường|mức Mall", xếp lại. Xếp cây không được làm đổi dấu này. */
function rateFingerprint(tree) {
  const out = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (hasRate(n)) out.push(`${n.r ?? "-"}|${n.m ?? "-"}`);
      if (n.c) walk(n.c);
    }
  };
  walk(tree);
  return out.sort().join(",");
}

function save(file, doc, before) {
  const after = rateFingerprint(doc.tree);
  if (after !== before) {
    console.error("DỪNG: mức phí trước / sau khi xếp không giống nhau. Không ghi tệp.");
    process.exit(1);
  }
  fs.writeFileSync(file, JSON.stringify(doc) + "\n", "utf8");
  console.log(`${path.basename(file)}: đã ghi, ${after.split(",").length} ngành có mức, mức phí giữ nguyên.`);
}

// ---------------------------------------------------------------- Shopee

async function loadShopeeGuide() {
  const cached = opt("--cay");
  if (cached) return JSON.parse(fs.readFileSync(cached, "utf8"));
  const paths = [];
  for (let page = 1; page < 100; page++) {
    const res = await fetch(`${SHOPEE_GUIDE}?page=${page}&size=100`, { headers: { "User-Agent": UA, Referer: "https://banhang.shopee.vn/edu/category-guide" } });
    const cats = (await res.json()).data?.global_cats ?? [];
    paths.push(...cats.map((c) => c.path.map((p) => [p.category_id, p.category_name])));
    if (cats.length < 100) break;
  }
  if (opt("--luu-cay")) fs.writeFileSync(opt("--luu-cay"), JSON.stringify(paths), "utf8");
  return paths;
}

/** Danh sách đường dẫn lá → cây lồng nhau, giữ thứ tự của sàn. */
function nest(paths) {
  const root = { kids: [] };
  for (const p of paths) {
    let node = root;
    for (const [id, name] of p) {
      let next = node.kids.find((k) => k.id === id);
      if (!next) node.kids.push((next = { id, name, kids: [] }));
      node = next;
    }
  }
  return root.kids;
}

async function shopee() {
  const file = path.join(DATA, fs.readdirSync(DATA).filter((f) => f.startsWith("shopee-")).sort().pop());
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  if (doc.arranged) return console.log(`${path.basename(file)} đã xếp (${doc.arranged}). Muốn xếp lại thì chạy boc-bang-phi.py trước.`);
  const before = rateFingerprint(doc.tree);
  const renames = JSON.parse(fs.readFileSync(path.join(HERE, "shopee-ten-tren-seller-center.json"), "utf8")).ten;
  const real = nest(await loadShopeeGuide());
  const usedRenames = new Set();
  const noFee = [];
  let matched = 0;

  const deepNames = (node, out) => {
    for (const k of node.kids) {
      if (!isOther(k.name)) out.push(k.name);
      deepNames(k, out);
    }
    return out;
  };

  /** Khớp con của một nút thật với con của một nút phí, rồi xếp con của nút phí theo thứ tự của sàn. */
  const match = (realKids, feeKids, parents) => {
    const order = new Map();
    const missing = [];
    realKids.forEach((rk, index) => {
      const realPath = [...parents, rk.name].join(" > ");
      const want = renames[realPath];
      const fee = feeKids.find((f) => !order.has(f) && (want !== undefined ? f.n === want : norm(f.n) === norm(rk.name)));
      if (want !== undefined && fee) usedRenames.add(realPath);
      if (!fee) return void (noFee.push(realPath), missing.push(rk.name));
      matched++;
      order.set(fee, index);
      const aliases = new Set(fee.a ?? []);
      if (fee.n !== rk.name) {
        if (norm(fee.n) !== norm(rk.name)) aliases.add(fee.n);
        fee.n = rk.name;
      }
      fee.id = String(rk.id);
      if (fee.c) match(rk.kids, fee.c, [...parents, rk.name]);
      // Tệp phí dừng ở cấp này mà cây của sàn còn cấp sâu hơn: tên các ngành con thành chữ để TÌM.
      else for (const name of deepNames(rk, [])) if (norm(name) !== norm(fee.n)) aliases.add(name);
      if (aliases.size) fee.a = [...aliases];
    });
    // Ngành có trên sàn đứng trước theo thứ tự của sàn; dòng chỉ có trong tệp phí đứng sau; "Khác" luôn cuối.
    const rank = (f) => (isOther(f.n) ? 2 : order.has(f) ? 0 : 1);
    const original = new Map(feeKids.map((f, i) => [f, i]));
    feeKids.sort((a, b) => rank(a) - rank(b) || (order.get(a) ?? 0) - (order.get(b) ?? 0) || original.get(a) - original.get(b));
    for (const f of feeKids) if (!order.has(f) && f.c) match([], f.c, [...parents, f.n]);
    // --soi: chỗ ngành của sàn chưa có dòng phí, in kèm các dòng phí còn thừa cùng cha để ghép tên bằng mắt.
    if (args.includes("--soi") && missing.length) {
      const spare = feeKids.filter((f) => !order.has(f) && !isOther(f.n)).map((f) => `${f.n} [${hasRate(f) ? `${f.r ?? "-"}/${f.m ?? "-"}` : "nhánh"}]`);
      const rates = new Set(feeKids.filter(hasRate).map((f) => `${f.r}/${f.m}`));
      console.log(`\n# ${parents.join(" > ") || "(gốc)"}  ${rates.size <= 1 ? "· mọi dòng cùng mức" : "· CÓ NHIỀU MỨC"}\n  sàn:  ${missing.join(" | ")}\n  phí:  ${spare.join(" | ")}`);
    }
  };
  match(real, doc.tree, []);

  const unused = Object.keys(renames).filter((k) => !usedRenames.has(k));
  console.log(`Shopee: ${matched} nút khớp cây của sàn; ${noFee.length} ngành trên sàn không có dòng phí; ${unused.length} dòng đổi tên không dùng tới.`);
  for (const p of noFee) console.log("  không có dòng phí:", p);
  for (const p of unused) console.log("  đổi tên không dùng:", p, "←", renames[p]);
  doc.arranged = "Seller Center (banhang.shopee.vn/edu/category-guide)";
  save(file, doc, before);
}

// ---------------------------------------------------------------- TikTok

function tiktok() {
  const file = path.join(DATA, fs.readdirSync(DATA).filter((f) => f.startsWith("tiktok-")).sort().pop());
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  if (doc.arranged) return console.log(`${path.basename(file)} đã xếp (${doc.arranged}). Muốn xếp lại thì chạy boc-bang-phi.py trước.`);
  const before = rateFingerprint(doc.tree);
  // Bỏ cấp NHÓM PHÍ: gộp các ngành cấp 1 trùng tên ở nhiều nhóm thành một, giữ thứ tự xuất hiện.
  const merged = [];
  const merge = (into, nodes, trail) => {
    for (const node of nodes) {
      const same = into.find((k) => k.n === node.n);
      if (!same) into.push(node);
      else if (hasRate(same) || hasRate(node)) {
        console.error("DỪNG: hai nhóm phí có cùng một ngành mang mức:", [...trail, node.n].join(" > "));
        process.exit(1);
      } else merge(same.c, node.c ?? [], [...trail, node.n]);
    }
  };
  for (const group of doc.tree) merge(merged, group.c ?? [], []);
  const otherLast = (nodes) => {
    nodes.sort((a, b) => Number(isOther(a.n)) - Number(isOther(b.n)));
    for (const n of nodes) if (n.c) otherLast(n.c);
  };
  otherLast(merged);
  console.log(`TikTok: ${doc.tree.length} nhóm phí → ${merged.length} ngành cấp 1.`);
  doc.tree = merged;
  doc.arranged = "ngành cấp 1 → cấp 2 → cấp 3, bỏ cấp nhóm phí";
  save(file, doc, before);
}

const run = { shopee, tiktok }[args[0]];
if (!run) {
  console.error("Dùng: node xep-theo-cay-san.mjs shopee|tiktok   (xem README.md cạnh tệp này)");
  process.exit(1);
}
await run();
