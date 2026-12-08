# @shopnetic/documents

PDF renderers for invoices, credit notes and packing slips (plan/46 INV-T5). Pure functions:
snapshot (or slip data) + wording from `@shopnetic/i18n` in, PDF `Buffer` out. No database, no
storage. Used by `apps/workers` (stored invoices and credit notes) and `apps/api` (packing slips
on demand).

- Standard Helvetica (no font files): characters outside Latin-1 do not print correctly, enough
  while the marketplace is US / en (same as the `45` statements).
- The PDF creation date is the document's `issuedAt`, so the same snapshot gives the same file.
