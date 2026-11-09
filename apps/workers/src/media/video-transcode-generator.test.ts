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
