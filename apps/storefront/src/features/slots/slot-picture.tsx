import { cn } from '@shopnetic/ui';

/** A slot image: 16:5, on phones 3:2 with the phone image when there is one (CM-T46). */
export function SlotPicture({
  imageUrl,
  imageMobileUrl,
  alt,
  priority,
  className,
}: {
  imageUrl: string;
  imageMobileUrl: string | null;
  alt: string;
  priority: boolean;
  className?: string;
}) {
  return (
    <picture className={cn('block w-full overflow-hidden bg-surface-sunken', className)}>
      {imageMobileUrl && <source media="(max-width: 767px)" srcSet={imageMobileUrl} />}
      <img
        src={imageUrl}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        className="aspect-[3/2] w-full object-cover md:aspect-[16/5]"
      />
    </picture>
  );
}

/** Slot links are stored without the language (CM-T45). */
export function slotHref(locale: string, href: string): string {
  return href === '/' ? `/${locale}` : `/${locale}${href}`;
}
