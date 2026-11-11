import { describe, expect, it } from 'vitest';
import { selectStreamingRenditions } from './video-transcode-generator.js';

describe('selectStreamingRenditions', () => {
  it('caps renditions to 240p when source height is 240p or lower', () => {
    const renditions = selectStreamingRenditions(240);
    expect(renditions).toHaveLength(1);
    expect(renditions[0]?.name).toBe('240p');
  });

  it('includes 240p and 480p when source height is 480p', () => {
    const renditions = selectStreamingRenditions(480);
    expect(renditions).toHaveLength(2);
    expect(renditions.map((r) => r.name)).toEqual(['240p', '480p']);
  });

  it('includes 240p, 480p, and 720p when source height is 720p', () => {
    const renditions = selectStreamingRenditions(720);
    expect(renditions).toHaveLength(3);
    expect(renditions.map((r) => r.name)).toEqual(['240p', '480p', '720p']);
  });

  it('includes all 4 renditions (240p, 480p, 720p, 1080p) when source height is 1080p or higher', () => {
    const renditions = selectStreamingRenditions(1080);
    expect(renditions).toHaveLength(4);
    expect(renditions.map((r) => r.name)).toEqual(['240p', '480p', '720p', '1080p']);
  });

  it('defaults to all 4 renditions when source height is null or undefined', () => {
    expect(selectStreamingRenditions(null)).toHaveLength(4);
    expect(selectStreamingRenditions(undefined)).toHaveLength(4);
  });
});

describe('generateAdaptiveStreamingFiles', () => {
  it('generates multi-rendition HLS and multi-rendition DASH files', async () => {
    const { generateAdaptiveStreamingFiles } = await import('./video-transcode-generator.js');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { mkdtemp, rm, readFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');

    const execFileAsync = promisify(execFile);
    const tempDir = await mkdtemp(join(tmpdir(), 'test-video-transcode-'));
    const sourceVideoPath = join(tempDir, 'source.mp4');

    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1:size=1280x720:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=1000:duration=1',
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        sourceVideoPath,
      ]);

      const res = await generateAdaptiveStreamingFiles(
        sourceVideoPath,
        tempDir,
        'product/p1/stream/a1',
      );

      expect(res.hlsMasterKey).toBe('product/p1/stream/a1/hls/master.m3u8');
      expect(res.dashManifestKey).toBe('product/p1/stream/a1/dash/manifest.mpd');

      const masterFile = res.files.find((f) => f.storageKey === res.hlsMasterKey);
      expect(masterFile).toBeDefined();

      const dashFile = res.files.find((f) => f.storageKey === res.dashManifestKey);
      expect(dashFile).toBeDefined();

      if (dashFile) {
        const dashContent = await readFile(dashFile.localPath, 'utf8');
        expect(dashContent).toContain('<MPD');
        const representationCount = (dashContent.match(/<Representation\b/g) ?? []).length;
        // 3 video renditions (240p, 480p, 720p) + 1 audio stream representation
        expect(representationCount).toBeGreaterThanOrEqual(3);
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }, 15000);

  it('generates single-rendition HLS and DASH files when source is 240p or lower', async () => {
    const { generateAdaptiveStreamingFiles } = await import('./video-transcode-generator.js');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { mkdtemp, rm, readFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');

    const execFileAsync = promisify(execFile);
    const tempDir = await mkdtemp(join(tmpdir(), 'test-video-transcode-single-'));
    const sourceVideoPath = join(tempDir, 'source.mp4');

    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1:size=320x240:rate=30',
        '-c:v',
        'libx264',
        sourceVideoPath,
      ]);

      const res = await generateAdaptiveStreamingFiles(
        sourceVideoPath,
        tempDir,
        'product/p1/stream/a2',
      );

      expect(res.hlsMasterKey).toBe('product/p1/stream/a2/hls/master.m3u8');
      expect(res.dashManifestKey).toBe('product/p1/stream/a2/dash/manifest.mpd');

      const dashFile = res.files.find((f) => f.storageKey === res.dashManifestKey);
      expect(dashFile).toBeDefined();

      if (dashFile) {
        const dashContent = await readFile(dashFile.localPath, 'utf8');
        expect(dashContent).toContain('<MPD');
        expect(dashContent).toContain('<Representation');
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }, 15000);
});
