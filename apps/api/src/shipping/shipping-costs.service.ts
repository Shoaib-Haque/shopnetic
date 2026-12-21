import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  REPORT_CSV_COLUMNS,
  type ShippingCostsQuery,
  type ShippingCostsReport,
  type ShippingCostsRow,
} from '@shopnetic/contracts';
import { ledgerAccounts } from '@shopnetic/payments';
import { csvEscape, formatMinorUsd } from '../reports/report-buckets.js';
import { PrismaService } from '../prisma/prisma.service.js';

interface FeeRow {
  zoneId: string | null;
  snapshotName: string | null;
  netMinor: bigint;
  returnFeesMinor: bigint;
}

interface CostRow {
  zoneId: string | null;
  snapshotName: string | null;
  labels: bigint;
  costMinor: bigint;
}

interface Sums {
  snapshotName: string | null;
  outbound: bigint;
  returns: bigint;
  labels: number;
  cost: bigint;
}

/**
 * plan/50 SH-T83 "Shipping costs by zone", read from the ledger and the label table (no rollup).
 * All fee columns together are the change of `shipping_revenue` over the days, so nothing of that
 * account is left out: what has no order or no zone is in the row without a zone.
 */
@Injectable()
export class ShippingCostsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(query: ShippingCostsQuery): Promise<ShippingCostsReport> {
    const from = new Date(`${query.from}T00:00:00.000Z`);
    const until = new Date(Date.parse(`${query.to}T00:00:00.000Z`) + 86_400_000);
    const [fees, costs, zones] = await Promise.all([
      this.fees(from, until),
      this.costs(from, until),
      this.prisma.shippingZone.findMany({ select: { id: true, name: true, way: true } }),
    ]);

    const byZone = new Map<string | null, Sums>();
    const sumsOf = (zoneId: string | null, name: string | null): Sums => {
      const known = byZone.get(zoneId);
      if (known) return known;
      const fresh = { snapshotName: name, outbound: 0n, returns: 0n, labels: 0, cost: 0n };
      byZone.set(zoneId, fresh);
      return fresh;
    };
    for (const f of fees) {
      const sums = sumsOf(f.zoneId, f.snapshotName);
      sums.outbound += f.netMinor - f.returnFeesMinor;
      sums.returns += f.returnFeesMinor;
    }
    for (const c of costs) {
      const sums = sumsOf(c.zoneId, c.snapshotName);
      sums.labels += Number(c.labels);
      sums.cost += c.costMinor;
    }

    const zoneOf = new Map(zones.map((z) => [z.id, z]));
    const rows = [...byZone].map(([zoneId, s]): ShippingCostsRow => {
      const zone = zoneId === null ? undefined : zoneOf.get(zoneId);
      // A zone our own staff serve, with no label in these days, has fees only.
      const withLabels = zone?.way === 'carrier' || s.labels > 0 || s.cost !== 0n;
      return {
        zoneId,
        zoneName: zone?.name ?? s.snapshotName,
        way: zone?.way ?? null,
        outboundFeesMinor: s.outbound.toString(),
        returnFeesMinor: s.returns.toString(),
        labelCostMinor: withLabels ? s.cost.toString() : null,
        labels: withLabels ? s.labels : null,
        marginMinor: withLabels ? (s.outbound + s.returns - s.cost).toString() : null,
      };
    });
    rows.sort(
      (a, b) =>
        Number(a.zoneId === null) - Number(b.zoneId === null) ||
        (a.zoneName ?? '').localeCompare(b.zoneName ?? '') ||
        (a.zoneId ?? '').localeCompare(b.zoneId ?? ''),
    );

