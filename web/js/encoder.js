// H.264 encoding with WebCodecs, muxed to MP4 in memory.
import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.mjs';

const CODECS = ['avc1.640033', 'avc1.640028', 'avc1.4d0033', 'avc1.4d0028', 'avc1.42e033', 'avc1.42e028'];

export const webCodecsAvailable = () => typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';

async function pickConfig(width, height, fps, bitrate) {
  for (const codec of CODECS) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      const cfg = { codec, width, height, bitrate, framerate: fps, hardwareAcceleration, avc: { format: 'avc' } };
      try {
        const r = await VideoEncoder.isConfigSupported(cfg);
        if (r.supported) return r.config;
      } catch { /* try next */ }
    }
  }
  return null;
}

export async function createEncoder(fps) {
  let width = 1080, height = 1920, bitrate = 16_000_000;
  let cfg = await pickConfig(width, height, fps, bitrate);
  if (!cfg) { width = 720; height = 1280; bitrate = 9_000_000; cfg = await pickConfig(width, height, fps, bitrate); }
  if (!cfg) throw new Error('This browser cannot encode H.264 video. Try the latest Chrome or Edge.');

  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width, height, frameRate: fps }, fastStart: 'in-memory' });
  let error = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { error = e; } });
  encoder.configure(cfg);

  // The frame is drawn at 1080x1920; scale down when the encoder only takes 720p.
  const scaled = width !== 1080 ? Object.assign(document.createElement('canvas'), { width, height }) : null;

  return {
    width, height,
    async add(canvas, f) {
      if (error) throw error;
      while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 2));
      let src = canvas;
      if (scaled) { scaled.getContext('2d').drawImage(canvas, 0, 0, width, height); src = scaled; }
      const frame = new VideoFrame(src, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: f % fps === 0 });
      frame.close();
    },
    async finish() {
      await encoder.flush();
      if (error) throw error;
      encoder.close();
      muxer.finalize();
      return new Blob([muxer.target.buffer], { type: 'video/mp4' });
    },
    abort() { try { encoder.close(); } catch { /* already closed */ } },
  };
}
