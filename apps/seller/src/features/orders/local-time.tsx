'use client';

import { useEffect, useState } from 'react';

/** Date and time in the reader's own zone; filled after mount, the server does not know the zone. */
export function LocalTime({ iso, locale }: { iso: string; locale: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    setText(
      new Date(iso).toLocaleString(locale, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    );
  }, [iso, locale]);
  return <time dateTime={iso}>{text || ' '}</time>;
}