    const total = { outbound: 0n, returns: 0n, labels: 0, cost: 0n };
    for (const s of byZone.values()) {
      total.outbound += s.outbound;
      total.returns += s.returns;
      total.labels += s.labels;
      total.cost += s.cost;
    }
    return {
      from: query.from,
      to: query.to,
      rows,
      total: {
        outboundFeesMinor: total.outbound.toString(),
        returnFeesMinor: total.returns.toString(),
        labelCostMinor: total.cost.toString(),
        labels: total.labels,
        marginMinor: (total.outbound + total.returns - total.cost).toString(),
      },
    };
  }

  /** One line per zone and a total line; empty cells where the screen shows a dash. */
  async csv(query: ShippingCostsQuery): Promise<string> {
    const report = await this.report(query);
    const money = (minor: string | null): string =>
      minor === null ? '' : formatMinorUsd(BigInt(minor));
    const line = (
      name: string,
      way: string,
      r: Omit<ShippingCostsRow, 'zoneId' | 'zoneName' | 'way'>,
    ) =>
      [
        csvEscape(name),
        csvEscape(way),
        money(r.outboundFeesMinor),
        money(r.returnFeesMinor),
        money(r.labelCostMinor),
        r.labels === null ? '' : String(r.labels),
        money(r.marginMinor),
      ].join(',');
    return [
      REPORT_CSV_COLUMNS.shippingCosts.join(','),
      ...report.rows.map((r) => line(r.zoneName ?? 'No zone', r.way ?? '', r)),
      line('Total', '', report.total),
      '',
    ].join('\r\n');
  }

  /**
   * Movements of `shipping_revenue` by zone. `returnFeesMinor` is the pickup fee inside a return
   * refund, whoever paid it; the journal only holds the net amount.
   */
  private fees(from: Date, until: Date): Promise<FeeRow[]> {
    return this.prisma.$queryRaw<FeeRow[]>(Prisma.sql`
      SELECT s."zone_id" AS "zoneId",
             max(s."zone_name") AS "snapshotName",
             sum(e."credit_minor" - e."debit_minor")::bigint AS "netMinor",
             coalesce(sum(r."pickup_fee_minor"), 0)::bigint AS "returnFeesMinor"
      FROM "ledger"."entry" e
      JOIN "ledger"."account" a ON a."id" = e."account_id"
      JOIN "ledger"."journal" j ON j."id" = e."journal_id"
      LEFT JOIN "payment"."refund" r ON j."ref_type" = 'refund' AND r."id" = j."ref_id"
      LEFT JOIN "payment"."chargeback" c ON j."ref_type" = 'chargeback' AND c."id" = j."ref_id"
      LEFT JOIN "orders"."sub_order" s
        ON s."id" = CASE WHEN j."ref_type" = 'sub_order' THEN j."ref_id"
                         ELSE coalesce(r."sub_order_id", c."sub_order_id") END
      WHERE a."code" = ${ledgerAccounts.shippingRevenue.code}
        AND e."created_at" >= ${from} AND e."created_at" < ${until}
      GROUP BY s."zone_id"`);
  }

  /**
   * Label costs by zone for labels bought on these days: purchase, void and corrections, whenever
   * they were booked. A correction names its label only in the journal text (SH-T51).
   */
  private costs(from: Date, until: Date): Promise<CostRow[]> {
    return this.prisma.$queryRaw<CostRow[]>(Prisma.sql`
      WITH bought AS (
        SELECT l."id", l."sub_order_id"
        FROM "shipping"."label" l
        WHERE l."bought_at" >= ${from} AND l."bought_at" < ${until}
      ),
      moves AS (
        SELECT b."id", j."type"::text AS "type", e."debit_minor" - e."credit_minor" AS "minor"
        FROM bought b
        JOIN "ledger"."journal" j ON j."ref_type" = 'label' AND j."ref_id" = b."id"
        JOIN "ledger"."entry" e ON e."journal_id" = j."id"
        JOIN "ledger"."account" a ON a."id" = e."account_id"
        WHERE a."code" = ${ledgerAccounts.carrierCostExpense.code}
        UNION ALL
        SELECT b."id", j."type"::text, e."debit_minor" - e."credit_minor"
        FROM "ledger"."journal" j
        JOIN bought b ON b."id"::text = substring(j."description" FROM '^label:([0-9a-f-]{36})')
        JOIN "ledger"."entry" e ON e."journal_id" = j."id"
        JOIN "ledger"."account" a ON a."id" = e."account_id"
        WHERE j."ref_type" = 'carrier_adjustment'
          AND a."code" = ${ledgerAccounts.carrierCostExpense.code}
      ),
      per_label AS (
        SELECT "id", sum("minor")::bigint AS "minor",
               count(*) FILTER (WHERE "type" = 'carrier_label')
                 - count(*) FILTER (WHERE "type" = 'carrier_label_void') AS "paid"
        FROM moves GROUP BY "id"
      )
      SELECT s."zone_id" AS "zoneId",
             max(s."zone_name") AS "snapshotName",
             coalesce(sum(p."paid"), 0)::bigint AS "labels",
             coalesce(sum(p."minor"), 0)::bigint AS "costMinor"
      FROM per_label p
      JOIN bought b ON b."id" = p."id"
      LEFT JOIN "orders"."sub_order" s ON s."id" = b."sub_order_id"
      GROUP BY s."zone_id"`);
  }
}
