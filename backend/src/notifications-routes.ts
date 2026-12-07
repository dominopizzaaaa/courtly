import { Router } from 'express';
import { z } from 'zod';
import type { NotificationItem, Page } from './contract.js';
import { prisma } from './db.js';
import { asyncRoute } from './http.js';
import { openHref } from './notify.js';
import { emptyPage, pageFrom, pageOf, pageQuery } from './paging.js';

export const notificationsRouter = Router();

notificationsRouter.get('/', asyncRoute(async (req, res) => {
  const { cursor, take } = pageQuery.parse(req.query);
  const where = { userId: req.auth.user.id };
  const from = await pageFrom(cursor, id => prisma.notification.findFirst({ where: { ...where, id }, select: { id: true } }));
  if (!from) { res.json(emptyPage); return; }
  const rows = await prisma.notification.findMany({
    where, include: { business: { select: { name: true, status: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1, ...from,
  });
  res.json(pageOf(rows, take, row => ({
    id: row.id, type: row.type as NotificationItem['type'], title: row.title, body: row.body, href: openHref(row.href, row.business?.status),
    clubName: row.business?.name ?? null, readAt: row.readAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
  })) satisfies Page<NotificationItem>);
}));

notificationsRouter.post('/read', asyncRoute(async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().max(64)).max(200).optional() }).strict().parse(req.body ?? {});
  await prisma.notification.updateMany({ where: { userId: req.auth.user.id, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  res.json({ ok: true });
}));

const preferences = z.object({
  emailTransactionalEnabled: z.boolean(), emailReminderEnabled: z.boolean(), emailActionNeededEnabled: z.boolean(),
}).strict();
const preferenceJson = (row: z.infer<typeof preferences> | null) => ({
  emailTransactionalEnabled: row?.emailTransactionalEnabled ?? true, emailReminderEnabled: row?.emailReminderEnabled ?? true, emailActionNeededEnabled: row?.emailActionNeededEnabled ?? true,
});
notificationsRouter.get('/preferences', asyncRoute(async (req, res) => {
  res.json(preferenceJson(await prisma.notificationPreference.findUnique({ where: { userId: req.auth.user.id } })));
}));
notificationsRouter.put('/preferences', asyncRoute(async (req, res) => {
  const data = preferences.parse(req.body);
  res.json(preferenceJson(await prisma.notificationPreference.upsert({ where: { userId: req.auth.user.id }, create: { userId: req.auth.user.id, ...data }, update: data })));
}));
