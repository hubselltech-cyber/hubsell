// ============================================================
// TRỢ LÝ QUẢNG CÁO — GĐ3: TỰ THỰC THI (EXECUTOR DÙNG CHUNG SHOPEE + LAZADA)
//
// Chạy kèm xung ads trong order-auto-sync, NGAY SAU sync campaign của sàn
// (đánh giá trên số vừa sync). Các hành động:
//   CUT_BUDGET (ĐỢT B 24/09) campaign lỗ (pause_now) lần đầu trong ván → HẠ
//          ngân sách ngày (change_budget) thay vì tắt: giữ campaign sống, khóa
//          trần tiền mất; hôm đó không tắt nữa. Ngày sau vẫn pause_now → PAUSE.
//          Chỉ Shopee (Lazada không có lệnh đổi ngân sách → tắt như cũ).
//          Tắt cờ autoExecute.cutBudgetFirst thì về hành vi cũ (tắt ngay).
//   PAUSE  campaign dính verdict spike (vọt chi — khẩn, tắt ngay) hoặc pause_now
//          đã qua nấc hạ ngân sách — cắt lỗ.
//   RESUME campaign CHÍNH HUBSELL đã dừng khi ROAS cửa sổ đã kích đạt lại
//          hòa vốn × hệ số an toàn (sự cố 14/09/2026: đơn broad về trễ nên
//          một lần dừng sai phải tự đảo được, seller không phải trực).
//   RESTORE_BUDGET khi máy/người bật lại campaign có cờ hạ ngân sách → trả về
//          số gốc (hubsellBudgetBefore). Người tự đổi ngân sách trên sàn → xóa
//          cờ (ads-pause-flag.reconcileHubsellBudgetFlags), máy không trả nữa.
//          01/10/2026 (anh Trung duyệt): campaign bị hạ mà KHÔNG bị dừng, sau đó
//          hết lỗ (luật chấm Ổn, không kèm ghi chú "dưới hòa vốn nhưng chưa tiêu
//          đủ") → máy cũng tự trả số gốc ở lượt kế, không đợi ai bấm. Trước đó
//          chỉ có lệnh bật lại mới kéo theo lệnh trả, nên campaign tự hồi nằm mãi
//          ở mức đã hạ. Không trả trong chính ngày vừa hạ (một nấc mỗi ngày).
// Không đụng bid/keyword.
//
// Cú gọi lên sàn (makeActor): Shopee edit_manual_product_ads edit_action
// "pause"/"resume" — enum ĐÃ XÁC MINH: "pause" chạy thật 21/08 + 14/09, "resume"
// có trong docs chính thức (start/pause/resume/stop/delete…); Lazada
// updateCampaign switchStatus 0/1 (docs chính thức, chưa bắn thật).
//
// BA CHỐT AN TOÀN (thứ tự kiểm):
//   1. Mode per-gian trong AdsAssistantConfig.autoExecute:
//      off (mặc định) | dry_run (DIỄN TẬP: ghi sổ, KHÔNG gọi sàn) | live.
//   2. Idempotency theo VÁN: referenceId "{pause|resume}-{rowId}-{ngày}-c{cycle}"
//      unique trong AdsActionLog. cycle tăng mỗi lần người/máy bật lại → người
//      bật lại trên Seller Center là ván mới, máy được xét lại từ đầu (anh Trung
//      chốt 14/09); trong một ván mỗi ngày tối đa 1 lệnh mỗi loại.
//   3. Máy tự bật lại hôm nào thì hôm đó KHÔNG tắt lại nữa (hubsellResumedOn)
//      — tối đa một vòng dừng/bật mỗi campaign mỗi ngày, tránh giằng co.
//
// KHÔNG CÓ TRẦN LỆNH MỖI NGÀY (anh Trung chốt 30/09/2026, gỡ 01/10): chủ shop đã
// tự đặt điều kiện, chiến dịch nào vi phạm trong lượt thì máy xử lý HẾT trong lượt
// đó. Trần cũ maxActionsPerDay (5 lệnh/gian/ngày) để chiến dịch lỗ thứ 6 trở đi
// chạy tiếp mà không báo gì; căn cứ ghi kèm ("sàn giới hạn ~10 thao tác/sản phẩm/
// ngày") không có trong tài liệu Shopee Open Platform (đọc lại 01/10: các trang API
// ghi của nhóm Ads chỉ có mã lỗi ads.rate_limit.campaign_level, không kèm con số).
// Mỗi chiến dịch máy vẫn làm tối đa 4 lệnh/ngày do chốt 2 + 3 (hạ ngân sách hoặc
// tạm dừng, bật lại, trả ngân sách).
//
// THỨ TỰ MỘT LƯỢT: dừng chiến dịch VỌT CHI → hạ ngân sách / dừng chiến dịch LỖ
// (chi 7 ngày nhiều trước) → BẬT LẠI. Cầm máu trước, mở lại sau.
//
// SÀN BÁO GỌI QUÁ NHỊP (ads.rate_limit.* / HTTP 429) giữa lượt (anh Trung duyệt
// 01/10): không phải "sàn từ chối". Dòng sổ giữ trạng thái DEFERRED, máy DỪNG
// LƯỢT (không gọi dồn — FAQ 570 Shopee), các chiến dịch còn lại chưa ghi sổ; xung
// kế thử lại đúng dòng đó. Trước đó lệnh bị quá nhịp ghi FAILED và giữ khóa ngày
// → chiến dịch vi phạm chạy tiếp tới hôm sau. Thẻ điều hành gom theo gian báo
// "chưa gửi được, sẽ thử lại" (ops-alerts buildAdsDeferredAlert).
//
// Chủ shop đã tự quyết cảnh báo (decisionActive) thì executor KHÔNG đụng vào —
// người luôn thắng máy. Campaign KHÔNG có cờ Hubsell (người/sàn tắt) thì máy
// KHÔNG BAO GIỜ bật lại.
// ============================================================

import { ChannelName, Prisma, type Channel } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { classifyShopeeAdsRateLimit, editManualProductAdsRaw } from "./client";
import { resolveShopeeAdsAccess } from "../hubsell-ads";
import {
  classifyLazadaAdsRateLimit,
  lazAdsWriteOk,
  updateAdsCampaignSwitchRaw,
} from "../lazada/client";
import { getValidLazadaAccessToken } from "../lazada/service";
import { vnDateKey, vnDayStart } from "../../lib/ads-dates";
import { roasText as roasTxt, vndText as vndTxt } from "../../lib/ads-format";
import {
  assistantDecisionActive,
  computeChannelAdsInsights,
  type CampaignInsight,
} from "./ads-insights";
import {
  WINDOW_LABEL,
  normalizeAssistantConfig,
  planBudgetCut,
  type AssistantWindowKey,
  type BudgetCutPlan,
  type ShopeeAssistantConfig,
} from "./ads-assistant-rules";
import { clearHubsellBudgetFlag, clearHubsellPauseFlag } from "./ads-pause-flag";
import { ADS_AD_TYPE_GROUP } from "./ads-campaigns";
import { roasTargetWriteBlock } from "./ads-error-text";

