import { Prisma } from '@shopnetic/db';

/**
 * plan/50 SH-T52, the one filter for "a box our delivery staff handle": boxes that go by carrier
 * are in no list of delivery staff, cannot be taken or reassigned, get no delivery code and no
 * staff reminders. Every such query uses this, not a copy of it.
 */
export const STAFF_BOX = { way: 'own_staff' } as const satisfies Prisma.ParcelWhereInput;

/** The same rule in SQL, for a query whose parcel table is called `p`. */
export const STAFF_BOX_SQL = Prisma.sql`p."way" = 'own_staff'`;

/** The same rule for one box that is already loaded. */
export function isStaffBox(box: { way: string }): boolean {
  return box.way === STAFF_BOX.way;
}
