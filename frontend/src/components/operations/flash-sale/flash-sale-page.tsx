"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Info, Loader2, Pencil, PlugZap, Plus, Repeat, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { CampaignForm } from "@/components/operations/flash-sale/campaign-form";
import { CopyCampaignDialog } from "@/components/operations/flash-sale/copy-campaign-dialog";
import { FlashSaleSessions } from "@/components/operations/flash-sale/flash-sale-sessions";
import { dayTimeLabel, liveSessionOf, modeNotice, patternOfSlot, sessionSlotLabel, shortDate, slotKey, slotLabel } from "@/components/operations/flash-sale/shared";
import { OperationsFrame } from "@/components/operations/operations-frame";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { Switch } from "@/components/ui/switch";
import {
  apiErrorMessage,
  deleteFlashSaleCampaign,
  fetchFlashSaleChannel,
  fetchFlashSaleChannels,
  setFlashSaleCampaignEnabled,
  type FlashSaleCampaignRow,
  type FlashSaleChannelDetail,
  type FlashSaleChannelRow,
  type FlashSaleMode,
} from "@/lib/api";
import { CHANNEL_META } from "@/lib/channel-meta";
import { formatNumber } from "@/lib/format";
import { startTiktokAuthorize } from "@/lib/tiktok-authorize";
import { TEXT_SUB, TEXT_TABLE_HEAD } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * TẠO FLASH SALE TỰ ĐỘNG — mục con thứ ba của Trợ lý vận hành (anh Trung đặt tên + vị trí 21/12/2026).
 * docs/FLASH-SALE-TU-DONG.md.
 *
 * MỘT MÀN (anh Trung 23/12/2026: "Cái này phải thực hiện trên một màn hình luôn"):
 *   · đầu trang: hai tab Shopee · TikTok + ô chọn gian;
 *   · danh sách chiến dịch của gian — một chiến dịch = MỘT khung giờ, mỗi dòng có công tắc, Sửa, Sao chép;
 *   · form tạo / sửa mở NGAY trên màn này (campaign-form.tsx): khung giờ → tên → sản phẩm → giá và số
 *     lượng → Lưu;
 *   · cuối trang: các đợt gần đây (Hubsell đã đưa lên sàn gì, sàn từ chối gì).
 * Sàn và gian đang xem ghi vào địa chỉ (?san=…&gian=…) để tải lại / gửi link không mất chỗ.
 *
 * Hai sàn khác nhau ở đâu (chọn khung của sàn hay tự đặt giờ, số lượng có bắt buộc không, có kết quả từng
 * đợt không) thì đọc từ `traits` máy chủ trả theo gian — màn này không rẽ theo tên sàn.
 * Gian TikTok ủy quyền trước khi Hubsell có quyền tạo khuyến mãi: hiện MỘT hộp với MỘT nút Kết nối lại, không
 * hiện gì khác (anh Trung 26/12/2026: gian nào muốn dùng thì tự kết nối lại).
 */

type PlatformTab = "SHOPEE" | "TIKTOK";
const PLATFORM_TABS: PlatformTab[] = ["SHOPEE", "TIKTOK"];

function readParams(): { platform: PlatformTab; channelId: string | null } {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  return { platform: (q.get("san") ?? "").toUpperCase() === "TIKTOK" ? "TIKTOK" : "SHOPEE", channelId: q.get("gian") };
}

function writeParams(platform: PlatformTab, channelId: string | null) {
  const url = new URL(window.location.href);
  if (platform === "SHOPEE") url.searchParams.delete("san");
  else url.searchParams.set("san", platform.toLowerCase());
  if (channelId) url.searchParams.set("gian", channelId);
  else url.searchParams.delete("gian");
  window.history.replaceState(window.history.state, "", url.toString());
}

/** Worker hỏi vé mỗi 15 giây, dừng đợt rồi đọc lại phần sàn giữ tối đa 20 giây → 45 giây là đủ cho một lượt. */
const STOP_FOLLOW_UP_MS = 45_000;

