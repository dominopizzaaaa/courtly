import express, { Router, type ErrorRequestHandler, type RequestHandler } from 'express';
import { z } from 'zod';
import { requirePermission, type TeamRequest, can } from '../access.js';
import { recordAudit } from '../audit.js';
import type { ClubImage } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { personRateLimit } from '../rate-limit.js';
import { id, text } from './input.js';
import { imageFields, imageJson } from './json.js';

/** The database refuses more than this too. The browser shrinks photos first. */
export const MAX_IMAGE_BYTES = 600_000;
const MAX_GALLERY = 12;

/** The type comes from the bytes, never from what the browser says. SVG is
 * left out on purpose: it can carry scripts. */
export function imageType(bytes: Buffer): 'image/webp' | 'image/png' | 'image/jpeg' | null {
  const ascii = (from: number, to: number) => bytes.subarray(from, to).toString('latin1');
  if (bytes.length < 16) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && ascii(12, 16) === 'IHDR') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(12, 16)) ? 'image/webp' : null;
}

export const IMAGE_CACHE = 'public, max-age=86400, s-maxage=3600, stale-while-revalidate=86400';
export const publicImagesRouter = Router();
publicImagesRouter.get('/images/:id', asyncRoute(async (req, res) => {
  z.strictObject({}, 'Image not found').parse(req.query);
  const image = await prisma.clubImage.findUnique({ where: { id: String(req.params.id) }, select: { bytes: true, contentType: true } });
  if (!image) throw new HttpError(404, 'Image not found');
  // A replaced picture gets a new id, so this address always shows the same bytes,
  // but a removed one (a coach who left) must stop being shown. The host's shared
  // cache answers for an hour, sparing the small database; a browser that already
  // has it keeps it a day. A removed picture answers 404, which is not cached.
  res.set({ 'Cache-Control': IMAGE_CACHE, 'Content-Type': image.contentType, 'Content-Disposition': 'inline' }).send(Buffer.from(image.bytes));
}));

/** app.ts lets exactly this route through its JSON-only rule. */
export const isImageUpload = (method: string, path: string, contentType: string | undefined) =>
  method === 'POST' && /^\/clubs\/[^/]+\/manage\/images$/u.test(path) && /^image\/(?:webp|png|jpeg)$/u.test(contentType ?? '');

const uploadQuery = z.object({ kind: z.enum(['LOGO', 'COVER', 'GALLERY', 'COACH']), memberId: id.optional(), alt: text(200).default('') }).strict();
const labels = { LOGO: 'logo', COVER: 'cover photo', GALLERY: 'gallery photo', COACH: 'coach photo' } as const;
const tooLarge: ErrorRequestHandler = (error, _req, _res, next) =>
  next((error as { type?: string })?.type === 'entity.too.large' ? new HttpError(413, 'That picture is too large. Please choose one under 600 KB.') : error);

/** Coach photos belong to whoever runs the team and to the coach; the rest to
 * whoever runs the page. */
function assertMayChange(req: TeamRequest, kind: ClubImage['kind'], memberId: string | null | undefined) {
  if (kind === 'COACH' && req.member.isCoach && memberId === req.member.id) return;
  if (!can(req.member, kind === 'COACH' ? 'TEAM' : 'SETTINGS')) throw new HttpError(403, 'Your role at this club does not include this. Ask the owner to give you access.');
}

export const imagesRouter = Router({ mergeParams: true });
/** Pictures live in the database, which is small. */
const uploadLimit = personRateLimit({ name: 'club-image', windowMs: 60 * 60_000, limit: 60, message: { error: 'You have added a lot of pictures. Please try again in an hour.' } });
/** Refuse before reading the file; assertMayChange then decides on this picture. */
const mayHavePictures: RequestHandler = (req, res, next) => ((req as unknown as TeamRequest).member.isCoach ? next() : requirePermission('SETTINGS', 'TEAM')(req, res, next));
imagesRouter.post('/images', mayHavePictures, uploadLimit,
  express.raw({ type: ['image/webp', 'image/png', 'image/jpeg'], limit: MAX_IMAGE_BYTES, inflate: false }), tooLarge,
  asyncRoute<TeamRequest>(async (req, res) => {
    const { kind, memberId, alt } = uploadQuery.parse(req.query);
    assertMayChange(req, kind, memberId);
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const contentType = imageType(bytes);
    if (!contentType) throw new HttpError(415, 'That file is not a picture Courtly can show. Please use a JPG, PNG or WebP.');
    if ((kind === 'COACH') !== Boolean(memberId)) throw new HttpError(400, 'Choose whose photo this is');
    const businessId = req.club.id;
    const image = await prisma.$transaction(async tx => {
      // One at a time per club, so two uploads cannot both be "the" logo.
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;
      const coach = memberId ? await tx.clubMember.findFirst({ where: { id: memberId, businessId }, include: { user: { select: { name: true } } } }) : null;
      if (memberId && !coach) throw new HttpError(404, 'That person is not on this club’s team');
      if (kind === 'GALLERY') {
        if (await tx.clubImage.count({ where: { businessId, kind } }) >= MAX_GALLERY) throw new HttpError(409, `The gallery holds ${MAX_GALLERY} photos. Remove one first.`);
      } else await tx.clubImage.deleteMany({ where: { businessId, kind, memberId: memberId ?? null } });
      const last = await tx.clubImage.aggregate({ where: { businessId, kind }, _max: { sortOrder: true } });
      const saved = await tx.clubImage.create({
        data: { businessId, kind, memberId: memberId ?? null, contentType, bytes: Uint8Array.from(bytes), alt, sortOrder: (last._max.sortOrder ?? -1) + 1 }, select: imageFields,
      });
      await recordAudit(tx, req.auth.user, {
        businessId, action: 'image.added', resourceType: 'image', resourceId: saved.id, summary: coach ? `Changed ${coach.user.name}’s photo` : kind === 'GALLERY' ? 'Added a gallery photo' : `Changed the ${labels[kind]}`,
      });
      return saved;
    });
    res.status(201).json(imageJson(image));
  }));

imagesRouter.delete('/images/:id', mayHavePictures, asyncRoute<TeamRequest>(async (req, res) => {
  const businessId = req.club.id;
  const image = await prisma.clubImage.findFirst({ where: { id: String(req.params.id), businessId }, select: imageFields });
  if (!image) throw new HttpError(404, 'That picture was already removed');
  assertMayChange(req, image.kind, image.memberId);
  await prisma.$transaction(async tx => {
    await tx.clubImage.deleteMany({ where: { id: image.id, businessId } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'image.removed', resourceType: 'image', resourceId: image.id, summary: `Removed a ${labels[image.kind]}` });
  });
  res.json({ ok: true });
}));