/** Chiến dịch Nhóm nhiều SP (mục 15.7): Shopee từ chối mọi lệnh theo id này ngoài đọc hiệu suất. */
const GROUP_WRITE_ERROR =
  "Chiến dịch Nhóm nhiều sản phẩm: Shopee chưa cho gửi lệnh qua API — tạm dừng / đổi mục tiêu trên Seller Center.";

/** Verdict nào thì được phép hành động (v1: chỉ hai loại chắc tay nhất). */
const ACTIONABLE_VERDICTS = new Set(["pause_now", "spike"]);

/** Verdict ghi vào sổ cho lệnh bật lại (không phải verdict rule engine). */
export const RESUME_VERDICT = "roas_recovered";

export interface AutoExecuteResult {
  mode: "off" | "dry_run" | "live";
  candidates: number; // campaign dính verdict đáng hành động
  planned: number; // dry_run: số hành động đã ghi sổ diễn tập
  executed: number; // live: gọi sàn thành công (pause)
  failed: number; // live: sàn từ chối (lỗi lưu nguyên văn trong sổ)
  skippedDone: number; // bỏ qua vì ván này hôm nay đã hành động rồi (referenceId trùng)
  resumed: number; // live: bật lại thành công
  resumeFailed: number; // live: bật lại bị sàn từ chối
  budgetCut: number; // ĐỢT B live: hạ ngân sách thành công
  budgetCutFailed: number; // ĐỢT B live: hạ ngân sách bị sàn từ chối
  budgetRestored: number; // ĐỢT B live: trả ngân sách gốc (khi bật lại, hoặc campaign đã hết lỗ)
  budgetRestoreFailed: number; // live: lệnh trả ngân sách gốc bị sàn từ chối (cờ giữ nguyên)
  deferred: number; // live: sàn báo gọi quá nhịp → dừng lượt, xung kế thử lại (0 hoặc 1 mỗi lượt)
}

/** ĐỢT B — trạng thái nấc hạ ngân sách của campaign trong VÁN hiện tại. */
export type BudgetCutState = "none" | "today" | "earlier";

export type AutoActionKind = "pause" | "cut_budget";

export interface PlannedAutoAction {
  it: CampaignInsight;
  kind: AutoActionKind;
  /** Có với cut_budget. */
  cut: BudgetCutPlan | null;
}

/**
 * ĐỢT B — QUYẾT NẤC hành động cho một ứng viên đã qua lọc — THUẦN, vitest đánh thẳng.
 *   spike           → pause (vọt chi là khẩn, không nấc trung gian).
 *   pause_now, cờ cutBudgetFirst bật, sàn có lệnh đổi ngân sách:
 *     chưa hạ trong ván → cut_budget (không có căn cứ đặt trần → pause như cũ);
 *     đã hạ HÔM NAY     → null (một nấc mỗi ngày, đợi đơn về);
 *     đã hạ hôm trước   → pause (hạ rồi vẫn lỗ).
 *   còn lại           → pause.
 */
export function planAutoAction(
  it: CampaignInsight,
  config: ShopeeAssistantConfig,
  opts: { budgetWriteSupported: boolean; cutState: BudgetCutState }
): PlannedAutoAction | null {
  const verdict = it.assessment.verdict;
  if (verdict === "pause_now" && config.autoExecute.cutBudgetFirst && opts.budgetWriteSupported) {
    if (opts.cutState === "today") return null;
    if (opts.cutState === "none") {
      const cut = planBudgetCut({ budget: Number(it.row.budget), avgDailySpend7d: it.avgDailySpend7d });
      if (cut) return { it, kind: "cut_budget", cut };
    }
  }
  return { it, kind: "pause", cut: null };
}

/**
 * LỌC + XẾP HÀNG hành động PAUSE — logic thuần tách riêng cho vitest:
 * chỉ campaign ongoing, verdict đáng hành động, chưa bị người quyết, và hôm
 * nay máy CHƯA tự bật lại (một vòng dừng/bật mỗi ngày);
 * VỌT CHI đứng trước (tiền đang chảy từng phút), rồi tới chiến dịch lỗ; trong
 * mỗi nhóm xếp theo chi tiêu 7 ngày giảm dần (cắt chỗ chảy máu to trước).
 */
export function selectAutoActionCandidates(
  items: CampaignInsight[],
  todayKey: string = vnDateKey(0)
): CampaignInsight[] {
  return items
    .filter(
      (it) =>
        it.row.status === "ongoing" &&
        // Chiến dịch Nhóm nhiều SP (mục 15.7): sàn không nhận lệnh ghi theo id này → Trợ lý chỉ cảnh báo.
        it.row.adType !== ADS_AD_TYPE_GROUP &&
        it.assessment.verdict !== null &&
        ACTIONABLE_VERDICTS.has(it.assessment.verdict) &&
        !assistantDecisionActive(it) &&
        it.row.hubsellResumedOn !== todayKey
    )
    .sort(
      (a, b) =>
        Number(b.assessment.verdict === "spike") - Number(a.assessment.verdict === "spike") ||
        b.windows["7d"].spend - a.windows["7d"].spend
    );
}

export interface ResumeCheck {
  ok: boolean;
  window: AssistantWindowKey;
  roas: number | null;
  breakevenRoas: number | null;
  /** hòa vốn × dangerFactor — phải vượt mức này mới bật lại (tránh bật rồi tắt). */
  threshold: number | null;
  reason: string;
}

/**
 * Có nên TỰ BẬT LẠI campaign do Hubsell dừng? — THUẦN, vitest đánh thẳng.
 * Xét đúng cửa sổ luật đã kích lệnh dừng (campaign tắt thì tiền đứng yên, đơn
 * trễ vẫn về → ROAS chỉ có thể đi lên); vượt hòa vốn × dangerFactor mới bật.
 * Chỉ campaign CÓ CỜ Hubsell (người tắt thì máy không bao giờ bật).
 */
