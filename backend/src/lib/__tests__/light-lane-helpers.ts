// Dùng chung cho hai tệp test làn nhẹ trên DB dev (bật làn / tắt làn): dựng một shop, chiếm kín bể chính, gọi chốt
// đăng nhập THẬT qua HTTP.
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";

import { resolveDatabaseUrl } from "../db-url";
import { prisma } from "../prisma";
import { requireAuth, requireChannel, signToken } from "../../middleware/auth";
import authRouter from "../../routes/auth";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function makeShop(tag: string): Promise<{ ownerId: string; staffId: string; cleanup: () => Promise<void> }> {
  const stamp = `${tag}-${Date.now()}`;
  const owner = await prisma.user.create({
    data: { email: `test-${stamp}@hubsell.test`, passwordHash: "x", fullName: `TEST ${stamp}`, role: "ADMIN", lastActiveAt: new Date() },
  });
  const channel = await prisma.channel.create({
    data: { userId: owner.id, channelName: "SHOPEE", shopName: `TEST ${stamp}`, apiToken: `test_${stamp}`, status: "ACTIVE" },
  });
  const staff = await prisma.user.create({
    data: { email: `test-${stamp}-nv@hubsell.test`, passwordHash: "x", fullName: `NV ${stamp}`, role: "SALES", ownerId: owner.id, lastActiveAt: new Date() },
  });
  await prisma.staffChannel.create({ data: { staffId: staff.id, channelId: channel.id } });
  return {
    ownerId: owner.id,
    staffId: staff.id,
    cleanup: async () => {
      await prisma.user.deleteMany({ where: { OR: [{ id: owner.id }, { ownerId: owner.id }] } });
    },
  };
}

/** Máy chủ nhỏ: chốt đăng nhập + chốt "đã nối gian" THẬT, handler trả ngay; kèm router /api/auth THẬT (GET /me). */
export async function startAuthServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const app = express();
  app.get("/api/ping", requireAuth, requireChannel, (req, res) => {
    const r = req as express.Request & { ownerId?: string; allowedChannelIds?: string[] | null };
    res.json({ ownerId: r.ownerId, allowed: r.allowedChannelIds ?? null });
  });
  app.use("/api/auth", authRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function ping(url: string, userId: string): Promise<{ status: number; ms: number; body: { ownerId?: string; allowed?: string[] | null; code?: string } }> {
  const t0 = Date.now();
  const res = await fetch(`${url}/api/ping`, { headers: { authorization: `Bearer ${signToken(userId)}` } });
  const body = (await res.json()) as { ownerId?: string; allowed?: string[] | null; code?: string };
  return { status: res.status, ms: Date.now() - t0, body };
}

export const mainPoolSize = () => Number(new URL(resolveDatabaseUrl()!).searchParams.get("connection_limit"));

/** Chiếm đúng bằng số kết nối của bể chính, mỗi câu ngủ `seconds` giây (như các báo cáo nặng lúc nghẽn). */
export function hogMainPool(seconds: number): Promise<unknown>[] {
  return Array.from({ length: mainPoolSize() }, () => prisma.$queryRawUnsafe(`SELECT pg_sleep(${Number(seconds)})::text`).catch(() => undefined));
}

/** GET /api/auth/me thật — màn nào của web / app cũng gọi lúc mở. */
export async function me(url: string, userId: string): Promise<{ status: number; ms: number; body: { user?: { id: string; features?: unknown }; hasChannels?: boolean } }> {
  const t0 = Date.now();
  const res = await fetch(`${url}/api/auth/me`, { headers: { authorization: `Bearer ${signToken(userId)}` } });
  const body = (await res.json()) as { user?: { id: string; features?: unknown }; hasChannels?: boolean };
  return { status: res.status, ms: Date.now() - t0, body };
}
