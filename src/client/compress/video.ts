// Videos → MP4 H.264 + AAC con la MISMA resolución, usando WebCodecs (hardware del dispositivo) vía Mediabunny.
//
// Mejoras sobre una recodificación simple:
//  - Se omite si el video ya viene con un bitrate cercano al objetivo (no gastar minutos de CPU para nada).
//  - Videos de 60 fps → 30 fps: para evidencia no se nota y ahorra ~35 %.
//  - Audio a AAC 96 kbps (voz y ambiente; el celular graba a 192–256 kbps).
//  - Videos grandes se escriben en disco (OPFS) en lugar de memoria: no revienta en celulares.

import { thumbnailFrom } from "./canvas";

const MIN_SIZE = 3 * 1024 * 1024;
const MAX_FPS = 30;
const AUDIO_BITRATE = 96_000;
const DISK_THRESHOLD = 150 * 1024 * 1024;

/** Mismo modelo que Mediabunny 'medium' para H.264: ~3.2 Mbps en 1080p, ~7 Mbps en 4K. */
export function targetVideoBitrate(width: number, height: number) {
  return Math.round(3_000_000 * Math.pow((width * height) / (1920 * 1080), 0.95) * 1.075);
}

export type VideoResult = { file: File; thumbnail: Blob | null; cleanup?: () => Promise<void> };

export async function compressVideo(file: File, onProgress?: (fraction: number) => void): Promise<VideoResult> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) return { file, thumbnail: null };

  const thumbnail = await videoThumbnail(mb, track);
  if (file.size < MIN_SIZE || typeof VideoEncoder === "undefined" || !(await mb.canEncodeVideo("avc"))) return { file, thumbnail };

  const [duration, stats] = await Promise.all([input.computeDuration(), track.computePacketStats(120)]);
  const width = track.displayWidth, height = track.displayHeight;
  const videoBitrate = targetVideoBitrate(width, height);
  const sourceBitrate = duration > 0 ? (file.size * 8) / duration : Infinity;
  if (sourceBitrate < (videoBitrate + AUDIO_BITRATE) * 1.4) return { file, thumbnail }; // ya está comprimido

  const target = await createTarget(mb, file.size);
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: target.onDisk ? false : "in-memory" }), target: target.target });
  const conversion = await mb.Conversion.init({
    input,
    output,
    video: {
      codec: "avc",
      bitrate: videoBitrate,
      ...(stats.averagePacketRate > MAX_FPS + 2 ? { frameRate: MAX_FPS } : {}),
    },
    audio: { codec: "aac", bitrate: AUDIO_BITRATE },
  });
  if (!conversion.isValid) { await target.cleanup(); return { file, thumbnail }; }
  conversion.onProgress = (p) => onProgress?.(p);
  await conversion.execute();

  const result = await target.result();
  if (result.size >= file.size * 0.9) { await target.cleanup(); return { file, thumbnail }; }
  const name = file.name.replace(/\.[^.]+$/, "") + ".mp4";
  return { file: new File([result], name, { type: "video/mp4", lastModified: file.lastModified }), thumbnail, cleanup: target.cleanup };
}

type Mediabunny = typeof import("mediabunny");

async function videoThumbnail(mb: Mediabunny, track: import("mediabunny").InputVideoTrack) {
  try {
    if (!(await track.canDecode())) return null;
    const sink = new mb.CanvasSink(track, { width: 360, fit: "contain" });
    const start = await track.getFirstTimestamp();
    const frame = await sink.getCanvas(start + 1); // 1 s: evita cuadros negros iniciales
    if (!frame) return null;
    return thumbnailFrom(frame.canvas, frame.canvas.width, frame.canvas.height);
  } catch {
    return null;
  }
}

/** Para videos grandes escribe en el disco privado del navegador (OPFS); si no está disponible, en memoria. */
async function createTarget(mb: Mediabunny, size: number) {
  const opfs = size > DISK_THRESHOLD && "storage" in navigator && "getDirectory" in navigator.storage
    ? await navigator.storage.getDirectory().catch(() => null) : null;
  if (opfs) {
    const name = `compress-${crypto.randomUUID()}.mp4`;
    try {
      const handle = await opfs.getFileHandle(name, { create: true });
      if ("createWritable" in handle) {
        const writable = await handle.createWritable();
        return {
          onDisk: true,
          target: new mb.StreamTarget(writable as unknown as WritableStream<import("mediabunny").StreamTargetChunk>, { chunked: true }),
          result: () => handle.getFile(),
          cleanup: () => opfs.removeEntry(name).catch(() => undefined),
        };
      }
      await opfs.removeEntry(name).catch(() => undefined);
    } catch { /* se usa memoria */ }
  }
  const target = new mb.BufferTarget();
  return {
    onDisk: false,
    target,
    result: async () => new Blob([target.buffer!], { type: "video/mp4" }),
    cleanup: async () => undefined,
  };
}
