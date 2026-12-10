import { describe, expect, it, vi } from 'vitest';
import { parseRebuildArgs, runReportRebuild } from './report-rebuild.js';

describe('report-rebuild CLI', () => {
  it('parses valid --from, --to, and --dry-run flags', () => {
    expect(parseRebuildArgs(['--from=2026-12-01', '--to=2026-12-07'])).toEqual({
      from: '2026-12-01',
      to: '2026-12-07',
      dryRun: false,
    });
    expect(parseRebuildArgs(['--from=2026-12-01', '--to=2026-12-07', '--dry-run'])).toEqual({
      from: '2026-12-01',
      to: '2026-12-07',
      dryRun: true,
    });
  });

  it('rejects missing or inverted date ranges', () => {
    expect(() => parseRebuildArgs(['--from=2026-12-01'])).toThrow(/Usage:/);
    expect(() => parseRebuildArgs(['--from=2026-12-08', '--to=2026-12-01'])).toThrow(
      /Invalid range/,
    );
    expect(() => parseRebuildArgs(['--from=2026-02-30', '--to=2026-03-01'])).toThrow();
  });

  it('logs computed totals in --dry-run without calling rollupDay', async () => {
    const computeSpy = vi.fn().mockResolvedValue({
      platform: {
        grossSalesMinor: 0n,
        taxCollectedMinor: 0n,
        refundsMinor: 0n,
        commissionMinor: 0n,
        paidParcels: 0,
      },
    });
    const rollupSpy = vi.fn();

    const logged: string[] = [];
    const results = await runReportRebuild(
      {} as never,
      { from: '2026-12-01', to: '2026-12-02', dryRun: true },
      (entry) => logged.push(`${entry.day}:${entry.dryRun}:${entry.grossMinor}`),
      { computeDayRollup: computeSpy, rollupDay: rollupSpy },
    );

    expect(rollupSpy).not.toHaveBeenCalled();
    expect(computeSpy).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
    expect(logged).toEqual(['2026-12-01:true:0', '2026-12-02:true:0']);
  });
});
