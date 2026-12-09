// ============================================================
// ĐỌC / GHI MẪU CHÚ THÍCH (bảng label_templates + Channel.labelTemplateId) — nơi DUY NHẤT chạm
// database của mẫu in (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13). Phần luật nằm ở template/.
//
// Mọi hàm nhận ownerId và luôn lọc theo ownerId — route không tự viết câu truy vấn mẫu.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { readLabelTemplates } from "../label-overlay/template";
import type { OwnerTemplateSet } from "./template/resolve";
import { parsePrintTemplate, parsePrintTemplateForSave, type PrintTemplate } from "./template/schema";

/** Số mẫu riêng tối đa của một shop — em tự chọn; đủ cho shop 20 gian mỗi gian một mẫu. */
export const OVERRIDE_MAX = 20;
export const TEMPLATE_NAME_MAX = 40;
const DEFAULT_NAME = "Mặc định";

export interface TemplateRow {
  id: string;
  name: string;
  template: PrintTemplate;
  channelIds: string[];
}

export function cleanTemplateName(raw: unknown, fallback: string): string {
  const s = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  return [...(s || fallback)].slice(0, TEMPLATE_NAME_MAX).join("");
}

/** Mọi mẫu của shop cho một lượt in: hai câu đọc, không phụ thuộc số đơn. */
export async function loadOwnerTemplateSet(ownerId: string): Promise<OwnerTemplateSet> {
  const [rows, owner] = await Promise.all([
    prisma.labelPrintTemplate.findMany({
      where: { ownerId },
      select: { id: true, isDefault: true, config: true },
    }),
    prisma.user.findUnique({ where: { id: ownerId }, select: { labelTemplates: true } }),
  ]);
  const overrides = new Map<string, PrintTemplate>();
  let defaultTemplate: PrintTemplate | null = null;
  for (const row of rows) {
    const template = parsePrintTemplate(row.config);
    if (row.isDefault) defaultTemplate = template;
    else overrides.set(row.id, template);
  }
  return { defaultTemplate, overrides, legacy: readLabelTemplates(owner?.labelTemplates) };
}

/** Mẫu riêng của shop kèm các gian đang gán — cho màn chỉnh. */
export async function listOverrides(ownerId: string): Promise<TemplateRow[]> {
  const [rows, channels] = await Promise.all([
    prisma.labelPrintTemplate.findMany({
      where: { ownerId, isDefault: false },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, config: true },
    }),
    prisma.channel.findMany({
      where: { userId: ownerId, labelTemplateId: { not: null } },
      select: { id: true, labelTemplateId: true },
    }),
  ]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    template: parsePrintTemplate(row.config),
    channelIds: channels.filter((c) => c.labelTemplateId === row.id).map((c) => c.id),
  }));
}

/** Gian có vận đơn sàn của shop (trong phạm vi người gọi được thấy) + mẫu riêng đang gán. */
export async function listTemplateChannels(ownerId: string, scope: Prisma.ChannelWhereInput) {
  return prisma.channel.findMany({
    where: { AND: [scope, { userId: ownerId, isPos: false }] },
    orderBy: [{ channelName: "asc" }, { shopName: "asc" }],
    select: { id: true, shopName: true, channelName: true, labelTemplateId: true },
  });
}

/**
 * Lưu mẫu Mặc định. Shop chưa có thì tạo; hai lần bấm cùng lúc → chỉ mục duy nhất một phần
 * chặn dòng thứ hai, lần sau ghi đè dòng đã có.
 */
export async function saveDefaultTemplate(ownerId: string, actorId: string, raw: unknown): Promise<PrintTemplate> {
  const current = await prisma.labelPrintTemplate.findFirst({ where: { ownerId, isDefault: true }, select: { config: true } });
  const template = parsePrintTemplateForSave(raw, current?.config);
  const config = template as unknown as Prisma.InputJsonObject;
  const update = () =>
    prisma.labelPrintTemplate.updateMany({
      where: { ownerId, isDefault: true },
      data: { config, updatedById: actorId },
    });
  if ((await update()).count > 0) return template;
  try {
    await prisma.labelPrintTemplate.create({
      data: { ownerId, name: DEFAULT_NAME, isDefault: true, config, updatedById: actorId },
    });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    await update();
  }
  return template;
}

