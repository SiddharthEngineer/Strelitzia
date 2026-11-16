import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activeRescoreAll, addJob, ApiError, checkDrafts, copyTextLater, jobsQueryString, linkContact, listJobs, onUnauthorized, openCoverPacket, openPacket, putDescription,
  rescore, rescoreAll, savePreferences, setStatus,
} from '../api';
import type { Preferences } from '../types';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
  it('builds repeated list params and skips empty values', () => {
    expect(jobsQueryString({ status: ['active', 'submitted'], location: '', q: 'data', score_min: 5 })).toBe(
      'status=active&status=submitted&q=data&score_min=5',
    );
  });

  it('GETs jobs without the CSRF header', async () => {
    const fetch = mockFetch(200, { total: 0, page: 1, page_size: 50, items: [] });
    await listJobs({ sort: '-fit_score' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs?sort=-fit_score');
    expect(init.headers['X-Strelitzia']).toBeUndefined();
  });

  it('sends X-Strelitzia and JSON on mutating calls', async () => {
    const fetch = mockFetch(200, {});
    await setStatus('abc', 'submitted', '2026-10-01');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs/abc/status');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Strelitzia']).toBe('1');
    expect(JSON.parse(init.body)).toEqual({ status: 'submitted', submitted_at: '2026-10-01' });
  });

  it('throws ApiError with the server detail', async () => {
    mockFetch(422, { detail: "submitted_at can't be cleared; set a status instead" });
    const err = await setStatus('abc', 'submitted').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.message).toBe("submitted_at can't be cleared; set a status instead");
  });

  it('joins pydantic validation messages without their "Value error, " prefix', async () => {
    mockFetch(422, { detail: [{ msg: 'Value error, Email must contain @' }, { msg: 'Field required' }] });
    const err = await setStatus('abc', 'submitted').catch((e) => e);
    expect(err.message).toBe('Email must contain @; Field required');
  });

  it('POSTs the packet request with the CSRF header', async () => {
    const fetch = mockFetch(200, { prompt: 'p', doc_url: 'd', rules_version: 'abcd1234', resume_draft_url: 'r', cover_draft_url: 'c' });
    expect((await openPacket('k1')).resume_draft_url).toBe('r');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs/k1/packet');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Strelitzia']).toBe('1');
  });

  it('returns a failed check as errors and a fix prompt instead of throwing', async () => {
    const fetch = mockFetch(422, { detail: 'bad', errors: ['bad', 'worse'], warnings: [], fix_prompt: 'These problems…' });
    const out = await checkDrafts('k1');
    expect(out).toEqual({ ok: false, errors: ['bad', 'worse'], warnings: [], fix_prompt: 'These problems…' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs/k1/drafts/check?kind=resume');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Strelitzia']).toBe('1');
  });

  it('opens the cover letter packet and checks the cover letter Doc by kind', async () => {
    const fetch = mockFetch(200, { prompt: 'p', doc_url: 'd', rules_version: 'c1', cover_draft_url: 'c' });
    expect((await openCoverPacket('k1')).cover_draft_url).toBe('c');
    expect(fetch.mock.calls[0][0]).toBe('/strelitzia/dashboard/api/jobs/k1/cover-packet');
    expect(fetch.mock.calls[0][1].method).toBe('POST');
    const check = mockFetch(200, { outcome: { draft_version: 1, warnings: [], coverage: null, unmet: [] }, job: { key: 'k1' } });
    await checkDrafts('k1', 'cover');
    expect(check.mock.calls[0][0]).toBe('/strelitzia/dashboard/api/jobs/k1/drafts/check?kind=cover');
  });

  it('returns a passing check with the job, and throws other errors with their body', async () => {
    mockFetch(200, { outcome: { draft_version: 2, warnings: [], coverage: null, unmet: [] }, job: { key: 'k1' } });
    const out = await checkDrafts('k1');
    expect(out.ok && out.outcome.draft_version).toBe(2);

    mockFetch(409, { detail: 'Your Profile Docs have problems', problems: ['x'] });
    const err = await checkDrafts('k1').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('Your Profile Docs have problems');
    expect(err.status).toBe(409);
    expect(err.body).toEqual({ detail: 'Your Profile Docs have problems', problems: ['x'] });
  });

  it('reads the message of a structured error (the 402 budget stop)', async () => {
    mockFetch(402, { detail: { message: 'Monthly LLM budget reached', month_spend: 4.99, estimated_usd: 0.4 } });
    const err = await rescore('abc').catch((e) => e);
    expect(err.status).toBe(402);
    expect(err.message).toBe('Monthly LLM budget reached');
  });

  it('PUTs preferences with the confirmation flag', async () => {
    const fetch = mockFetch(200, { prefs: {}, rescored: 0, task: null });
    await savePreferences({ skills_want: ['Rust'] } as unknown as Preferences, true);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/preferences');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ prefs: { skills_want: ['Rust'] }, confirm_reassess: true,
      reassess_scope: 'stale' });
    const again = mockFetch(200, { prefs: {}, rescored: 0, task: null });
    await savePreferences({ skills_want: ['Rust'] } as unknown as Preferences, true, 'active');
    expect(JSON.parse(again.mock.calls[0][1].body).reassess_scope).toBe('active');
  });

  it('asks for the running Rescore all', async () => {
    const fetch = mockFetch(200, { task: null });
    expect(await activeRescoreAll()).toEqual({ task: null });
    expect(fetch.mock.calls[0][0]).toBe('/strelitzia/dashboard/api/rescore/active');
  });

  it('Rescore all confirms the cost in the request', async () => {
    const fetch = mockFetch(200, { jobs: 1, skipped_unextracted: 0, estimated_usd: 0.01, task: null });
    await rescoreAll();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/rescore');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ confirm: true });
  });

  it('sends hide_flagged=false when flagged jobs are shown', () => {
    expect(jobsQueryString({ hide_flagged: false, score_min: 70 })).toBe('hide_flagged=false&score_min=70');
  });

  it('sends the next-interview sort', () => {
    expect(jobsQueryString({ sort: 'next_interview' })).toBe('sort=next_interview');
  });

  it('POSTs a new job and PUTs a pasted description with the CSRF header', async () => {
    const fetch = mockFetch(201, { key: 'k1', created: true, task: null });
    await addJob({ url: 'https://example.com/1' });
    let [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Strelitzia']).toBe('1');
    expect(JSON.parse(init.body)).toEqual({ url: 'https://example.com/1' });

    const put = mockFetch(200, { task: null, key: 'k1' });
    await putDescription('k1', { description: 'text' });
    [url, init] = put.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs/k1/description');
    expect(init.method).toBe('PUT');
  });

  it('links a contact with its relation', async () => {
    const fetch = mockFetch(200, {});
    await linkContact('k1', { contact: { name: 'Ana' } }, 'recruiter');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/strelitzia/dashboard/api/jobs/k1/contacts');
    expect(JSON.parse(init.body)).toEqual({ contact: { name: 'Ana' }, relation: 'recruiter' });
  });
});

