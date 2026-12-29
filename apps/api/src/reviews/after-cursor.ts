/**
 * The rows after `cursor`. Not `skip: 1`: staff close rows while they page, and when the last row
 * shown has left the filter, `skip` would jump over a row nobody has seen.
 */
export function afterCursor(cursor: string | undefined): {
  where: { id?: { not: string } };
  page: { cursor?: { id: string } };
} {
  return cursor
    ? { where: { id: { not: cursor } }, page: { cursor: { id: cursor } } }
    : { where: {}, page: {} };
}
