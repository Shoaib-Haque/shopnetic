'use client';

import { useEffect, useState } from 'react';

/** The reader's own time zone, so only after mount. */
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
  return <time dateTime={iso}>{text}</time>;
}