export function shouldAutoResume(
  it: CampaignInsight,
  config: ShopeeAssistantConfig
): ResumeCheck {
  const raw = it.row.hubsellPauseWindow;
  const window: AssistantWindowKey =
    raw === "3d" || raw === "7d" || raw === "30d" ? raw : "today";
  const w = it.windows[window];
  const roas = w.spend > 0 ? w.broadGmv / w.spend : null;
  const breakevenRoas = it.breakevenRoas;
  const threshold =
    breakevenRoas != null ? breakevenRoas * config.review.dangerFactor : null;
  const flagged = it.row.hubsellPausedAt != null && it.row.status === "paused";
  if (!flagged) return { ok: false, window, roas, breakevenRoas, threshold, reason: "" };
  if (roas == null || threshold == null) {
    return {
      ok: false,
      window,
      roas,
      breakevenRoas,
      threshold,
      reason: "chưa có ROAS/hòa vốn để xét bật lại",
    };
  }
  const ok = roas >= threshold;
  return {
    ok,
    window,
    roas,
    breakevenRoas,
    threshold,
    reason: ok
      ? `Cửa sổ ${WINDOW_LABEL[window]}: ROAS ${roasTxt(roas)} đã vượt hòa vốn ${roasTxt(breakevenRoas!)} × ${config.review.dangerFactor} = ${roasTxt(threshold)} (đơn từ quảng cáo đã về đủ) — Trợ lý bật lại chiến dịch.`
      : `Cửa sổ ${WINDOW_LABEL[window]}: ROAS ${roasTxt(roas)} chưa vượt ${roasTxt(threshold)} — giữ tạm dừng.`,
  };
}

/**
 * Có nên TỰ TRẢ NGÂN SÁCH GỐC cho campaign máy đã hạ mà không bị dừng? — THUẦN.
 * Đủ cả: đang chạy; còn cờ hạ của Hubsell (người tự đổi ngân sách thì cờ đã bị
 * xóa lúc đồng bộ); không phải hôm vừa hạ (đợi đơn về, một nấc mỗi ngày); và
 * luật chấm ỔN thật: verdict healthy, có hòa vốn, KHÔNG kèm ghi chú "dưới hòa
 * vốn nhưng chưa tiêu đủ ngưỡng" — tức mọi cửa sổ đủ dữ liệu đều đã qua vùng
 * vàng (cùng mức đòi hỏi với lệnh tự bật lại: hòa vốn × dangerFactor).
 */
export function shouldAutoRestoreBudget(it: CampaignInsight, todayKey: string = vnDateKey(0)): boolean {
  return (
    it.row.status === "ongoing" &&
    it.row.hubsellBudgetCutAt != null &&
    it.row.hubsellBudgetBefore != null &&
    it.row.hubsellBudgetCutOn !== todayKey &&
    it.assessment.verdict === "healthy" &&
    it.assessment.reasons.length === 0 &&
    it.breakevenRoas != null
  );
}

/**
 * Kết quả một cú ghi lên sàn — error là NGUYÊN VĂN để ghi sổ. `rateLimited` =
 * sàn từ chối vì GỌI QUÁ NHỊP (không phải từ chối nghiệp vụ): executor không
 * tính là "sàn từ chối", dừng lượt và thử lại ở xung kế.
 */
export type ActOutcome = { ok: boolean; error: string | null; rateLimited?: boolean };

/** Trạng thái sổ của lệnh thật bị sàn trả "gọi quá nhịp", đang chờ xung kế thử lại. */
export const DEFERRED_STATUS = "DEFERRED";

/**
 * Lỗi ghi lên sàn có phải "gọi quá nhịp" không — THUẦN, vitest đánh thẳng.
 * Shopee: mọi mã `ads.rate_limit.*` (campaign_level, exceed_shop_api,
 * exceed_partner_api, exceed_api — danh sách trong docs edit_manual_product_ads)
 * và HTTP 429. Lazada: cùng bộ nhận diện với luồng đọc (classifyLazadaAdsRateLimit).
 */
export function isAdsWriteRateLimited(channelName: ChannelName, error: string | null): boolean {
  if (!error) return false;
  // 13.9 bước A: cổng gọi sàn bảo "quay lại sau" (throttled / rate_limit / hard_app) → cũng là hoãn, xung kế thử lại.
  if (/^Cổng gọi sàn:/.test(error)) return true;
  if (channelName === ChannelName.LAZADA) return classifyLazadaAdsRateLimit(error) != null;
  return /rate[_.]limit/i.test(error) || classifyShopeeAdsRateLimit(error) != null;
}

export interface AdsActor {
  pause: (campaignId: string, referenceId: string) => Promise<ActOutcome>;
  resume: (campaignId: string, referenceId: string) => Promise<ActOutcome>;
  /** ĐỢT B — đổi ngân sách ngày (Shopee change_budget). Lazada: từ chối ngay, không gọi sàn. */
  changeBudget: (campaignId: string, budget: number, referenceId: string) => Promise<ActOutcome>;
  /** Sàn có lệnh đổi ngân sách qua API không (Shopee có, Lazada chưa). */
  budgetWriteSupported: boolean;
}

/**
 * Dựng hàm pause/resume theo sàn của gian (token lấy MỘT lần).
 * Shopee: edit_manual_product_ads edit_action pause|resume (kèm referenceId lên
 * sàn — sàn từ chối reference trùng, nên mỗi lệnh một mã). Lazada: updateCampaign
 * switchStatus 0|1 (idempotency chỉ nằm ở sổ phía mình — tắt một campaign đã
 * tắt là vô hại).
 */
export async function makeActor(channel: Channel): Promise<AdsActor> {
  if (channel.channelName === ChannelName.LAZADA) {
    const accessToken = await getValidLazadaAccessToken(channel);
    const call = async (campaignId: string, switchStatus: 0 | 1): Promise<ActOutcome> => {
      const raw = await updateAdsCampaignSwitchRaw({ accessToken, campaignId, switchStatus });
      const ok = lazAdsWriteOk(raw);
      const error = ok
        ? null
        : `${raw.code ?? ""} ${raw.errorMsg ?? raw.message ?? ""}`.trim() ||
          "Lazada từ chối, không kèm lý do";
      return { ok, error, rateLimited: isAdsWriteRateLimited(ChannelName.LAZADA, error) };
    };
    return {
      pause: (campaignId) => call(campaignId, 0),
      resume: (campaignId) => call(campaignId, 1),
      changeBudget: async () => ({
        ok: false,
        error: "Lazada: Hubsell chưa có lệnh đổi ngân sách qua API — chỉnh trên Seller Center.",
      }),
      budgetWriteSupported: false,
    };
  }
  // Ghi lên sàn cũng đi qua điểm chốt Hubsell Ads (cùng partner với luồng đọc).
  const { accessToken, shopId, cfg } = await resolveShopeeAdsAccess(channel);
  const call = async (
    campaignId: string,
    editAction: "pause" | "resume" | "change_budget",
    referenceId: string,
    budget?: number
  ): Promise<ActOutcome> => {
    const raw = await editManualProductAdsRaw(
      { accessToken, shopId, campaignId, editAction, referenceId, budget },
      cfg
    );
    const ok = !raw.error || raw.error === "";
    const error = ok ? null : `${raw.error}: ${raw.message ?? ""}`;
    return { ok, error, rateLimited: isAdsWriteRateLimited(ChannelName.SHOPEE, error) };
  };
  return {
    pause: (campaignId, ref) => call(campaignId, "pause", ref),
    resume: (campaignId, ref) => call(campaignId, "resume", ref),
    changeBudget: (campaignId, budget, ref) => call(campaignId, "change_budget", ref, budget),
    budgetWriteSupported: true,
  };
}