function Notice({ tone, children }: { tone: "info" | "warn"; children: React.ReactNode }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", tone === "info" ? "border-sky-200 bg-sky-50 text-sky-800" : "border-amber-200 bg-amber-50 text-amber-900")}>
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function FlashSalePage() {
  const [list, setList] = useState<{ mode: FlashSaleMode; channels: FlashSaleChannelRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [platform, setPlatform] = useState<PlatformTab>("SHOPEE");
  const [channelId, setChannelId] = useState<string | null>(null);

  useEffect(() => {
    const p = readParams();
    setPlatform(p.platform);
    setChannelId(p.channelId);
    fetchFlashSaleChannels()
      .then(setList)
      .catch((err) => setError(apiErrorMessage(err, "Không tải được danh sách gian")));
  }, []);

  const channels = useMemo(() => (list?.channels ?? []).filter((c) => c.channelName === platform), [list, platform]);
  // Gian đang xem: gian ghi trong địa chỉ nếu thuộc tab này, không thì gian đầu của tab.
  const current = channels.find((c) => c.id === channelId) ?? channels[0] ?? null;

  const choose = (p: PlatformTab, id: string | null) => {
    setPlatform(p);
    setChannelId(id);
    writeParams(p, id);
  };

  const countOf = (p: PlatformTab) => list?.channels.filter((c) => c.channelName === p).length;

  return (
    <OperationsFrame>
      <PageHeaderBand>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Mỗi chiến dịch là một khung giờ Flash Sale của Shop. Tới giờ, Hubsell tự đưa lên sàn với giá và số lượng bạn đặt, báo trước nếu giá
          dưới hòa vốn{platform === "SHOPEE" ? ", và chỉ đưa lên sát giờ để sàn không giữ tồn lâu" : ""}.
        </p>
        <PageTabs
          ariaLabel="Sàn"
          className="mt-2 border-b-0"
          tabs={PLATFORM_TABS.map((p) => ({ key: p, label: CHANNEL_META[p].label, count: countOf(p), countTitle: "Số gian đang kết nối" }))}
          value={platform}
          onChange={(p) => choose(p, null)}
        />
      </PageHeaderBand>

      {!list ? (
        <Card className="flex min-h-[240px] items-center justify-center">
          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Đang tải…
            </span>
          )}
        </Card>
      ) : !current ? (
        <Card className="px-6 py-12 text-center text-sm text-muted-foreground">Chưa có gian {CHANNEL_META[platform].label} nào đang kết nối.</Card>
      ) : !current.supported ? (
        <>
          <Notice tone="warn">{current.note}</Notice>
          <Card className="gap-0 p-0">
            <ul className="divide-y">
              {channels.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0 truncate font-medium text-slate-900">{c.shopName}</span>
                  <span className={TEXT_SUB}>Chưa mở</span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : (
        <>
          {channels.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-900">
              <label htmlFor="fs-channel" className="font-medium">
                Gian hàng
              </label>
              <NativeSelect id="fs-channel" className="w-full max-w-sm" value={current.id} onChange={(e) => choose(platform, e.target.value)}>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.shopName}
                    {c.campaignCount > 0 ? ` (${c.enabledCount}/${c.campaignCount} chiến dịch đang bật)` : ""}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {current.needsReauth ? <ReconnectCard key={current.id} channel={current} /> : <ChannelCampaigns key={current.id} channel={current} />}
        </>
      )}
    </OperationsFrame>
  );
}

// ───────────────────────── Gian phải kết nối lại ─────────────────────────

/**
 * Gian ủy quyền cho Hubsell TRƯỚC khi sàn cấp quyền tạo khuyến mãi: token cũ không có quyền này, phải đi
 * lại bước ủy quyền trên sàn. Một nút, đưa thẳng sang trang ủy quyền của đúng gian này; xong sàn trả về
 * trang Kênh bán.
 */
function ReconnectCard({ channel }: { channel: FlashSaleChannelRow }) {
  const [going, setGoing] = useState(false);
  async function reconnect() {
    setGoing(true);
    try {
      await startTiktokAuthorize(channel.id);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa mở được trang ủy quyền của sàn"));
      setGoing(false);
    }
  }
  return (
    <Card className="items-center gap-3 px-6 py-10 text-center">
      <p className="text-sm font-medium text-slate-900">Kết nối lại gian “{channel.shopName}” để dùng Flash Sale tự động</p>
      <p className="max-w-lg text-sm text-muted-foreground">
        Gian này kết nối với Hubsell trước khi {CHANNEL_META[channel.channelName].label} cấp quyền tạo khuyến mãi. Kết nối lại mất khoảng một phút, không mất đơn
        hay cài đặt; đồng bộ đơn và tồn kho vẫn chạy bình thường trong lúc đó.
      </p>
      <Button onClick={reconnect} disabled={going}>
        {going ? <Loader2 className="size-4 animate-spin" /> : <PlugZap className="size-4" />}
        Kết nối lại gian
      </Button>
    </Card>
  );
}

// ───────────────────────── Chiến dịch của một gian ─────────────────────────

function ChannelCampaigns({ channel }: { channel: FlashSaleChannelRow }) {
  const [data, setData] = useState<FlashSaleChannelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Mốc "bây giờ" lấy lúc tải dữ liệu (không gọi Date.now() trong lúc vẽ).
  const [loadedAt, setLoadedAt] = useState(0);
  /** null = form đóng · "new" = đang tạo · chiến dịch = đang sửa. */
  const [form, setForm] = useState<"new" | FlashSaleCampaignRow | null>(null);
  const [copying, setCopying] = useState<FlashSaleCampaignRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchFlashSaleChannel(channel.id));
      setLoadedAt(Date.now());
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err, "Không tải được gian này"));
    }
  }, [channel.id]);
  useEffect(() => {
    void load();
  }, [load]);

  // Dừng đợt đang chạy là việc của worker (lượt kế, trong khoảng một phút) → tải lại MỘT lần sau đó để
  // dòng "Đang dừng" thành "Đã dừng" mà khách không phải tự tải lại trang.
  const followUp = useRef<number | null>(null);
  useEffect(() => () => {
    if (followUp.current !== null) window.clearTimeout(followUp.current);
  }, []);
  const reloadSoon = () => {
    if (followUp.current !== null) window.clearTimeout(followUp.current);
    followUp.current = window.setTimeout(() => void load(), STOP_FOLLOW_UP_MS);
  };

  async function act(id: string, fn: () => Promise<unknown>, okMessage: string) {
    if (busy) return;
    setBusy(id);
    try {
      await fn();
      toast.success(okMessage);
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Không thực hiện được"));
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <Card className="flex min-h-[240px] items-center justify-center">
        {error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Đang tải…
          </span>
        )}
      </Card>
    );
  }

  const { campaigns, limits, traits } = data;
  const freeSlot = traits.slotMode === "free";
  /** Câu nói thêm khi dừng một đợt đang chạy: sàn có giữ tồn thì nhả, không thì chỉ có giá về giá thường. */
  const stopEffect = traits.holdsStock ? "giá về giá thường, sàn nhả phần tồn đang giữ" : "giá về giá thường";
  const editing = form && form !== "new" ? form : null;
  /** Khung đã có chiến dịch (trừ chiến dịch đang sửa): khóa → tên. */
  const takenExcept = (exceptId: string | null) => new Map(campaigns.filter((c) => c.id !== exceptId).map((c) => [slotKey({ startMin: c.slotStartMin, endMin: c.slotEndMin }), c.name]));
  const notice = modeNotice(data.mode);
  const full = campaigns.length >= limits.campaignsPerChannel;
  const GRID = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 lg:grid-cols-[9rem_minmax(0,1.4fr)_5.5rem_minmax(0,1.3fr)_3rem_6.5rem]";

  return (
    <>
      {notice && <Notice tone="info">{notice}</Notice>}
      {data.lastRun.error && <Notice tone="warn">Lượt gần nhất: {data.lastRun.error}</Notice>}

      <Card className="gap-0 overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Chiến dịch của gian</h2>
          <span className={TEXT_SUB}>
            {formatNumber(campaigns.filter((c) => c.enabled).length)}/{formatNumber(campaigns.length)} đang bật
          </span>
          <Button size="sm" className="ml-auto" onClick={() => setForm("new")} disabled={form !== null || full} title={full ? `Mỗi gian tối đa ${limits.campaignsPerChannel} chiến dịch` : undefined}>
            <Plus className="size-4" />
            Tạo chiến dịch
          </Button>
        </div>
        {campaigns.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">Chưa có chiến dịch nào</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
              Tạo một chiến dịch cho một khung giờ: {freeSlot ? "đặt giờ chạy" : "chọn khung"}, chọn sản phẩm, đặt giá và số lượng. Muốn chạy khung khác thì sao
              chép.
            </p>
          </div>
        ) : (
          <>
            <div className={cn(TEXT_TABLE_HEAD, GRID, "hidden border-b py-2 lg:grid")}>
              <span>Khung giờ</span>
              <span>Chiến dịch</span>
              <span className="text-right">Sản phẩm</span>
              <span>Lần chạy kế</span>
              <span>Bật</span>
              <span />
            </div>
            <ul className="divide-y">
              {campaigns.map((c) => {
                const sale = patternOfSlot(data.slots.patterns, c.slotStartMin, c.slotEndMin)?.kind === "sale";
                const isEditing = editing?.id === c.id;
                return (
                  <li key={c.id} className={cn(GRID, isEditing && "bg-slate-50")}>
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="text-sm font-semibold tabular-nums text-slate-900">{slotLabel(c.slotStartMin, c.slotEndMin)}</span>
                      {sale && <span className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">ngày sale</span>}
                    </span>
                    <span className="order-last col-span-2 min-w-0 lg:order-none lg:col-span-1">
                      <span className="block truncate text-sm text-slate-900" title={c.name}>
                        {c.name}
                      </span>
                      <span className={cn(TEXT_SUB, "flex flex-wrap items-center gap-x-1")}>
                        {c.repeatDaily ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Repeat className="size-3" aria-hidden /> lặp lại mỗi ngày
                          </span>
                        ) : (
                          `chỉ ngày ${c.runDate ? shortDate(c.runDate) : "—"}`
                        )}
                        <span className="whitespace-nowrap">· lên sàn trước {c.leadMinutes} phút</span>
                      </span>
                    </span>
                    <span className="hidden text-right text-sm tabular-nums text-slate-900 lg:block">{formatNumber(c.productCount)}</span>
                    <span className="order-last col-span-2 text-sm text-slate-900 lg:order-none lg:col-span-1">
                      {!c.enabled ? (
                        <span className={TEXT_SUB}>Đang tắt</span>
                      ) : c.next ? (
                        <>
                          <span className="block tabular-nums">{sessionSlotLabel(c.next.startAt, c.next.endAt)}</span>
                          <span className={cn(TEXT_SUB, "block tabular-nums")}>đưa lên sàn {dayTimeLabel(c.next.createAt)}</span>
                        </>
                      ) : freeSlot ? (
                        // Shop tự đặt giờ thì chiến dịch lặp lại luôn có lần chạy kế; chỉ chiến dịch một ngày mới hết lượt.
                        <span className={TEXT_SUB}>Đã qua ngày chạy</span>
                      ) : (
                        <span className={TEXT_SUB} title="Sàn chỉ cho biết khung giờ trong khoảng 15 ngày tới">
                          Sàn chưa mở khung này trong những ngày tới
                        </span>
                      )}
                    </span>
                    <span className="flex justify-end lg:justify-start">
                      <Switch
                        checked={c.enabled}
                        disabled={busy !== null}
                        onCheckedChange={(v) => {
                          const running = v ? null : liveSessionOf(data.sessions, c.id, Date.now());
                          if (
                            running &&
                            !window.confirm(
                              `Đợt ${sessionSlotLabel(running.startAt, running.endAt)} của chiến dịch “${c.name}” đang chạy trên sàn.\n\nTắt chiến dịch thì Hubsell dừng luôn đợt này: ${stopEffect}. Bật lại chiến dịch thì đợt chạy từ khung kế, không chạy lại khung này.`
                            )
                          ) {
                            return;
                          }
                          void act(
                            c.id,
                            () => setFlashSaleCampaignEnabled(channel.id, c.id, v),
                            v ? "Đã bật chiến dịch." : running ? "Đã tắt. Hubsell đang dừng đợt đang chạy trên sàn, khoảng một phút." : "Đã tắt. Đợt chưa chạy được gỡ khỏi sàn."
                          );
                          if (running) reloadSoon();
                        }}
                        aria-label={`Bật / tắt chiến dịch ${c.name}`}
                      />
                    </span>
                    <span className="order-last col-span-2 flex justify-end gap-1 lg:order-none lg:col-span-1">
                      <IconButton label="Sửa chiến dịch" disabled={form !== null} onClick={() => setForm(c)}>
                        <Pencil className="size-4" />
                      </IconButton>
                      <IconButton label="Sao chép sang khung giờ khác" disabled={busy !== null} onClick={() => setCopying(c)}>
                        <Copy className="size-4" />
                      </IconButton>
                      <IconButton
                        label="Xóa chiến dịch"
                        danger
                        disabled={busy !== null || form !== null}
                        onClick={() => {
                          const running = liveSessionOf(data.sessions, c.id, Date.now());
                          const ask = running
                            ? `Xóa chiến dịch “${c.name}”?\n\nĐợt ${sessionSlotLabel(running.startAt, running.endAt)} của nó đang chạy trên sàn: Hubsell sẽ dừng luôn đợt này (${stopEffect}). Đợt chưa chạy được gỡ khỏi sàn.`
                            : `Xóa chiến dịch “${c.name}”? Đợt chưa chạy của nó sẽ được gỡ khỏi sàn.`;
                          if (window.confirm(ask)) {
                            void act(c.id, () => deleteFlashSaleCampaign(channel.id, c.id), running ? "Đã xóa chiến dịch. Hubsell đang dừng đợt đang chạy trên sàn." : "Đã xóa chiến dịch.");
                            if (running) reloadSoon();
                          }
                        }}
                      >
                        {busy === c.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                      </IconButton>
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {form !== null && (
        <CampaignForm
          key={editing?.id ?? "new"}
          data={data}
          editing={editing}
          taken={takenExcept(editing?.id ?? null)}
          onClose={() => setForm(null)}
          onSaved={load}
          onCopy={(c) => setCopying(c)}
        />
      )}

      <FlashSaleSessions data={data} now={loadedAt} />

      {copying && (
        <CopyCampaignDialog channelId={channel.id} campaign={copying} patterns={data.slots.patterns} freeSlot={freeSlot} taken={takenExcept(null)} onClose={() => setCopying(null)} onDone={load} />
      )}
    </>
  );
}

function IconButton({ label, danger, disabled, onClick, children }: { label: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn("rounded p-1.5 text-muted-foreground disabled:opacity-40", danger ? "enabled:hover:bg-red-50 enabled:hover:text-red-600" : "enabled:hover:bg-muted enabled:hover:text-foreground")}
    >
      {children}
    </button>
  );
}
