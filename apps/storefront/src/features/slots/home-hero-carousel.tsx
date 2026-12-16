import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { PublicSlotHeroSlide } from '@shopnetic/contracts';
import { Carousel } from '@shopnetic/ui';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';
import { localized } from '@/lib/localized';
import { SlotPicture, slotHref } from './slot-picture';

/**
 * plan/49 CM-T46: the admin's home hero. Every slide is one link: image, title under it, and the
 * campaign countdown. Arrows, dots, keys and swipe; it never moves by itself. The first image is the
 * LCP element: eager and high priority.
 */
export function HomeHeroCarousel({
  slides,
  locale,
}: {
  slides: readonly PublicSlotHeroSlide[];
  locale: string;
}) {
  const t = useTranslations('catalog.campaigns.slots');
  const now = Date.now();

  return (
    <Carousel
      ariaLabel={t('heroAria')}
      prevLabel={t('heroPrev')}
      nextLabel={t('heroNext')}
      slideClassName="basis-full"
      dotLabels={slides.map((_, i) => t('heroSlideOf', { index: i + 1, total: slides.length }))}
    >
      {slides.map((slide, index) => {
        const title = localized(slide.title, locale, '');
        const starts = slide.campaign !== null && Date.parse(slide.campaign.startsAt) > now;
        return (
          <Link
            key={slide.id}
            href={slotHref(locale, slide.href)}
            className="group block h-full overflow-hidden rounded-card bg-surface shadow-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {/* The title is right below, so the picture adds nothing for screen readers. */}
            <SlotPicture
              imageUrl={slide.imageUrl}
              imageMobileUrl={slide.imageMobileUrl}
              alt=""
              priority={index === 0}
            />
            <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
              <span className="text-h3 text-foreground group-hover:underline">{title}</span>
              {slide.campaign && (
                <CampaignCountdown
                  targetAt={starts ? slide.campaign.startsAt : slide.campaign.endsAt}
                  type={slide.campaign.type}
                  mode={starts ? 'starts' : 'ends'}
                  refreshOnZero
                  locale={locale}
                  className="text-body-sm"
                />
              )}
            </span>
          </Link>
        );
      })}
    </Carousel>
  );
}
