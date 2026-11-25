'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { normalizeParcelCode } from '@shopnetic/contracts';

const SCAN_EVERY_MS = 150;
/** Enough for a QR code and fast on an old phone. */
const SCAN_WIDTH = 480;

type Problem = 'denied' | 'unavailable' | 'wrong';

/** Reads the QR code of the parcel label with the phone camera. Pictures never leave the phone. */
export function CodeScanner({ onCode }: { onCode: (code: string) => void }) {
  const t = useTranslations('deliveries.scan');
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function start(): Promise<void> {
      // Only on https and localhost.
      if (!navigator.mediaDevices) {
        setProblem('unavailable');
        return;
      }
      try {
        const [{ default: jsQR }, opened] = await Promise.all([
          import('jsqr'),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }),
        ]);
        stream = opened;
        const element = video.current;
        if (stopped || !element) {
          stop();
          return;
        }
        element.srcObject = opened;
        await element.play();
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });

        const look = (): void => {
          if (stopped) return;
          if (context && element.videoWidth > 0) {
            canvas.width = SCAN_WIDTH;
            canvas.height = Math.round((element.videoHeight / element.videoWidth) * SCAN_WIDTH);
            context.drawImage(element, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const text = jsQR(image.data, image.width, image.height)?.data;
            if (text) {
              const code = normalizeParcelCode(text);
              if (code) {
                stop();
                found.current(code);
                return;
              }
              setProblem('wrong');
            }
          }
          timer = setTimeout(look, SCAN_EVERY_MS);
        };
        look();
      } catch (err: unknown) {
        if (stopped) return;
        stop();
        const denied = err instanceof DOMException && err.name === 'NotAllowedError';
        setProblem(denied ? 'denied' : 'unavailable');
      }
    }

    function stop(): void {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    }

    void start();
    return stop;
  }, []);

  const broken = problem === 'denied' || problem === 'unavailable';
  return (
    <div className="space-y-2">
      {broken ? null : (
        <video
          ref={video}
          muted
          playsInline
          aria-label={t('camera')}
          className="aspect-[4/3] w-full rounded-lg bg-muted object-cover"
        />
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {t(problem ?? 'hint')}
      </p>
    </div>
  );
}
