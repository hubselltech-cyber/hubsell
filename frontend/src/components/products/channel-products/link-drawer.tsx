"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, Link2, Loader2, Search, Sparkles, Warehouse } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ApiError,
  fetchProducts,
  linkMappingPairs,
  unlinkChannelProducts,
  type ChannelProduct,
} from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

import {
  groupWarehouseProducts,
  isStandardSku,
  mergeLinesForBulkLink,
  sellerSkuOf,
  suggestVariantMapping,
  variantLabel,
  warehouseAffinity,
  warehouseSeedTerms,
  type ChannelGroup,
  type LinkLine,
  type WarehouseAffinity,
  type WarehouseGroup,
} from "./shared";

/**
 * NGĂN KÉO "NỐI SẢN PHẨM" (docs/SAN-PHAM-TREN-SAN-THIET-KE-LAI.md mục 6.2).
 *
 * Trái = các phân loại của MỘT sản phẩm sàn; phải = chọn MỘT sản phẩm kho (tìm theo tên / mã,
 * gợi ý sẵn theo mã trùng) → máy ghép từng phân loại theo mã rồi theo tên; khách chỉ sửa chỗ lệch
 * bằng dropdown (chỉ liệt kê phân loại của sản phẩm kho đã chọn). Một nút Xác nhận.
 *
 * CHỈ NỐI, KHÔNG TẠO SKU KHO (anh Trung 05/11: "việc kiểm soát sản phẩm kho hoàn toàn nằm ở bên
 * Tổng kho") — ô "Tạo SKU" đã gỡ. Phân loại chưa có SKU kho tương ứng thì để "chưa ghép" + dòng chỉ
 * sang Tổng kho; đừng thêm lại đường tạo ở đây.
 *
 * MỘT CHIỀU (anh Trung 05/11 tối): chỉ nối từ sản phẩm sàn về Tổng kho — luồng ngược "Tổng kho › Nối gian"
 * (mở ngăn kéo với SKU kho cố định) đã gỡ; đừng thêm lại.
 * Nối trên đơn hàng: `group` dựng từ /mappings/lookup, `source="order"`.
 *
 * 19/11/2026 (anh Trung xem prod):
 *   · Ô tìm mở ra TRỐNG, chữ mờ "Tìm sản phẩm kho muốn nối". Trước đó ô bị điền sẵn từ khóa mồi (mã sàn đầu
 *     tiên / 4 chữ đầu tên) — khách không hiểu chữ đó ở đâu ra, và mồi không khớp thì hộp mở ra đã báo
 *     "Không có sản phẩm kho nào khớp". Từ khóa mồi vẫn chạy NGẦM khi ô còn trống để có gợi ý sẵn + tự chọn
 *     khi trùng mã; khách gõ gì thì tìm theo chữ khách gõ.
 *   · Mỗi dòng gợi ý + sản phẩm đã chọn mang nhãn "Tổng kho" (đối xứng với nhãn sàn ở bảng ngoài) để seller
 *     biết mình đang chọn một sản phẩm trong Tổng kho chứ không phải sản phẩm trên sàn.
 *
 * 10/12/2026 (khách: "giống tới 80% mà còn không gợi ý", "đăng bán sàn không bao giờ tạo SKU"; anh Trung chốt thứ tự
 * "ưu tiên SKU, gần giống SKU, rồi mới tới tên" — docs mục 16):
 *   · Ghép phân loại có thêm bước GẦN ĐÚNG (shared.ts › suggestVariantMapping). Dòng máy điền kiểu này mang chữ
 *     "Gần đúng: <tên phân loại kho> — kiểm lại" + dòng đếm ở chân hộp; khách tự chọn lại thì chữ đó mất. Khách vẫn phải bấm Nối.
 *   · Ô tìm còn trống thì máy thử LẦN LƯỢT các từ khóa mồi (mã → gốc mã → tên, warehouseSeedTerms) tới khi ra sản
 *     phẩm kho giống (warehouseAffinity); có đúng MỘT sản phẩm giống thì chọn sẵn theo thứ tự trùng mã → gần giống mã →
 *     mọi phân loại ghép được theo tên. Khách gõ tìm thì chỉ tự chọn khi trùng mã hệt (như trước).
 *   · Sửa lỗi có từ 05/11: lượt mở thứ hai trở đi máy không tự chọn sản phẩm kho (xem chú thích ở chỗ setPicked).
 *
 * 23/12/2026 — NỐI NHIỀU SẢN PHẨM SÀN MỘT LẦN (khách đăng một mặt hàng thành hàng chục sản phẩm cùng mã SKU, phải mở
 * hộp này từng sản phẩm; anh Trung: "khách tích chọn và có một nút nối cho các SKU mà khách cho là giống nhau"):
 *   · Trang truyền `groups` (các sản phẩm sàn đã tích) thay cho `group`. Vẫn chọn MỘT sản phẩm kho; bảng ghép gom các
 *     phân loại CHƯA nối cùng mã người bán thành một dòng (shared.ts › mergeLinesForBulkLink) — 31 sản phẩm × 9 phân
 *     loại vẫn chỉ 9 dòng, chọn SKU kho một lần cho cả dòng. Phân loại đã nối giữ nguyên, không bày.
 *   · Mọi luật gợi ý dùng lại nguyên của ca một sản phẩm, chạy trên dòng đại diện của từng dòng ghép.
 */