describe('401 handling', () => {
  afterEach(() => onUnauthorized(null));

  it('tells the app when a request comes back 401, and still throws', async () => {
    const listener = vi.fn();
    onUnauthorized(listener);
    mockFetch(401, { detail: 'Not signed in' });
    await expect(listJobs()).rejects.toMatchObject({ status: 401, message: 'Not signed in' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('leaves other errors alone', async () => {
    const listener = vi.fn();
    onUnauthorized(listener);
    mockFetch(403, { detail: 'Only the owner can manage users' });
    await expect(listJobs()).rejects.toBeInstanceOf(ApiError);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('copyTextLater', () => {
  class FakeItem {
    constructor(public items: Record<string, Promise<Blob>>) {}
  }
  function clipboard(write: (items: FakeItem[]) => Promise<void>) {
    const writeFn = vi.fn(write);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('ClipboardItem', FakeItem);
    vi.stubGlobal('navigator', { clipboard: { write: writeFn, writeText } });
    return { write: writeFn, writeText };
  }
  const waitForItem = async ([item]: FakeItem[]) => { await item.items['text/plain']; };

  it('starts the clipboard write before the text arrives', async () => {
    const { write, writeText } = clipboard(waitForItem);
    let resolve!: (t: string) => void;
    const done = copyTextLater(new Promise<string>((res) => { resolve = res; }));
    expect(write).toHaveBeenCalledTimes(1);  // inside the click, not after the request
    resolve('the prompt');
    await done;
    const blob = await write.mock.calls[0][0][0].items['text/plain'];
    expect(await blob.text()).toBe('the prompt');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('falls back to writeText when the write is refused', async () => {
    const { writeText } = clipboard(async () => { throw new Error('NotAllowedError'); });
    await copyTextLater(Promise.resolve('the prompt'));
    expect(writeText).toHaveBeenCalledWith('the prompt');
  });

  it('rejects with the request error and copies nothing when the request fails', async () => {
    const { writeText } = clipboard(waitForItem);
    await expect(copyTextLater(Promise.reject(new Error('Drive is down')))).rejects.toThrow('Drive is down');
    expect(writeText).not.toHaveBeenCalled();
  });
});