/** Sàn nào có lệnh đổi ngân sách qua API (không cần token để biết). */
export function budgetWriteSupportedFor(channel: Pick<Channel, "channelName">): boolean {
  return channel.channelName === ChannelName.SHOPEE;
}

// ---------- ĐỢT B — TRẢ NGÂN SÁCH GỐC: một chỗ cho cả máy lẫn chủ shop ----------
// Ba đường gọi: máy (vòng bật lại + vòng "đã hết lỗ" trong runAdsAutoExecute, sổ
// có khóa ngày), chủ shop bấm Bật lại, chủ shop bấm "Trả lại ngân sách" (hai
// đường sau qua restoreBudgetManual, sổ mode manual). Sàn từ chối thì GIỮ cờ.

/** Phần của dòng AdsCampaign mà lệnh trả ngân sách cần. */
type BudgetFlagRow = {
  id: string;
  campaignId: string;
  name: string;
  hubsellBudgetBefore: Prisma.Decimal | null;
  hubsellBudgetCut: Prisma.Decimal | null;
};

/** Ngân sách ngày dạng chữ — 0 là "không giới hạn" (quy ước của Shopee). */
const budgetTxt = (n: number) => (n > 0 ? vndTxt(n) : "không giới hạn");

/** "336.000₫ → 500.000₫": mức Trợ lý đã hạ → số gốc. */
function budgetRestoreMove(row: BudgetFlagRow): string {
  const cut = row.hubsellBudgetCut != null ? vndTxt(Number(row.hubsellBudgetCut)) : "—";
  return `${cut} → ${budgetTxt(Number(row.hubsellBudgetBefore))}`;
}

/** Căn cứ ghi sổ của một lệnh trả ngân sách gốc. */
function budgetRestoreReason(reason: string, row: BudgetFlagRow): string {
  return `${reason} Trả ngân sách ngày ${budgetRestoreMove(row)} (số trước khi Trợ lý hạ).`;
}

/** Gọi sàn trả số gốc; thành công thì xóa cờ hạ + ghi số mới vào bảng chiến dịch. */
async function sendBudgetRestore(actor: AdsActor, row: BudgetFlagRow, sendRef: string): Promise<ActOutcome> {
  const before = Number(row.hubsellBudgetBefore);
  let outcome: ActOutcome;
  try {
    // Shopee: ngân sách 0 = không giới hạn theo docs (campaign_budget 0) — gửi đúng số gốc.
    outcome = await actor.changeBudget(row.campaignId, before, sendRef);
  } catch (err) {
    outcome = { ok: false, error: String((err as Error).message).slice(0, 1000) };
  }
  if (outcome.ok) await clearHubsellBudgetFlag(row.id, { budget: before });
  return outcome;
}

/** Chủ shop kích lệnh trả (bấm Bật lại / Trả lại ngân sách): lệnh thật ngay, sổ mode manual. */
async function restoreBudgetManual(channel: Channel, row: BudgetFlagRow, reason: string): Promise<ActOutcome> {
  if (row.hubsellBudgetBefore == null) return { ok: true, error: null };
  const actor = await makeActor(channel); // lấy token TRƯỚC khi ghi sổ — lỗi token không để lại dòng treo
  const referenceId = `restore-${row.id}-manual-${Date.now()}`;
  const log = await prisma.adsActionLog.create({
    data: {
      channelId: channel.id,
      adsCampaignId: row.id,
      action: "restore_budget",
      mode: "manual",
      verdict: "",
      reasons: budgetRestoreReason(reason, row),
      referenceId,
      status: "PENDING",
    },
  });
  const outcome = await sendBudgetRestore(actor, row, referenceId);
  await prisma.adsActionLog.update({
    where: { id: log.id },
    data: { status: outcome.ok ? "SUCCESS" : "FAILED", error: outcome.error?.slice(0, 1000) ?? null },
  });
  return outcome;
}

/**
 * ĐỢT B — CHỦ SHOP BẤM "TRẢ LẠI NGÂN SÁCH" trong Hubsell cho campaign Trợ lý đã
 * hạ (campaign vẫn chạy, chỉ trả số gốc). Lệnh thật, ghi sổ mode manual, chỉ Shopee.
 */
export async function restoreBudgetByOwner(
  channel: Channel,
  rowId: string
): Promise<ActOutcome & { budget: number | null }> {
  const row = await prisma.adsCampaign.findFirst({ where: { id: rowId, channelId: channel.id } });
  if (!row) return { ok: false, error: "Không tìm thấy chiến dịch", budget: null };
  if (row.hubsellBudgetCutAt == null || row.hubsellBudgetBefore == null) {
    return { ok: false, error: "Chiến dịch này không do Trợ lý hạ ngân sách — chỉnh trên Seller Center.", budget: null };
  }
  if (!budgetWriteSupportedFor(channel)) {
    return { ok: false, error: "Đổi ngân sách trong Hubsell mới hỗ trợ Shopee.", budget: null };
  }
  let outcome: ActOutcome;
  try {
    outcome = await restoreBudgetManual(channel, row, "Chủ shop bấm Trả lại ngân sách trong Hubsell.");
  } catch (err) {
    outcome = { ok: false, error: String((err as Error).message).slice(0, 1000) };
  }
  if (outcome.ok) {
    await prisma.opsActivity.create({
      data: {
        ownerId: channel.userId,
        tag: "ads",
        message: `💰 Chủ shop trả lại ngân sách chiến dịch "${row.name || `#${row.campaignId}`}" (gian "${channel.shopName}") về ${budgetTxt(Number(row.hubsellBudgetBefore))} ngay trong Hubsell.`,
      },
    });
  }
  return { ...outcome, budget: outcome.ok ? Number(row.hubsellBudgetBefore) : null };
}