type RowChoice = { kind: "keep" } | { kind: "product"; productId: string; near?: boolean } | { kind: "none" };

/** Mỗi lượt gọi /link-batch nhận tối đa 500 cặp. */
const LINK_CHUNK = 500;

export function LinkDrawer({
  open,
  onOpenChange,
  group,
  groups,
  source = "manual",
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: ChannelGroup | null;
  /** Nối NHIỀU sản phẩm sàn đã tích trong một lần (thay cho `group`). */
  groups?: ChannelGroup[] | null;
  source?: "manual" | "order";
  onDone?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [results, setResults] = useState<WarehouseGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<WarehouseGroup | null>(null);
  const [choices, setChoices] = useState<Record<string, RowChoice>>({});
  const [busy, setBusy] = useState(false);

  const bulk = groups && groups.length > 0 ? groups : null;
  /** Sản phẩm sàn lấy tên cho tiêu đề + từ khóa mồi (nối nhiều: sản phẩm đầu tiên đã tích). */
  const head = bulk ? bulk[0] : group;
  const openKey = bulk ? bulk.map((g) => g.key).join("|") : group?.key;

  // DÒNG GHÉP. Một sản phẩm: mỗi phân loại một dòng, phân loại CHƯA nối lên đầu (ca "Nối nốt" 50/51: việc cần làm
  // phải thấy ngay, không phải cuộn tìm). Nhiều sản phẩm: chỉ phân loại chưa nối, cùng mã người bán gom một dòng.
  const lines = useMemo<LinkLine[]>(() => {
    if (bulk) return mergeLinesForBulkLink(bulk);
    return [...(group?.rows ?? [])]
      .sort((a, b) => Number(Boolean(a.productId)) - Number(Boolean(b.productId)))
      .map((r) => ({ id: r.id, rep: r, members: [r] }));
  }, [bulk, group]);
  /** Dòng đại diện của từng dòng ghép — thứ đem đi tìm sản phẩm kho và gợi ý ghép. */
  const rows = useMemo(() => lines.map((l) => l.rep), [lines]);

  // Từ khóa mồi cho lúc ô tìm còn trống (mã → gốc mã → tên). Chạy ngầm, không điền vào ô.
  const seeds = useMemo(() => (head ? warehouseSeedTerms(head.title, rows) : []), [head, rows]);
  const seedKey = seeds.join("\n");

  // Mở lần nào dựng lại lần đó.
  useEffect(() => {
    if (!open || !head) return;
    setQuery("");
    setDebounced("");
    setChoices({});
    setPicked(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openKey]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const terms = debounced ? [debounced] : seeds;
    if (!open || terms.length === 0) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const unlinked = rows.filter((r) => !r.productId);
    const rank = (a: WarehouseAffinity) => (a === "exact" ? 0 : a === "near" ? 1 : a === "name" ? 2 : 3);
    /** Tìm một từ khóa → nhóm kho kèm mức giống, giống nhất lên đầu. */
    const lookup = async (term: string) => {
      // wholeGroups: lấy ĐỦ phân loại của mẫu hàng tìm thấy. Thiếu cờ này thì tìm bằng một mã SKU chỉ ra đúng một
      // phân loại kho → các phân loại sàn còn lại không có gì để ghép (22/12/2026).
      const res = await fetchProducts({ search: term, page: 1, pageSize: 60, view: "grouped", wholeGroups: true });
      return groupWarehouseProducts(res.items)
        .map((g) => ({ g, aff: warehouseAffinity(unlinked, g) }))
        .sort((a, b) => rank(a.aff) - rank(b.aff));
    };
    setSearching(true);
    (async () => {
      // Khách gõ: đúng một lượt tìm. Ô trống: thử lần lượt các từ khóa mồi, dừng ở từ đầu tiên ra sản phẩm kho
      // giống (theo mã, rồi theo tên phân loại); không từ nào ra thì bày kết quả của từ đầu tiên có kết quả.
      let shown: Awaited<ReturnType<typeof lookup>> = [];
      for (const term of terms) {
        const found = await lookup(term);
        if (cancelled) return;
        if (found.some((x) => x.aff)) {
          shown = found;
          break;
        }
        if (shown.length === 0) shown = found;
      }
      setResults(shown.slice(0, 8).map((x) => x.g));
      // Chưa chọn gì mà có đúng MỘT nhóm trùng mã với dòng sàn → chọn luôn (gợi ý chắc). Khách chưa gõ gì và
      // không có nhóm trùng mã: đúng MỘT nhóm gần giống mã thì chọn sẵn; không có nữa thì đúng MỘT nhóm mà mọi
      // phân loại ghép được theo tên (dòng ghép gần đúng mang chữ "kiểm lại").
      // PHẢI hỏi giá trị `picked` LÚC NÀY (setPicked dạng hàm), không đọc biến `picked` của lượt vẽ: hộp này luôn
      // nằm sẵn trên trang nên lượt mở thứ hai còn thấy sản phẩm kho của lượt trước → máy tưởng "đã chọn rồi" và
      // không tự chọn nữa (lỗi "lần đầu gợi ý, lần sau không" khách báo 10/12/2026).
      const only = (a: WarehouseAffinity) => {
        const hit = shown.filter((x) => x.aff === a);
        return hit.length === 1 ? hit[0].g : null;
      };
      const has = (a: WarehouseAffinity) => shown.some((x) => x.aff === a);
      const auto = has("exact") ? only("exact") : debounced ? null : has("near") ? only("near") : only("name");
      if (auto) setPicked((cur) => cur ?? auto);
    })()
      .catch(() => {
        if (!cancelled) setResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, debounced, seedKey]);

  // Đổi sản phẩm kho đã chọn → gợi ý lại toàn bộ ghép.
  useEffect(() => {
    if (!picked) {
      setChoices({});
      return;
    }
    const sug = suggestVariantMapping(
      rows.filter((r) => !r.productId),
      picked.variants,
      rows
    );
    const next: Record<string, RowChoice> = {};
    for (const r of rows) {
      const s = sug.get(r.id);
      if (r.productId) next[r.id] = { kind: "keep" };
      else if (s) next[r.id] = { kind: "product", productId: s.productId, near: s.near };
      else next[r.id] = { kind: "none" };
    }
    setChoices(next);
  }, [picked, rows]);

  // Mỗi dòng ghép đã chọn SKU kho → mọi phân loại sàn của dòng đó nối về SKU ấy.
  const pendingLines = lines.filter((l) => choices[l.id]?.kind === "product");
  const pendingPairs = pendingLines.flatMap((l) => {
    const productId = (choices[l.id] as { productId: string }).productId;
    return l.members.map((m) => ({ channelProductId: m.id, productId }));
  });
  const pendingCount = pendingPairs.length;
  /** Số dòng máy điền theo kiểu GẦN ĐÚNG mà khách chưa tự chọn lại. */
  const nearCount = rows.filter((r) => {
    const c = choices[r.id];
    return c?.kind === "product" && c.near;
  }).length;
  const unresolved = rows.filter((r) => choices[r.id]?.kind === "none").length;

  // Cùng một SKU kho gán cho ≥2 DÒNG → cảnh báo (vẫn cho nối: 2 phân loại sàn cùng về một mã là ca có thật).
  // Đếm theo dòng ghép, không theo phân loại: một dòng gom 31 phân loại cùng mã thì không phải "trùng dòng khác".
  const dupTargets = useMemo(() => {
    const count = new Map<string, number>();
    for (const l of pendingLines) {
      const productId = (choices[l.id] as { productId: string }).productId;
      count.set(productId, (count.get(productId) ?? 0) + 1);
    }
    return new Set([...count.entries()].filter(([, n]) => n > 1).map(([id]) => id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, choices]);

  function setRow(id: string, c: RowChoice) {
    setChoices((m) => ({ ...m, [id]: c }));
  }

  async function confirm() {
    if (!head || pendingCount === 0) return;
    setBusy(true);
    let linked = 0;
    try {
      for (let i = 0; i < pendingPairs.length; i += LINK_CHUNK) {
        linked += (await linkMappingPairs(pendingPairs.slice(i, i + LINK_CHUNK), source)).linked;
      }
      toast.success(
        bulk
          ? `Đã nối ${formatNumber(linked)} phân loại của ${formatNumber(bulk.length)} sản phẩm sàn về Tổng kho.`
          : `Đã nối ${formatNumber(linked)} phân loại — ${head.title}`
      );
      onDone?.();
      onOpenChange(false);
    } catch (err) {
      // Nối nhiều lượt mà hỏng giữa chừng: nói rõ đã nối được bao nhiêu rồi tải lại bảng, khách bấm lại là nối nốt.
      const msg = err instanceof ApiError ? err.message : "Không nối được";
      toast.error(linked > 0 ? `Mới nối được ${formatNumber(linked)} / ${formatNumber(pendingCount)} phân loại. ${msg}` : msg, { duration: 8000 });
      if (linked > 0) onDone?.();
    } finally {
      setBusy(false);
    }
  }

  async function unlinkOne(r: ChannelProduct) {
    setBusy(true);
    try {
      await unlinkChannelProducts([r.id]);
      toast.success(`Đã gỡ nối ${variantLabel(r)}`);
      onDone?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không gỡ được");
    } finally {
      setBusy(false);
    }
  }

  if (!head) return null;
  const meta = CHANNEL_META[head.channelName];
  const openRowCount = lines.reduce((n, l) => n + l.members.length, 0);
  const shopCount = bulk ? new Set(bulk.map((g) => g.channelId)).size : 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-start gap-2 pr-8">
            <Link2 className="mt-0.5 size-4 shrink-0 text-primary" />
            {bulk ? (
              <span>Nối kho: {formatNumber(bulk.length)} sản phẩm sàn đã chọn</span>
            ) : (
              <span className="line-clamp-2" title={head.title}>
                Nối kho: {head.title}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {bulk ? (
              <>
                {formatNumber(shopCount)} gian · {formatNumber(openRowCount)} phân loại chưa nối
                {lines.length < openRowCount && <> — phân loại cùng mã SKU gom thành {formatNumber(lines.length)} dòng, chọn SKU kho một lần cho cả dòng</>}
                . Chọn một sản phẩm trong Tổng kho cho tất cả.
              </>
            ) : (
              <>
                {meta.label} · {head.shopName} · {formatNumber(head.total)} phân loại
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* ===== Chọn sản phẩm kho ===== */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Tìm sản phẩm kho muốn nối" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </div>
          {picked ? (
            <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
              <Check className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{picked.title}</span>
                <WarehouseLine g={picked} />
              </span>
              <Button size="xs" variant="ghost" onClick={() => setPicked(null)}>
                Chọn khác
              </Button>
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-lg border">
              {searching && results.length === 0 ? (
                <p className={cn(TEXT_SUB, "px-3 py-3")}>Đang tìm…</p>
              ) : results.length === 0 ? (
                <p className={cn(TEXT_SUB, "px-3 py-3")}>
                  {debounced ? (
                    <>
                      Không có sản phẩm kho nào khớp. Đổi từ khóa, hoặc tạo sản phẩm này ở{" "}
                      <Link href="/products" target="_blank" className="font-medium text-primary hover:underline">
                        Tổng kho
                      </Link>{" "}
                      trước rồi quay lại nối.
                    </>
                  ) : (
                    // Ô còn trống và từ khóa mồi không ra gì — chưa phải "không tìm thấy", khách chưa tìm.
                    "Gõ tên hoặc mã SKU của sản phẩm trong Tổng kho để tìm."
                  )}
                </p>
              ) : (
                results.map((g) => {
                  const aff = warehouseAffinity(
                    rows.filter((r) => !r.productId),
                    g
                  );
                  return (
                    <button
                      key={g.key}
                      type="button"
                      className="flex w-full items-center gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted"
                      onClick={() => setPicked(g)}
                    >
                      <Thumb src={g.imageUrl} alt={g.title} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{g.title}</span>
                        <WarehouseLine g={g} />
                      </span>
                      {aff === "exact" && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">
                          <Sparkles className="size-3" /> trùng mã
                        </span>
                      )}
                      {aff === "near" && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
                          <Sparkles className="size-3" /> gần giống mã
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* ===== Bảng ghép phân loại ===== */}
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full table-fixed text-sm">
            <thead className="bg-muted/40">
              <tr className={cn(TEXT_SUB, "text-left")}>
                <th className="w-[34%] px-3 py-2 font-medium">Phân loại sàn</th>
                <th className="w-[14%] px-2 py-2 text-right font-medium">{bulk ? "Số phân loại" : "Tồn sàn"}</th>
                <th className="px-3 py-2 font-medium">SKU kho</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const r = l.rep;
                const c = choices[r.id] ?? { kind: "none" as const };
                // Khóa có đuôi "(phân loại) #id" (mã trùng trong gian) vẫn là mã người bán đặt — xét phần mã, không gắn "mã máy".
                const sellerSku = sellerSkuOf(r.channelSku.trim());
                const std = isStandardSku(sellerSku);
                // Nối nhiều: mỗi phân loại trong dòng mang một khóa riêng → ghi MÃ NGƯỜI BÁN chung của cả dòng.
                const code = bulk ? sellerSku : r.channelSku;
                return (
                  <tr key={r.id} className="border-t align-top">
                    <td className="px-3 py-2">
                      <div className="truncate font-medium" title={variantLabel(r)}>
                        {bulk && !r.variantName ? sellerSku || "Không phân loại" : variantLabel(r)}
                      </div>
                      <div className={cn(TEXT_SUB, "truncate font-mono")} title={code}>
                        {code}
                        {!std && <span className="ml-1 text-amber-700"> · mã máy</span>}
                        {r.status === "DELISTED" && <span className="ml-1 text-rose-700"> · sàn đã gỡ</span>}
                      </div>
                    </td>
                    <td
                      className="px-2 py-2 text-right tabular-nums"
                      title={bulk ? `${l.members.length} phân loại sàn cùng mã ở các sản phẩm đã chọn — nối cả về SKU kho bên phải` : undefined}
                    >
                      {bulk ? formatNumber(l.members.length) : (r.channelStock ?? "—")}
                    </td>
                    <td className="px-3 py-2">
                      {c.kind === "keep" && r.product ? (
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-mono text-emerald-700">{r.product.skuCode}</span>
                            <span className={cn(TEXT_SUB, "ml-1")}>đã nối</span>
                          </span>
                          {picked && (
                            <Button size="xs" variant="ghost" onClick={() => setRow(r.id, { kind: "none" })}>
                              Đổi
                            </Button>
                          )}
                          <Button size="xs" variant="ghost" className="text-rose-700" disabled={busy} onClick={() => void unlinkOne(r)}>
                            Gỡ
                          </Button>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <NativeSelect
                            className={cn("h-8 w-full min-w-0 text-xs", c.kind === "none" && "border-amber-400")}
                            value={c.kind === "product" ? c.productId : ""}
                            disabled={!picked}
                            onChange={(e) => (e.target.value ? setRow(r.id, { kind: "product", productId: e.target.value }) : setRow(r.id, { kind: "none" }))}
                          >
                            <option value="">{picked ? "— chọn SKU kho —" : "Chọn sản phẩm kho ở trên trước"}</option>
                            {picked?.variants.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.skuCode}
                                {v.variantName ? ` · ${v.variantName}` : ""}
                                {dupTargets.has(v.id) && c.kind === "product" && c.productId === v.id ? " (trùng dòng khác)" : ""}
                              </option>
                            ))}
                          </NativeSelect>
                          {c.kind === "product" && c.near && (
                            // Kèm tên phân loại kho máy vừa chọn: trên điện thoại ô chọn chỉ đủ chỗ cho phần đầu mã
                            // ("ST-DNEE-35…" giống hệt nhau ở mọi dòng) — không có tên thì khách không kiểm được.
                            <p className="flex items-start gap-1 text-xs text-amber-700">
                              <Sparkles className="mt-0.5 size-3 shrink-0" />
                              <span className="min-w-0 break-words">Gần đúng: {nearLabel(picked, c.productId)} — kiểm lại</span>
                            </p>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {unresolved > 0 && (
          <p className={TEXT_SUB}>
            Phân loại chưa có SKU kho tương ứng thì tạo ở{" "}
            <Link href="/products" target="_blank" className="font-medium text-primary hover:underline">
              Tổng kho
            </Link>{" "}
            trước rồi quay lại nối. Trang này chỉ nối, không tạo sản phẩm kho.
          </p>
        )}
        {nearCount > 0 && (
          <p className="text-xs text-amber-700">
            {formatNumber(nearCount)} phân loại máy ghép theo mã / tên GẦN GIỐNG (chưa trùng hệt) — xem lại từng dòng trước khi bấm Nối.
          </p>
        )}
        {dupTargets.size > 0 && (
          <p className="text-xs text-amber-700">Có {dupTargets.size} SKU kho được gán cho nhiều phân loại — vẫn nối được nếu đúng là cùng một mã hàng.</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className={cn(TEXT_SUB, "tabular-nums")}>
            {pendingCount > 0 ? `${formatNumber(pendingCount)} phân loại sẽ nối` : "Chưa có phân loại nào được ghép"}
            {unresolved > 0 && ` · ${formatNumber(unresolved)} ${bulk ? "dòng " : ""}chưa ghép (có thể nối sau)`}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Đóng
            </Button>
            <Button disabled={pendingCount === 0 || busy} onClick={() => void confirm()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
              Nối {pendingCount > 0 ? formatNumber(pendingCount) : ""} phân loại
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Tên để khách nhận ra SKU kho máy vừa gợi ý: tên phân loại, không có thì mã SKU. */
function nearLabel(g: WarehouseGroup | null, productId: string): string {
  const v = g?.variants.find((x) => x.id === productId);
  return v ? (v.variantName ?? "").trim() || v.skuCode : "";
}

/**
 * Dòng phụ của một sản phẩm KHO: nhãn "Tổng kho" + mã SKU (mẫu nhiều phân loại: gốc mã + số phân loại).
 * Nhãn đối xứng với nhãn sàn (Shopee / TikTok…) cạnh tên sản phẩm ở bảng ngoài — nhìn là biết bên nào là kho.
 */
function WarehouseLine({ g }: { g: WarehouseGroup }) {
  return (
    <span className={cn(TEXT_SUB, "flex min-w-0 items-center gap-1.5")}>
      <span className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-slate-100 px-1.5 py-px text-[11px] font-medium text-slate-700">
        <Warehouse className="size-3" /> Tổng kho
      </span>
      <span className="min-w-0 truncate font-mono">
        {g.variants.length === 1 ? g.variants[0].skuCode : `${g.rootGuess || g.variants[0].skuCode}… · ${g.variants.length} phân loại`}
      </span>
    </span>
  );
}

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className="size-9 shrink-0 rounded-md border object-cover" />
  ) : (
    <div className="size-9 shrink-0 rounded-md border border-dashed bg-muted/40" />
  );
}
