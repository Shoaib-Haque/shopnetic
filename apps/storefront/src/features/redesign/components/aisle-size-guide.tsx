'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ruler } from 'lucide-react';
import { Modal, ModalContent, ModalTitle } from '@shopnetic/ui';

interface AisleSizeGuideProps {
  categoryKind: 'shoes' | 'apparel' | null;
}

const APPAREL_ROWS = [
  { size: 'XS', chestIn: '33–35', waistIn: '26–28', chestCm: '84–89', waistCm: '66–71' },
  { size: 'S', chestIn: '35–38', waistIn: '28–31', chestCm: '89–97', waistCm: '71–79' },
  { size: 'M', chestIn: '38–41', waistIn: '31–34', chestCm: '97–104', waistCm: '79–86' },
  { size: 'L', chestIn: '41–44', waistIn: '34–37', chestCm: '104–112', waistCm: '86–94' },
  { size: 'XL', chestIn: '44–48', waistIn: '37–41', chestCm: '112–122', waistCm: '94–104' },
];

const SHOE_ROWS = [
  { us: '7', uk: '6', eu: '40', cm: '25.0' },
  { us: '8', uk: '7', eu: '41', cm: '26.0' },
  { us: '9', uk: '8', eu: '42.5', cm: '27.0' },
  { us: '10', uk: '9', eu: '44', cm: '28.0' },
  { us: '11', uk: '10', eu: '45', cm: '29.0' },
];

/**
 * Category-aware size guide rendered via shared `@shopnetic/ui` Modal
 * (Escape-to-close, focus trap, portal layering — REPORT Must-fix 4).
 */
export function AisleSizeGuide({ categoryKind }: AisleSizeGuideProps) {
  const t = useTranslations('catalog.redesign.sizes');
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState<'in' | 'cm'>('in');

  if (!categoryKind) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[var(--link)] underline underline-offset-4 hover:decoration-2"
      >
        <Ruler className="size-4" aria-hidden="true" />
        {t('title')}
      </button>

      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent className="max-w-lg rounded-2xl p-6">
          <div className="mb-4 pr-8">
            <ModalTitle className="aisle-heading text-2xl">{t('title')}</ModalTitle>
          </div>

          {categoryKind === 'apparel' ? (
            <>
              <div
                role="group"
                aria-label={t('units')}
                className="mb-4 inline-flex rounded-full bg-[var(--mist)] p-1 text-xs font-semibold"
              >
                <button
                  type="button"
                  aria-pressed={unit === 'in'}
                  onClick={() => setUnit('in')}
                  className={`rounded-full px-3 py-1.5 transition ${
                    unit === 'in' ? 'bg-[var(--ink)] text-[var(--paper)]' : 'text-[var(--soft)]'
                  }`}
                >
                  {t('inches')}
                </button>
                <button
                  type="button"
                  aria-pressed={unit === 'cm'}
                  onClick={() => setUnit('cm')}
                  className={`rounded-full px-3 py-1.5 transition ${
                    unit === 'cm' ? 'bg-[var(--ink)] text-[var(--paper)]' : 'text-[var(--soft)]'
                  }`}
                >
                  {t('centimetres')}
                </button>
              </div>
              <table className="w-full border-collapse text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--line)] text-left text-xs uppercase text-[var(--soft)]">
                    <th className="py-2">{t('size')}</th>
                    <th className="py-2">{t('chest', { unit: t(unit) })}</th>
                    <th className="py-2">{t('waist', { unit: t(unit) })}</th>
                  </tr>
                </thead>
                <tbody>
                  {APPAREL_ROWS.map((row) => (
                    <tr key={row.size} className="border-b border-[var(--line)]/60">
                      <td className="py-2.5 font-bold">{row.size}</td>
                      <td className="py-2.5">{unit === 'in' ? row.chestIn : row.chestCm}</td>
                      <td className="py-2.5">{unit === 'in' ? row.waistIn : row.waistCm}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <table className="w-full border-collapse text-sm tabular-nums">
              <thead>
                <tr className="border-b border-[var(--line)] text-left text-xs uppercase text-[var(--soft)]">
                  <th className="py-2">{t('us')}</th>
                  <th className="py-2">{t('uk')}</th>
                  <th className="py-2">{t('eu')}</th>
                  <th className="py-2">{t('foot')}</th>
                </tr>
              </thead>
              <tbody>
                {SHOE_ROWS.map((row) => (
                  <tr key={row.us} className="border-b border-[var(--line)]/60">
                    <td className="py-2.5 font-bold">{row.us}</td>
                    <td className="py-2.5">{row.uk}</td>
                    <td className="py-2.5">{row.eu}</td>
                    <td className="py-2.5">{row.cm}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ModalContent>
      </Modal>
    </>
  );
}