/**
 * SELLER BẤM "TẠM DỪNG" TRONG HUBSELL (25/09, anh Trung: "bất tiện khi phải mở Seller Center
 * mới dừng được"). Lệnh thật ngay, không qua luật, không phụ thuộc mode; ghi sổ mode "manual".
 * KHÔNG cắm cờ hubsellPausedAt: theo máy trạng thái 14/09, người dừng → máy KHÔNG BAO GIỜ tự bật lại.
 * Shopee: edit_manual_product_ads pause (đã bắn sống 14/09); Lazada: switch 0.
 */
export async function pauseCampaignByOwner(
  channel: Channel,
  rowId: string
): Promise<ActOutcome & { status: string }> {
  const row = await prisma.adsCampaign.findFirst({ where: { id: rowId, channelId: channel.id } });
  if (!row) return { ok: false, error: "Không tìm thấy chiến dịch", status: "" };
  if (row.adType === ADS_AD_TYPE_GROUP) return { ok: false, error: GROUP_WRITE_ERROR, status: row.status };
  if (row.status !== "ongoing") {
    return { ok: false, error: "Chiến dịch không đang chạy — không có gì để tạm dừng.", status: row.status };
  }
  const referenceId = `pause-${row.id}-manual-${Date.now()}`;
  const log = await prisma.adsActionLog.create({
    data: {
      channelId: channel.id,
      adsCampaignId: row.id,
      action: "pause",
      mode: "manual",
      verdict: "",
      reasons: "Chủ shop bấm Tạm dừng trong Hubsell.",
      referenceId,
      status: "PENDING",
    },
  });
  let outcome: ActOutcome;
  try {
    const actor = await makeActor(channel);
    outcome = await actor.pause(row.campaignId, referenceId);
  } catch (err) {
    outcome = { ok: false, error: String((err as Error).message).slice(0, 1000) };
  }
  await prisma.adsActionLog.update({
    where: { id: log.id },
    data: { status: outcome.ok ? "SUCCESS" : "FAILED", error: outcome.error?.slice(0, 1000) ?? null },
  });
  if (outcome.ok) {
    await prisma.adsCampaign.update({ where: { id: row.id }, data: { status: "paused" } });
    await prisma.opsActivity.create({
      data: {
        ownerId: channel.userId,
        tag: "ads",
        message: `⏸️ Chủ shop tạm dừng chiến dịch "${row.name || `#${row.campaignId}`}" (gian "${channel.shopName}") ngay trong Hubsell.`,
      },
    });
  }
  return { ...outcome, status: outcome.ok ? "paused" : row.status };
}

/**
 * SELLER BẤM "BẬT LẠI" TRONG HUBSELL (thẻ Trung tâm điều hành / bảng chiến
 * dịch) cho campaign đã tạm dừng (Trợ lý hoặc người dừng): gọi lệnh thật ngay,
 * không qua luật, không phụ thuộc mode. Ghi sổ mode "manual" để phân biệt với máy.
 */
export async function resumeCampaignByOwner(
  channel: Channel,
  rowId: string
): Promise<ActOutcome & { status: string }> {
  const row = await prisma.adsCampaign.findFirst({
    where: { id: rowId, channelId: channel.id },
  });
  if (!row) return { ok: false, error: "Không tìm thấy chiến dịch", status: "" };
  if (row.adType === ADS_AD_TYPE_GROUP) return { ok: false, error: GROUP_WRITE_ERROR, status: row.status };
  // 25/09: bật lại được cả campaign do người tạm dừng (nút Tạm dừng trong Hubsell / Seller Center),
  // không chỉ campaign Trợ lý dừng — API resume của sàn không phân biệt ai đã dừng.
  if (row.hubsellPausedAt == null && row.status !== "paused") {
    return {
      ok: false,
      error: "Chiến dịch không ở trạng thái tạm dừng — không có gì để bật lại.",
      status: row.status,
    };
  }
  const referenceId = `resume-${row.id}-manual-${Date.now()}`;
  const log = await prisma.adsActionLog.create({
    data: {
      channelId: channel.id,
      adsCampaignId: row.id,
      action: "resume",
      mode: "manual",
      verdict: "",
      reasons: "Chủ shop bấm Bật lại trong Hubsell.",
      referenceId,
      status: "PENDING",
    },
  });
  let outcome: ActOutcome;
  try {
    const actor = await makeActor(channel);
    outcome = await actor.resume(row.campaignId, referenceId);
  } catch (err) {
    outcome = { ok: false, error: String((err as Error).message).slice(0, 1000) };
  }
  await prisma.adsActionLog.update({
    where: { id: log.id },
    data: { status: outcome.ok ? "SUCCESS" : "FAILED", error: outcome.error?.slice(0, 1000) ?? null },
  });
  if (outcome.ok) {
    // Người bật lại = ván mới (cycle+1) dù trước đó ai dừng — máy đủ quyền như campaign mới.
    await clearHubsellPauseFlag(row.id, row.hubsellPauseCycle, { status: "ongoing" });
    await prisma.opsActivity.create({
      data: {
        ownerId: channel.userId,
        tag: "ads",
        message: `▶️ Chủ shop bật lại chiến dịch "${row.name || `#${row.campaignId}`}" (gian "${channel.shopName}") ngay trong Hubsell.`,
      },
    });
    // ĐỢT B: bật lại thì trả ngân sách gốc (nếu Trợ lý từng hạ). Lỗi giữ cờ, sổ có dòng FAILED.
    if (row.hubsellBudgetBefore != null) {
      try {
        await restoreBudgetManual(channel, row, "Chủ shop bật lại chiến dịch trong Hubsell.");
      } catch (err) {
        console.warn(`[Ads] Trả ngân sách sau khi bật lại lỗi "${row.name}":`, (err as Error).message);
      }
    }
  }
  return { ...outcome, status: outcome.ok ? "ongoing" : row.status };
}