/** Cập nhật mẫu Mặc định NẾU shop đã có (app cũ lưu) — không tạo mới. Trả false khi chưa có. */
export async function updateDefaultIfExists(ownerId: string, actorId: string, template: PrintTemplate): Promise<boolean> {
  const done = await prisma.labelPrintTemplate.updateMany({
    where: { ownerId, isDefault: true },
    data: { config: template as unknown as Prisma.InputJsonObject, updatedById: actorId },
  });
  return done.count > 0;
}

export type OverrideError = "limit" | "not-found" | "bad-channel";

/** Gán các gian (đã kiểm thuộc shop) cho một mẫu riêng: gỡ gian cũ của mẫu, gán gian mới. */
async function assignChannels(tx: Prisma.TransactionClient, ownerId: string, templateId: string, channelIds: string[]) {
  await tx.channel.updateMany({
    where: { userId: ownerId, labelTemplateId: templateId, id: { notIn: channelIds } },
    data: { labelTemplateId: null },
  });
  if (channelIds.length > 0) {
    await tx.channel.updateMany({
      where: { userId: ownerId, id: { in: channelIds } },
      data: { labelTemplateId: templateId },
    });
  }
}

async function ownedChannelIds(ownerId: string, raw: unknown): Promise<string[] | null> {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) return null;
  const ids = [...new Set(raw as string[])];
  if (ids.length === 0) return [];
  // Gian cửa hàng (bán tại quầy) không có vận đơn sàn → không gán mẫu.
  const found = await prisma.channel.count({ where: { userId: ownerId, id: { in: ids }, isPos: false } });
  return found === ids.length ? ids : null;
}

export async function createOverride(
  ownerId: string,
  actorId: string,
  input: { name?: unknown; template?: unknown; channelIds?: unknown }
): Promise<{ ok: true; id: string } | { ok: false; error: OverrideError }> {
  const channelIds = await ownedChannelIds(ownerId, input.channelIds);
  if (!channelIds) return { ok: false, error: "bad-channel" };
  const count = await prisma.labelPrintTemplate.count({ where: { ownerId, isDefault: false } });
  if (count >= OVERRIDE_MAX) return { ok: false, error: "limit" };
  const id = await prisma.$transaction(async (tx) => {
    const row = await tx.labelPrintTemplate.create({
      select: { id: true },
      data: {
        ownerId,
        name: cleanTemplateName(input.name, `Mẫu riêng ${count + 1}`),
        isDefault: false,
        config: parsePrintTemplate(input.template) as unknown as Prisma.InputJsonObject,
        updatedById: actorId,
      },
    });
    await assignChannels(tx, ownerId, row.id, channelIds);
    return row.id;
  });
  return { ok: true, id };
}

export async function updateOverride(
  ownerId: string,
  actorId: string,
  id: string,
  input: { name?: unknown; template?: unknown; channelIds?: unknown }
): Promise<{ ok: true } | { ok: false; error: OverrideError }> {
  const row = await prisma.labelPrintTemplate.findFirst({
    where: { id, ownerId, isDefault: false },
    select: { id: true, name: true, config: true },
  });
  if (!row) return { ok: false, error: "not-found" };
  const channelIds = input.channelIds === undefined ? undefined : await ownedChannelIds(ownerId, input.channelIds);
  if (channelIds === null) return { ok: false, error: "bad-channel" };
  await prisma.$transaction(async (tx) => {
    await tx.labelPrintTemplate.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: cleanTemplateName(input.name, row.name) } : {}),
        ...(input.template !== undefined
          ? { config: parsePrintTemplateForSave(input.template, row.config) as unknown as Prisma.InputJsonObject }
          : {}),
        updatedById: actorId,
      },
    });
    if (channelIds !== undefined) await assignChannels(tx, ownerId, id, channelIds);
  });
  return { ok: true };
}

/** Xóa mẫu riêng: các gian đang gán quay về mẫu Mặc định, cùng giao dịch. */
export async function deleteOverride(ownerId: string, id: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const done = await tx.labelPrintTemplate.deleteMany({ where: { id, ownerId, isDefault: false } });
    if (done.count === 0) return false;
    await tx.channel.updateMany({ where: { userId: ownerId, labelTemplateId: id }, data: { labelTemplateId: null } });
    return true;
  });
}
