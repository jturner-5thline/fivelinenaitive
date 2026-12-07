import { describe, expect, it } from 'vitest';
import { describeFunctionError } from './functionError';
import { fetchReferralCalendarCandidates } from './referralMeetings';

const httpError = (status: number, body: string, statusText = '') => Object.assign(
  new Error('Edge Function returned a non-2xx status code'),
  { context: new Response(body, { status, statusText }) },
);

describe('describeFunctionError', () => {
  it('reports the status code and the function\'s own error message', async () => {
    expect(await describeFunctionError(httpError(401, JSON.stringify({ error: 'Invalid token' }), 'Unauthorized')))
      .toBe('HTTP 401 Unauthorized: Invalid token');
  });
  it('keeps non-JSON bodies and truncates long ones', async () => {
    expect(await describeFunctionError(httpError(500, 'boom'))).toBe('HTTP 500: boom');
    const long = await describeFunctionError(httpError(502, 'x'.repeat(1000)));
    expect(long).toHaveLength('HTTP 502: '.length + 300);
  });
  it('still reports the status when the body is empty', async () => {
    expect(await describeFunctionError(httpError(503, ''))).toBe('HTTP 503 (Edge Function returned a non-2xx status code)');
  });
  it('falls back to the plain message when there is no HTTP response', async () => {
    expect(await describeFunctionError(new Error('network down'))).toBe('network down');
    expect(await describeFunctionError({ message: 'aborted', context: new Error('AbortError') })).toBe('aborted');
  });
});

describe('calendar read failures', () => {
  it('surface the underlying status and message instead of the generic text', async () => {
    const sb = { functions: { invoke: async () => ({ data: null, error: httpError(401, JSON.stringify({ error: 'Invalid token' })) }) } };
    await expect(fetchReferralCalendarCandidates(sb as unknown as Parameters<typeof fetchReferralCalendarCandidates>[0], 'c1', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'))
      .rejects.toThrow('calendar-meetings-all failed: HTTP 401: Invalid token');
  });
});
