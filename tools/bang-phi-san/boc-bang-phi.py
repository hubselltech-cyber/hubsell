# -*- coding: utf-8 -*-
"""
BÓC BẢNG PHÍ CỐ ĐỊNH THEO NGÀNH của ba sàn từ tệp PDF chính thức → tệp JSON dạng CÂY cho màn
"Tính giá bán" (frontend/src/lib/pricing/data/). Cách dùng + nơi tải tệp: README.md cạnh tệp này.

  python -X utf8 boc-bang-phi.py shopee --thuong <pdf> --mall <pdf> --tu 2027-01-01
  python -X utf8 boc-bang-phi.py tiktok --bang <pdf tiếng Việt> --tu 2026-07-03
  python -X utf8 boc-bang-phi.py lazada --thuong <pdf> --mall <pdf> --tu 2027-01-01

Đọc theo Ô BẢNG (pdfplumber.extract_tables), không đọc theo dòng chữ: đọc theo dòng thì tên ngành
dài bị xuống hàng làm lệch cột (đã dính 25/12/2026). Tệp PDF là dữ liệu tải từ web: chạy với -I.
"""
import argparse, json, re, sys
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

import pdfplumber

OUT = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "pricing" / "data"
PCT = re.compile(r"(\d+(?:[.,]\d+)?)\s*%\s*$")


def _pages(arg):
    path, start, stop = arg
    rows = []
    with pdfplumber.open(path) as pdf:
        for i in range(start, min(stop, len(pdf.pages))):
            for table in pdf.pages[i].extract_tables():
                rows += [[(c or "").replace("\n", " ").strip() for c in r] for r in table]
    return rows


def read_rows(path):
    """Mọi dòng của mọi bảng trong tệp, giữ thứ tự trang. Chia 4 tiến trình vì tệp Lazada hơn 100 trang."""
    with pdfplumber.open(path) as pdf:
        n = len(pdf.pages)
    step = -(-n // 4)
    with Pool(4) as pool:
        parts = pool.map(_pages, [(path, s, s + step) for s in range(0, n, step)])
    return [r for part in parts for r in part]


def pct(cell):
    """'16,81%' / '12.22%' → 16.81; ô không phải tỷ lệ → None."""
    m = PCT.search(cell)
    return round(float(m.group(1).replace(",", ".")), 2) if m else None


def add(leaves, path, kind, rate, cat_id=None):
    """Gộp một dòng vào bảng lá. Trùng đường dẫn mà khác mức → giữ mức CAO (tính giá thà dư phí) và báo."""
    path = tuple(p for p in path if p)
    leaf = leaves.setdefault(path, {})
    if kind in leaf and leaf[kind] != rate:
        print(f"  ! trùng dòng khác mức ({kind}): {' > '.join(path)}: {leaf[kind]} / {rate}", file=sys.stderr)
        rate = max(rate, leaf[kind])
    leaf[kind] = rate
    if cat_id:
        leaf["id"] = cat_id


def to_tree(leaves):
    """Bảng lá {đường dẫn: mức} → cây {n: tên, c: [con], r: mức shop thường, m: mức Mall, id: mã ngành của sàn}."""
    root = {"c": []}
    for path, leaf in leaves.items():
        node = root
        for name in path:
            kids = node.setdefault("c", [])
            nxt = next((k for k in kids if k["n"] == name), None)
            if nxt is None:
                nxt = {"n": name}
                kids.append(nxt)
            node = nxt
        node.update(leaf)
    return root["c"]


def write(platform, since, leaves, source):
    only = Counter("ca hai" if "r" in v and "m" in v else ("chi thuong" if "r" in v else "chi mall") for v in leaves.values())
    out = OUT / f"{platform.lower()}-{since}.json"
    doc = {"platform": platform.upper(), "effectiveFrom": since, "source": source, "leafCount": len(leaves), "tree": to_tree(leaves)}
    out.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{out.name}: {len(leaves)} ngành lá, {dict(only)}, {out.stat().st_size // 1024} KB")


def shopee(a):
    """Cột: [STT, cấp 1, cấp 2, cấp 3, mức]; tệp có thể thừa cột rỗng đầu / cuối → lấy theo ô STT là số."""
    leaves = {}
    for kind, path in (("r", a.thuong), ("m", a.mall)):
        n = 0
        for row in read_rows(path):
            cells = [c for c in row]
            i = next((k for k, c in enumerate(cells) if c.isdigit()), None)
            if i is None or len(cells) < i + 5 or pct(cells[i + 4]) is None:
                continue
            add(leaves, cells[i + 1 : i + 4], kind, pct(cells[i + 4]))
            n += 1
        print(f"  {kind}: {n} dòng")
    write("shopee", a.tu, leaves, "Shopee: Phí cố định theo ngành, tệp shop thường + Shopee Mall")


def tiktok(a):
    """Cột: [nhóm ngành, cấp 1, cấp 2, cấp 3, mức tiêu chuẩn, mức Mall]."""
    leaves = {}
    for row in read_rows(a.bang):
        if len(row) < 6 or pct(row[4]) is None or pct(row[5]) is None or not row[3]:
            continue
        add(leaves, row[0:4], "r", pct(row[4]))
        add(leaves, row[0:4], "m", pct(row[5]))
    write("tiktok", a.tu, leaves, "TikTok Shop: Phí hoa hồng nền tảng theo ngành hàng cấp 3")


def lazada(a):
    """Cột: [mã ngành, nhóm ngành, cấp 1 … cấp 6, mức cũ, mức mới]; gộp hai tệp theo MÃ NGÀNH."""
    by_id = {}
    for kind, path in (("r", a.thuong), ("m", a.mall)):
        n = 0
        for row in read_rows(path):
            if len(row) < 4 or not row[0].isdigit() or pct(row[-1]) is None:
                continue
            item = by_id.setdefault(row[0], {"path": tuple(p for p in row[1:-2] if p)})
            item[kind] = pct(row[-1])
            n += 1
        print(f"  {kind}: {n} dòng")
    leaves = {}
    for cat_id, item in by_id.items():
        for kind in ("r", "m"):
            if kind in item:
                add(leaves, item["path"], kind, item[kind], cat_id)
    write("lazada", a.tu, leaves, "Lazada: Tỷ lệ phần trăm phí cố định theo ngành hàng, tệp NBH thường + LazMall")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="san", required=True)
    for name, fn, files in (("shopee", shopee, ("thuong", "mall")), ("tiktok", tiktok, ("bang",)), ("lazada", lazada, ("thuong", "mall"))):
        p = sub.add_parser(name)
        for f in files:
            p.add_argument(f"--{f}", required=True, help="đường dẫn tệp PDF")
        p.add_argument("--tu", required=True, help="ngày hiệu lực, dạng 2027-01-01")
        p.set_defaults(fn=fn)
    args = ap.parse_args()
    args.fn(args)