export async function runAdsAutoExecute(
  channel: Channel
): Promise<AutoExecuteResult> {
  // Đọc CẤU HÌNH trước (một dòng JSON) — mode off hoặc Trợ lý tắt thì dừng ngay.
  // Trước 27/09/2026 hàm này tính trọn insights (kéo P&L 30 ngày tới 2.000 đơn)
  // rồi mới kiểm mode → mỗi pulse 30'/60' đốt egress Supabase dù tự thực thi
  // đang OFF ở mọi gian (mặc định). Khi mode ≠ off, insights bên dưới vẫn đọc
  // lại config như cũ nên hành vi không đổi.
  const preConfigRow = await prisma.adsAssistantConfig.findUnique({
    where: { channelId: channel.id },
    select: { config: true },
  });
  const preConfig = normalizeAssistantConfig(preConfigRow?.config);

  const result: AutoExecuteResult = {
    mode: preConfig.autoExecute.mode,
    candidates: 0,
    planned: 0,
    executed: 0,
    failed: 0,
    skippedDone: 0,
    resumed: 0,
    resumeFailed: 0,
    budgetCut: 0,
    budgetCutFailed: 0,
    budgetRestored: 0,
    budgetRestoreFailed: 0,
    deferred: 0,
  };
  if (preConfig.autoExecute.mode === "off" || !preConfig.enabled) return result;

  const insights = await computeChannelAdsInsights({
    id: channel.id,
    userId: channel.userId,
    channelName: channel.channelName,
  });
  const auto: ShopeeAssistantConfig["autoExecute"] = insights.config.autoExecute;
  result.mode = auto.mode;
  if (auto.mode === "off" || !insights.config.enabled) return result;

  const todayKey = vnDateKey(0);
  const budgetWriteSupported = budgetWriteSupportedFor(channel);
  const startOfVnToday = vnDayStart(todayKey);

  /**
   * ĐỢT B — nấc hạ ngân sách đã qua chưa trong ván này? Live: đọc cờ trên campaign
   * (số thật đã đổi trên sàn). Diễn tập: không đổi gì trên sàn nên đọc SỔ — có dòng
   * cut_budget PLANNED cùng ván (referenceId đuôi -c{cycle}) là đã "diễn" nấc đó.
   */
  const cutStateOf = async (it: CampaignInsight): Promise<BudgetCutState> => {
    if (auto.mode === "live") {
      if (it.row.hubsellBudgetCutAt == null) return "none";
      return it.row.hubsellBudgetCutOn === todayKey ? "today" : "earlier";
    }
    const prior = await prisma.adsActionLog.findFirst({
      where: {
        adsCampaignId: it.row.id,
        action: "cut_budget",
        mode: "dry_run",
        referenceId: { endsWith: `-c${it.row.hubsellPauseCycle}` },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (!prior) return "none";
    return prior.createdAt >= startOfVnToday ? "today" : "earlier";
  };

  const pauseCandidates: PlannedAutoAction[] = [];
  for (const it of selectAutoActionCandidates(insights.items, todayKey)) {
    const planned = planAutoAction(it, insights.config, {
      budgetWriteSupported,
      cutState: await cutStateOf(it),
    });
    if (planned) pauseCandidates.push(planned);
  }
  // Bật lại chỉ có nghĩa ở mode live (diễn tập không dừng thật nên không có gì để bật).
  const resumeCandidates =
    auto.mode === "live"
      ? insights.items
          .map((it) => ({ it, check: shouldAutoResume(it, insights.config) }))
          .filter((x) => x.check.ok)
      : [];
  // Trả ngân sách gốc cho campaign máy đã hạ, đang chạy (chỉ mode live): hoặc đã hết
  // lỗ, hoặc lượt trước lệnh trả bị sàn báo quá nhịp (dòng DEFERRED hôm nay — còn nợ).
  const restoreRefOf = (rowId: string) => `restore-${rowId}-${todayKey}`;
  const flaggedOngoing =
    auto.mode === "live" && budgetWriteSupported
      ? insights.items.filter(
          (it) => it.row.status === "ongoing" && it.row.hubsellBudgetCutAt != null && it.row.hubsellBudgetBefore != null
        )
      : [];
  const owedRestore = new Set(
    flaggedOngoing.length > 0
      ? (
          await prisma.adsActionLog.findMany({
            where: { referenceId: { in: flaggedOngoing.map((it) => restoreRefOf(it.row.id)) }, status: DEFERRED_STATUS },
            select: { adsCampaignId: true },
          })
        ).map((l) => l.adsCampaignId)
      : []
  );
  const restoreCandidates = flaggedOngoing.filter(
    (it) => owedRestore.has(it.row.id) || shouldAutoRestoreBudget(it, todayKey)
  );
  result.candidates = pauseCandidates.length + resumeCandidates.length + restoreCandidates.length;
  if (result.candidates === 0) return result;

  // Token chỉ cần cho mode live — lấy MỘT lần ngoài vòng lặp (theo sàn).
  let actor: AdsActor | null = null;
  if (auto.mode === "live") {
    actor = await makeActor(channel);
  }

  /** Ghi sổ bằng khóa unique — trùng nghĩa là ván này hôm nay đã hành động. */
  const openLog = async (input: {
    rowId: string;
    action: "pause" | "resume" | "cut_budget" | "restore_budget";
    verdict: string;
    reasons: string[];
    referenceId: string;
  }): Promise<{ id: string; sendRef: string } | null> => {
    const existed = await prisma.adsActionLog.findUnique({
      where: { referenceId: input.referenceId },
      select: { id: true, status: true },
    });
    // Lượt trước sàn trả "gọi quá nhịp" → thử lại trên CHÍNH dòng đó (sổ không
    // phình). Mã gửi lên sàn đổi đuôi: chưa kiểm được Shopee có giữ reference của
    // lệnh bị từ chối vì quá nhịp hay không; khóa chống bắn trùng vẫn là dòng sổ.
    if (existed?.status === DEFERRED_STATUS && auto.mode === "live") {
      return { id: existed.id, sendRef: `${input.referenceId}-r${Date.now().toString(36)}` };
    }
    if (existed) return null;
    try {
      const log = await prisma.adsActionLog.create({
        data: {
          channelId: channel.id,
          adsCampaignId: input.rowId,
          action: input.action,
          mode: auto.mode,
          verdict: input.verdict,
          reasons: input.reasons.join("\n"),
          referenceId: input.referenceId,
          status: auto.mode === "dry_run" ? "PLANNED" : "PENDING",
        },
      });
      return { id: log.id, sendRef: input.referenceId };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return null; // race giữa hai sweep sát nhau — coi như đã làm
      }
      throw err;
    }
  };

  /**
   * Ghi kết quả vào sổ. Trả true khi sàn báo GỌI QUÁ NHỊP: dòng giữ ở DEFERRED
   * (không phải "sàn từ chối") và caller phải DỪNG LƯỢT — xung kế thử lại.
   */
  const closeLog = async (logId: string, outcome: ActOutcome): Promise<boolean> => {
    const deferred = !outcome.ok && outcome.rateLimited === true;
    await prisma.adsActionLog.update({
      where: { id: logId },
      data: {
        status: outcome.ok ? "SUCCESS" : deferred ? DEFERRED_STATUS : "FAILED",
        error: outcome.ok ? null : (outcome.error ?? "").slice(0, 1000),
      },
    });
    if (deferred) result.deferred++;
    return deferred;
  };

  /**
   * Trả ngân sách gốc qua sổ có khóa NGÀY (`restore-{chiến dịch}-{ngày}` — mỗi ngày
   * tối đa một lệnh trả của máy cho một chiến dịch; không kèm số ván để lệnh bị
   * quá nhịp ngay sau khi bật lại vẫn được xung kế tìm thấy). Trả true = sàn báo
   * gọi quá nhịp, caller dừng lượt. Sàn từ chối nghiệp vụ → FAILED, cờ giữ nguyên
   * (hôm sau thử lại, chủ shop vẫn có nút Trả lại ngân sách).
   */
  const restoreBudget = async (it: CampaignInsight, reason: string, standalone: boolean): Promise<boolean> => {
    const log = await openLog({
      rowId: it.row.id,
      action: "restore_budget",
      verdict: "",
      reasons: [budgetRestoreReason(reason, it.row)],
      referenceId: restoreRefOf(it.row.id),
    });
    if (!log) return false;
    const outcome = await sendBudgetRestore(actor!, it.row, log.sendRef);
    const stop = await closeLog(log.id, outcome);
    if (outcome.ok) {
      result.budgetRestored++;
      // Trả kèm lệnh bật lại thì thẻ "đã bật lại" đã nói; trả riêng thì ghi nhật ký vận hành.
      if (standalone) {
        await prisma.opsActivity.create({
          data: {
            ownerId: channel.userId,
            tag: "ads",
            message: `💰 Trợ lý trả ngân sách ngày chiến dịch "${it.row.name || `#${it.row.campaignId}`}" (gian "${channel.shopName}") ${budgetRestoreMove(it.row)}. ${reason}`,
          },
        });
      }
    } else if (!stop) {
      result.budgetRestoreFailed++;
    }
    return stop;
  };

  // ---- TẠM DỪNG vọt chi → HẠ NGÂN SÁCH (đợt B) / TẠM DỪNG chiến dịch lỗ ----
  // Thứ tự đã xếp sẵn trong selectAutoActionCandidates; không có trần — vi phạm là xử lý hết.
  for (const planned of pauseCandidates) {
    const it = planned.it;
    const isCut = planned.kind === "cut_budget" && planned.cut != null;
    const referenceId = `${isCut ? "cut" : "pause"}-${it.row.id}-${todayKey}-c${it.row.hubsellPauseCycle}`;
    const reasons = isCut
      ? [
          ...it.assessment.reasons,
          `${planned.cut!.basis} Hạ ngân sách trước, ngày mai vẫn lỗ mới tạm dừng (giữ campaign sống để không mất học máy).`,
        ]
      : it.row.hubsellBudgetCutAt != null
        ? [
            ...it.assessment.reasons,
            `Đã hạ ngân sách ngày ${it.row.hubsellBudgetCutOn ? `hôm ${it.row.hubsellBudgetCutOn.slice(8, 10)}/${it.row.hubsellBudgetCutOn.slice(5, 7)}` : "trước đó"} mà vẫn lỗ — tạm dừng.`,
          ]
        : it.assessment.reasons;
    const log = await openLog({
      rowId: it.row.id,
      action: isCut ? "cut_budget" : "pause",
      verdict: it.assessment.verdict ?? "",
      reasons,
      referenceId,
    });
    if (!log) {
      result.skippedDone++;
      continue;
    }
    const logId = log.id;

    if (auto.mode === "dry_run") {
      result.planned++;
      continue;
    }

    // ---- MODE LIVE: gọi sàn, ghi nguyên văn kết quả vào sổ, cắm cờ Hubsell ----
    let outcome: ActOutcome;
    if (isCut) {
      try {
        outcome = await actor!.changeBudget(it.row.campaignId, planned.cut!.newBudget, log.sendRef);
      } catch (err) {
        outcome = { ok: false, error: String((err as Error).message) };
      }
      if (await closeLog(logId, outcome)) break;
      if (outcome.ok) {
        result.budgetCut++;
        await prisma.adsCampaign.update({
          where: { id: it.row.id },
          data: {
            budget: planned.cut!.newBudget,
            hubsellBudgetCutAt: new Date(),
            hubsellBudgetBefore: Number(it.row.budget),
            hubsellBudgetCut: planned.cut!.newBudget,
            hubsellBudgetCutLogId: logId,
            hubsellBudgetCutOn: todayKey,
          },
        });
        // Máy làm gì cũng phải nói (14/09): nhật ký vận hành ngay, chuông qua scanOpsAlerts.
        await prisma.opsActivity.create({
          data: {
            ownerId: channel.userId,
            tag: "ads",
            message: `✂️ Trợ lý hạ ngân sách ngày chiến dịch "${it.row.name || `#${it.row.campaignId}`}" (gian "${channel.shopName}") ${budgetTxt(Number(it.row.budget))} → ${vndTxt(planned.cut!.newBudget)} vì đang lỗ — ngày mai vẫn lỗ mới tạm dừng; hết lỗ hoặc bật lại thì Trợ lý trả số cũ.`,
          },
        });
      } else {
        result.budgetCutFailed++;
      }
      continue;
    }
    try {
      outcome = await actor!.pause(it.row.campaignId, log.sendRef);
    } catch (err) {
      outcome = { ok: false, error: String((err as Error).message) };
    }
    if (await closeLog(logId, outcome)) break;
    if (outcome.ok) {
      result.executed++;
      // Phản chiếu ngay vào bảng campaign cho UI + CỜ NGUỒN DỪNG — sweep sau
      // sync lại trạng thái thật; thấy "ongoing" trong khi cờ còn = người bật lại.
      await prisma.adsCampaign.update({
        where: { id: it.row.id },
        data: {
          status: "paused",
          hubsellPausedAt: new Date(),
          hubsellPauseLogId: logId,
          hubsellPauseWindow: it.assessment.window ?? "today",
        },
      });
    } else {
      result.failed++;
    }
  }

  // ---- BẬT LẠI — sau cùng: cầm máu xong mới mở lại. Sàn vừa báo quá nhịp ở
  // vòng trên thì bỏ cả vòng này (gọi tiếp chỉ thêm lệnh bị từ chối). ----
  for (const { it, check } of result.deferred > 0 ? [] : resumeCandidates) {
    const referenceId = `resume-${it.row.id}-${todayKey}-c${it.row.hubsellPauseCycle}`;
    const log = await openLog({
      rowId: it.row.id,
      action: "resume",
      verdict: RESUME_VERDICT,
      reasons: [check.reason],
      referenceId,
    });
    if (!log) {
      result.skippedDone++;
      continue;
    }
    let outcome: ActOutcome;
    try {
      outcome = await actor!.resume(it.row.campaignId, log.sendRef);
    } catch (err) {
      outcome = { ok: false, error: String((err as Error).message) };
    }
    if (await closeLog(log.id, outcome)) break;
    if (outcome.ok) {
      result.resumed++;
      // ĐỢT B: máy tự bật lại → trả ngân sách gốc nếu chính máy đã hạ. Sàn báo quá
      // nhịp ở lệnh này → dòng DEFERRED, vòng "trả ngân sách" của xung kế gửi lại.
      const stop =
        it.row.hubsellBudgetBefore != null
          ? await restoreBudget(it, "Trợ lý bật lại chiến dịch (ROAS đã đạt lại).", false)
          : false;
      await clearHubsellPauseFlag(it.row.id, it.row.hubsellPauseCycle, {
        status: "ongoing",
        hubsellResumedOn: todayKey,
      });
      if (stop) break;
    } else {
      result.resumeFailed++;
    }
  }

  // ---- TRẢ NGÂN SÁCH GỐC cho campaign đã hạ mà không bị dừng (01/10) — cuối lượt:
  // nới tiền sau khi đã cầm máu. Sàn vừa báo quá nhịp thì để xung kế. ----
  for (const it of result.deferred > 0 ? [] : restoreCandidates) {
    const reason = shouldAutoRestoreBudget(it, todayKey)
      ? "Chiến dịch đã hết lỗ (Trợ lý chấm Ổn ở mọi cửa sổ đủ dữ liệu)."
      : "Gửi lại lệnh trả ngân sách (lượt trước sàn báo gọi quá nhịp).";
    if (await restoreBudget(it, reason, true)) break;
  }

  return result;
}

/** Tổng hành động có thật trong một lượt — worker dùng để ép quét cảnh báo ngay. */
export function autoExecuteTouched(r: AutoExecuteResult): boolean {
  return (
    r.planned +
      r.executed +
      r.failed +
      r.resumed +
      r.resumeFailed +
      r.budgetCut +
      r.budgetCutFailed +
      r.budgetRestored +
      r.budgetRestoreFailed +
      r.deferred >
    0
  );
}


/**
 * ĐỢT A (17/09) — CHỦ SHOP NÂNG MỤC TIÊU ROAS ngay trong Hubsell cho campaign
 * đấu thầu tự động đang đặt mục tiêu dưới hòa vốn. Lệnh thật lên sàn
 * (edit_manual_product_ads change_roas_target — enum có trong docs, xác minh
 * sống bằng chính lần bấm đầu), ghi sổ mode "manual" như Bật lại. Chỉ Shopee.
 */
export async function setRoasTargetByOwner(
  channel: Channel,
  rowId: string,
  roasTarget: number
): Promise<ActOutcome & { roasTarget: number }> {
  const target = Math.round(roasTarget * 10) / 10; // Shopee lấy 1 số lẻ
  if (channel.channelName !== ChannelName.SHOPEE) {
    return { ok: false, error: "Đổi mục tiêu ROAS trong Hubsell mới hỗ trợ Shopee.", roasTarget: target };
  }
  if (!(target > 0) || target > 999) {
    return { ok: false, error: "Mục tiêu ROAS phải là số dương (ví dụ 7,3).", roasTarget: target };
  }
  const row = await prisma.adsCampaign.findFirst({ where: { id: rowId, channelId: channel.id } });
  if (!row) return { ok: false, error: "Không tìm thấy chiến dịch", roasTarget: target };
  if (row.adType === ADS_AD_TYPE_GROUP) return { ok: false, error: GROUP_WRITE_ERROR, roasTarget: target };
  if (row.biddingMethod !== "auto") {
    return {
      ok: false,
      error: "Chiến dịch này đấu thầu thủ công (không có mục tiêu ROAS) — chỉnh giá thầu trên Seller Center.",
      roasTarget: target,
    };
  }
  // 08/12: chiến dịch tạm dừng / đã kết thúc → sàn trả error_server (đo prod: 4/4 lệnh hỏng đều là
  // chiến dịch không chạy). Chặn TRƯỚC khi ghi sổ và gọi sàn — không tốn lượt gọi, không để dòng
  // "Sàn từ chối" khó hiểu trong sổ. Cùng kiểu chặn theo trạng thái đang lưu với pauseCampaignByOwner.
  const blocked = roasTargetWriteBlock(row.status);
  if (blocked) return { ok: false, error: blocked, roasTarget: target };
  const prev = row.roasTarget != null ? Number(row.roasTarget) : null;
  const referenceId = `roas-${row.id}-manual-${Date.now()}`;
  const log = await prisma.adsActionLog.create({
    data: {
      channelId: channel.id,
      adsCampaignId: row.id,
      action: "change_roas_target",
      mode: "manual",
      verdict: "",
      reasons: `Chủ shop đổi mục tiêu ROAS ${prev != null ? `${prev}x` : "(chưa đặt)"} → ${target}x trong Hubsell.`,
      referenceId,
      status: "PENDING",
    },
  });
  let outcome: ActOutcome;
  try {
    const { accessToken, shopId, cfg } = await resolveShopeeAdsAccess(channel);
    const raw = await editManualProductAdsRaw(
      { accessToken, shopId, campaignId: row.campaignId, editAction: "change_roas_target", referenceId, roasTarget: target },
      cfg
    );
    const ok = !raw.error || raw.error === "";
    outcome = { ok, error: ok ? null : `${raw.error}: ${raw.message ?? ""}` };
  } catch (err) {
    outcome = { ok: false, error: String((err as Error).message).slice(0, 1000) };
  }
  await prisma.adsActionLog.update({
    where: { id: log.id },
    data: { status: outcome.ok ? "SUCCESS" : "FAILED", error: outcome.error?.slice(0, 1000) ?? null },
  });
  if (outcome.ok) {
    // Ghi ngay để bảng đổi màu tức thì; xung 30' kế sẽ đọc lại từ sàn xác nhận.
    await prisma.adsCampaign.update({
      where: { id: row.id },
      data: { roasTarget: target, ...(prev !== target ? { roasTargetChangedAt: new Date(), roasTargetPrev: prev } : {}) },
    });
    await prisma.opsActivity.create({
      data: {
        ownerId: channel.userId,
        tag: "ads",
        message: `🎯 Chủ shop nâng mục tiêu ROAS chiến dịch "${row.name || `#${row.campaignId}`}" (gian "${channel.shopName}") ${prev != null ? `${prev}x` : "—"} → ${target}x ngay trong Hubsell.`,
      },
    });
  }
  return { ...outcome, roasTarget: target };
}
