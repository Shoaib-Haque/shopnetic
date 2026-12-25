'use client';

import { useState } from 'react';
import { Ruler, X } from 'lucide-react';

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
 * Category-aware size guide dialog with in/cm unit switch (plan/54 SR-D16, SR-T22, B12).
 * Only renders for shoe/apparel categories — never shown on lamps, phones, etc.
 */
export function AisleSizeGuide({ categoryKind }: AisleSizeGuideProps) {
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
        Size guide
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Size guide"
          className="fixed inset-0 z-50 grid place-items-center bg-[rgb(9_22_31/0.55)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 text-[var(--ink)] shadow-2xl">
            <div className="mb-4 flex items-center justify-between gap-4">
              <h2 className="aisle-heading text-2xl">Size guide</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close size guide"
                className="aisle-ic"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            {categoryKind === 'apparel' ? (
              <>
                <div className="mb-4 inline-flex rounded-full bg-[var(--mist)] p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setUnit('in')}
                    className={`rounded-full px-3 py-1.5 transition ${
                      unit === 'in' ? 'bg-[var(--ink)] text-[var(--paper)]' : 'text-[var(--soft)]'
                    }`}
                  >
                    Inches
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnit('cm')}
                    className={`rounded-full px-3 py-1.5 transition ${
                      unit === 'cm' ? 'bg-[var(--ink)] text-[var(--paper)]' : 'text-[var(--soft)]'
                    }`}
                  >
                    Centimetres
                  </button>
                </div>
                <table className="w-full border-collapse text-sm tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-left text-xs uppercase text-[var(--soft)]">
                      <th className="py-2">Size</th>
                      <th className="py-2">Chest ({unit})</th>
                      <th className="py-2">Waist ({unit})</th>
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
                    <th className="py-2">US</th>
                    <th className="py-2">UK</th>
                    <th className="py-2">EU</th>
                    <th className="py-2">Foot (cm)</th>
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
          </div>
        </div>
      ) : null}
    </>
  );
}
