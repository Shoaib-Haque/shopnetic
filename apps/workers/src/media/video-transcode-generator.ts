import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { VIDEO_STREAMING_RENDITIONS, type VideoStreamingRendition } from '@shopnetic/contracts';
import { probeVideoStructure } from './video-probe.js';

const execFileAsync = promisify(execFile);

export interface GeneratedStreamFile {
  localPath: string;
  storageKey: string;
  contentType: string;
}

export interface VideoTranscodeOutput {
  hlsMasterKey: string;
  dashManifestKey: string | null;
  files: GeneratedStreamFile[];
}

function getStreamContentType(fileName: string): string {
  if (fileName.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (fileName.endsWith('.ts')) return 'video/mp2t';
  if (fileName.endsWith('.mpd')) return 'application/dash+xml';
  if (fileName.endsWith('.m4s')) return 'video/iso.segment';
  return 'application/octet-stream';
}

/**
 * Filter the streaming ladder capped at source resolution.
 * If source height is 480, only keep 240p and 480p (never upscale to 720p/1080p).
 * Always includes at least one baseline rendition.
 */
export function selectStreamingRenditions(sourceHeight?: number | null): VideoStreamingRendition[] {
  const height = sourceHeight && sourceHeight > 0 ? sourceHeight : 1080;
  const filtered = VIDEO_STREAMING_RENDITIONS.filter(
    (rendition) => rendition.height <= Math.max(height, 240),
  );
  return filtered.length > 0 ? [...filtered] : [VIDEO_STREAMING_RENDITIONS[0]!];
}

/**
 * Transcodes a local video file into adaptive HLS (multi-rendition master playlist + segments)
 * and DASH (manifest.mpd + fragmented mp4 segments).
 *
 * Security:
 * - Uses native ffmpeg with `-protocol_whitelist file`.
 * - Enforces bounded execution timeout (120 seconds per pass).
 */
export async function generateAdaptiveStreamingFiles(
  inputFilePath: string,
  tempDir: string,
  storagePrefix: string, // e.g. "product/{ownerId}/stream/{mediaAssetId}"
): Promise<VideoTranscodeOutput> {
  const probe = await probeVideoStructure(inputFilePath);
  const renditions = selectStreamingRenditions(probe.height);
  const dar =
    probe.dar || (probe.width && probe.height ? `${probe.width}/${probe.height}` : '16/9');

  const hlsDir = resolve(tempDir, 'hls');
  const dashDir = resolve(tempDir, 'dash');
  await mkdir(hlsDir, { recursive: true });
  await mkdir(dashDir, { recursive: true });

  const generatedFiles: GeneratedStreamFile[] = [];

  // 1. Generate HLS renditions
  const masterLines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];

  for (const rendition of renditions) {
    const renditionDir = resolve(hlsDir, rendition.name);
    await mkdir(renditionDir, { recursive: true });
    const playlistPath = resolve(renditionDir, 'prog.m3u8');
    const segmentPattern = resolve(renditionDir, 'seg_%03d.ts');

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-protocol_whitelist',
        'file',
        '-i',
        inputFilePath,
        '-vf',
        `scale=w=${rendition.width}:h=${rendition.height}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'fast',
        '-profile:v',
        'main',
        '-b:v',
        rendition.bitrate,
        '-maxrate',
        rendition.maxrate,
        '-bufsize',
        rendition.bufsize,
        '-c:a',
        'aac',
        '-b:a',
        rendition.audioBitrate,
        '-ar',
        '44100',
        '-hls_time',
        '6',
        '-hls_playlist_type',
        'vod',
        '-hls_segment_filename',
        segmentPattern,
        playlistPath,
      ],
      { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 },
    );

    const bandwidth =
      parseInt(rendition.bitrate.replace('k', ''), 10) * 1000 +
      parseInt(rendition.audioBitrate.replace('k', ''), 10) * 1000;

    masterLines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${rendition.width}x${rendition.height},NAME="${rendition.name}"`,
      `${rendition.name}/prog.m3u8`,
    );
  }

  // Write HLS master.m3u8
  const masterPath = resolve(hlsDir, 'master.m3u8');
  await writeFile(masterPath, masterLines.join('\n') + '\n', 'utf8');

  // 2. Generate multi-rendition DASH manifest + segments
  const dashManifestPath = resolve(dashDir, 'manifest.mpd');
  let dashSuccess = false;

  try {
    let filterComplex = '';
    if (renditions.length === 1) {
      const r = renditions[0]!;
      filterComplex = `[0:v]scale=w=${r.width}:h=${r.height}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2,setsar=1,setdar=${dar}[v0out]`;
    } else {
      const splitFilter = `[0:v]split=${renditions.length}${renditions.map((_, i) => `[v${i}]`).join('')}`;
      const scaleFilters = renditions
        .map(
          (r, i) =>
            `[v${i}]scale=w=${r.width}:h=${r.height}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2,setsar=1,setdar=${dar}[v${i}out]`,
        )
        .join(';');
      filterComplex = `${splitFilter};${scaleFilters}`;
    }

    const dashArgs: string[] = [
      '-y',
      '-protocol_whitelist',
      'file',
      '-i',
      inputFilePath,
      '-filter_complex',
      filterComplex,
    ];

    for (let i = 0; i < renditions.length; i++) {
      const r = renditions[i]!;
      dashArgs.push(
        '-map',
        `[v${i}out]`,
        `-c:v:${i}`,
        'libx264',
        `-pix_fmt:v:${i}`,
        'yuv420p',
        '-preset',
        'fast',
        `-profile:v:${i}`,
        'main',
        `-b:v:${i}`,
        r.bitrate,
        `-maxrate:v:${i}`,
        r.maxrate,
        `-bufsize:v:${i}`,
        r.bufsize,
      );
    }

    dashArgs.push(
      '-map',
      '0:a?',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-f',
      'dash',
      '-adaptation_sets',
      'id=0,streams=v id=1,streams=a',
      '-use_template',
      '1',
      '-use_timeline',
      '1',
      '-seg_duration',
      '6',
      '-init_seg_name',
      'init-$RepresentationID$.m4s',
      '-media_seg_name',
      'chunk-$RepresentationID$-$Number%05d$.m4s',
      dashManifestPath,
    );

    await execFileAsync('ffmpeg', dashArgs, { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 });
    dashSuccess = true;
  } catch {
    // Graceful degradation: HLS has already succeeded. Do not discard HLS just because DASH failed.
    // Clean up dashDir so partial DASH fragments are not collected or uploaded to storage.
    await rm(dashDir, { recursive: true, force: true }).catch(() => {});
  }

  // Helper to recursively collect all files
  async function collectFiles(dir: string, subPath = ''): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const rel = subPath ? `${subPath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await collectFiles(fullPath, rel);
      } else if (entry.isFile()) {
        const storageKey = `${storagePrefix}/${rel}`;
        generatedFiles.push({
          localPath: fullPath,
          storageKey,
          contentType: getStreamContentType(entry.name),
        });
      }
    }
  }

  await collectFiles(tempDir);

  const hlsMasterKey = `${storagePrefix}/hls/master.m3u8`;
  const dashManifestKey = dashSuccess ? `${storagePrefix}/dash/manifest.mpd` : null;

  return {
    hlsMasterKey,
    dashManifestKey,
    files: generatedFiles,
  };
}
