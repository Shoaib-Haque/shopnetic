# @shopnetic/seller

Seller panel. Next.js (App Router). Readable route paths (`/dashboard`,
`/products`), same 3-layer auth enforcement as admin (`plan/23` section 3).

```bash
pnpm --filter @shopnetic/seller dev     # http://localhost:3001
```

Access: the owner sees everything, a shop member only the areas of their ticks
(`src/features/common/access/seller-areas.ts`, `plan/53` SD-T46). A new page or
menu item needs its area there.

`STOREFRONT_URL` (default `http://localhost:3000`) is where the invite page sends
people who have no account yet.
