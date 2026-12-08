import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import policies from '../src/content/policies.json';
import {
  COURTLY_CONTACT_EMAIL,
  CURRENT_PRIVACY_NOTICE_VERSION,
  CURRENT_TERMS_VERSION,
  POLICY_CONTENT_HASHES,
  POLICY_DOCUMENTS,
  POLICY_EFFECTIVE_DATE,
  POLICY_VERSION,
  CURRENT_LEGAL_POLICY_SET_HASH,
} from '../src/lib/policies';
import { isExactLegalPublicationApproval, loadLegalPublicationStatus } from '../src/lib/legal-publication';

describe('public policy contract', () => {
  it('publishes one complete, versioned policy set at stable paths', () => {
    expect(POLICY_DOCUMENTS.map(document => document.path)).toEqual([
      '/legal/privacy', '/legal/terms',
      '/legal/acceptable-use', '/legal/cancellation-refunds', '/legal/top-up-terms',
    ]);
    expect(new Set(POLICY_DOCUMENTS.map(document => document.path)).size).toBe(POLICY_DOCUMENTS.length);
    expect(Object.keys(policies).sort()).toEqual(POLICY_DOCUMENTS.map(document => document.key).sort());
    for (const document of POLICY_DOCUMENTS) {
      expect(policies[document.key]).toMatchObject({
        key: document.key, title: document.title, version: POLICY_VERSION, effectiveDate: POLICY_EFFECTIVE_DATE,
      });
      expect(policies[document.key].sections.length).toBeGreaterThan(0);
    }
  });

  it('keeps the signup versions aligned with their documents', () => {
    expect(CURRENT_TERMS_VERSION).toBe(policies.terms.version);
    expect(CURRENT_PRIVACY_NOTICE_VERSION).toBe(policies.privacy.version);
    expect(POLICY_VERSION.startsWith(POLICY_EFFECTIVE_DATE)).toBe(true);
  });

  it('pins every canonical document to its content-derived SHA-256 hash', () => {
    for (const document of POLICY_DOCUMENTS) {
      const actual = createHash('sha256').update(JSON.stringify(policies[document.key])).digest('hex');
      expect(POLICY_CONTENT_HASHES[document.key]).toBe(actual);
    }
    const policySet = Object.fromEntries(Object.entries(policies).map(([key, policy]) => [
      key, { version: policy.version, hash: createHash('sha256').update(JSON.stringify(policy)).digest('hex') },
    ]));
    expect(CURRENT_LEGAL_POLICY_SET_HASH).toBe(
      createHash('sha256').update(JSON.stringify(policySet)).digest('hex'),
    );
  });

  it('names the club as the seller and keeps the liability limits lawful', () => {
    const content = JSON.stringify(policies);
    expect(content).toContain('one-year period before the request');
    expect(content).toContain('The club named in Courtly offers, sells, and delivers its table bookings, classes, 1-1 coaching, credit top-ups, and memberships.');
    expect(content).toContain('is responsible for delivering it and for any refund it owes you');
    // These carve-outs are what keeps the rest of the section enforceable.
    expect(content).toContain('death or personal injury caused by our negligence, for fraud');
    expect(content).toContain('Your mandatory consumer rights remain.');
    expect(content).toContain('mean RallyOne Pte. Ltd., the Singapore company that operates the Courtly platform');
    expect(content).not.toContain('S$100');
    expect(content).not.toContain('do not by themselves decide the contracting seller');
  });

  it('keeps legal pages in review-draft language until exact backend approval', () => {
    const indexSource = readFileSync(join(process.cwd(), 'src', 'app', 'legal', 'page.tsx'), 'utf8');
    const pageSource = readFileSync(
      join(process.cwd(), 'src', 'components', 'legal', 'policy-page.tsx'), 'utf8',
    );
    expect(indexSource).toContain('Policy set under review');
    expect(indexSource).toContain('exact version and content hash');
    expect(pageSource).toContain(`status === 'approved' ? 'Effective'`);
    expect(pageSource).toContain(`'not-approved': 'Review draft; production acceptance is closed'`);
    expect(pageSource).not.toContain('Offers and delivers the Class');
  });

  it('accepts publication state only for an exact approved version and set hash', () => {
    expect(isExactLegalPublicationApproval({ legalPublication: {
      approved: true, version: POLICY_VERSION, contentHash: CURRENT_LEGAL_POLICY_SET_HASH,
    } })).toBe(true);
    expect(isExactLegalPublicationApproval({ legalPublication: {
      approved: true, version: POLICY_VERSION, contentHash: '0'.repeat(64),
    } })).toBe(false);
    expect(isExactLegalPublicationApproval({ legalPublication: {
      approved: false, version: POLICY_VERSION, contentHash: CURRENT_LEGAL_POLICY_SET_HASH,
    } })).toBe(false);
  });

  it('tells an unreadable status apart from an unapproved one', async () => {
    const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
    const legalPublication = { approved: true, version: POLICY_VERSION, contentHash: CURRENT_LEGAL_POLICY_SET_HASH };
    try {
      reply({ legalPublication });
      expect(await loadLegalPublicationStatus()).toBe('approved');
      reply({ legalPublication: { ...legalPublication, approved: false } });
      expect(await loadLegalPublicationStatus()).toBe('not-approved');
      reply({ status: 'error', code: 404, message: 'Application not found' }, 404);
      expect(await loadLegalPublicationStatus()).toBe('unknown');
      reply({ ok: true });
      expect(await loadLegalPublicationStatus()).toBe('unknown');
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
      expect(await loadLegalPublicationStatus()).toBe('unknown');
    } finally { vi.unstubAllGlobals(); }
  });

  it('includes the supplied Data Protection contact and no placeholder legal identity', () => {
    const content = JSON.stringify(policies);
    expect(COURTLY_CONTACT_EMAIL).toBe('courtly.sg@gmail.com');
    expect(content).toContain(COURTLY_CONTACT_EMAIL);
    expect(content).not.toMatch(/\b(?:TBD|TODO|INSERT|PLACEHOLDER)\b/i);
  });

  it('keeps every internal policy link on a published route', () => {
    const published = new Set(POLICY_DOCUMENTS.map(document => document.path));
    const links = JSON.stringify(policies).match(/\]\((\/legal\/[^)]+)\)/g) ?? [];
    for (const link of links) expect(published.has(link.slice(2, -1) as never)).toBe(true);
  });

  it('keeps the canonical source server-safe and policy pages free of client directives', () => {
    const policyDir = join(process.cwd(), 'src', 'app', 'legal');
    const routeSources = POLICY_DOCUMENTS.map(document =>
      readFileSync(join(policyDir, document.path.replace('/legal/', ''), 'page.tsx'), 'utf8'),
    );
    expect(routeSources.every(source => !source.includes(`'use client'`) && !source.includes(`"use client"`))).toBe(true);
  });

  it('describes this product and nothing that was removed', () => {
    const content = JSON.stringify(policies);
    for (const gone of [/\bFamily\b/u, /\bchat\b/iu, /\busername/iu, /guardian-managed|managed child|handover/iu, /\bSTUDENT\b|\bCOACH\b|\bCLUB\b/u, /\brental/iu, /facility/iu, /simulated/iu, /waiting list/iu]) expect(content).not.toMatch(gone);
    for (const rule of [
      'You must be 13 or older to have an account.', 'you need the permission of a parent or guardian before you buy anything',
      'you may book for a child or another person by typing their name', 'that you may give them to Courtly and the club',
      'They cannot be exchanged for cash, sold, or moved to another person or another club.', 'Credits pay for any table, class, or 1-1 coaching booking at that club.',
      'It does not renew', 'after you confirm that you have checked the time with your coach and they agree.', 'Each club sets its own limits for free cancellation.',
    ]) expect(content).toContain(rule);
  });

  it('sends the retired child notice to the Privacy Notice that replaced it', () => {
    expect(readFileSync(join(process.cwd(), 'src', 'app', 'legal', 'child-privacy', 'page.tsx'), 'utf8')).toContain("permanentRedirect('/legal/privacy#children')");
    expect(policies.privacy.sections.some(section => section.id === 'children')).toBe(true);
  });

  it('asks for one tick at sign-up and links both documents beside it', () => {
    // The player and the club sign-up share these fields; neither draws its own.
    for (const page of [['auth', 'signup-form.tsx'], ['club-auth', 'club-signup.tsx']]) expect(readFileSync(join(process.cwd(), 'src', 'components', ...page), 'utf8')).toContain('<SignupFields');
    const source = readFileSync(join(process.cwd(), 'src', 'components', 'auth', 'use-signup.tsx'), 'utf8');
    expect(source.match(/type="checkbox"/gu)).toHaveLength(1);
    expect(source).toContain('I’m 13 or older and I agree to the');
    for (const path of ['POLICY_PATHS.terms', 'POLICY_PATHS.privacy']) expect(source).toContain(path);
  });
});
