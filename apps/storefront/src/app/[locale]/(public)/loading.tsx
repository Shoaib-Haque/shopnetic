import { Skeleton } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';

/**
 * Route-level fallback while a public page streams in — a neutral
 * title + product-grid skeleton rather than a spinner (plan/CODING-RULES.md
 * section E4). Pages with their own shape can add a segment `loading.tsx`.
 */
export default function Loading() {
  return (
    <main aria-busy="true">
      <Container className="flex flex-col gap-5 py-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-md bg-background p-3">
              <Skeleton className="aspect-square w-full" />
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-5 w-1/2" />
            </div>
          ))}
        </div>
      </Container>
    </main>
  );
}
