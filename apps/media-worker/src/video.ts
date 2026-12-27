/**
 * Judges ffprobe's JSON description of a file against the M0 video rules:
 * MP4 container, one H.264 video stream, 8-bit 4:2:0, bounded size and length.
 * Pure function: no I/O, so the rules can be unit-tested without ffprobe.
 */
import { SUPPORTED_VIDEO_CODECS, type MediaErrorCode } from '@tinnox/contracts';
import { z } from 'zod';

export interface VideoLimits {
  readonly maxVideoWidthPx: number;
  readonly maxVideoHeightPx: number;
  readonly maxVideoDurationMs: number;
}

export type VideoVerdict =
  | {
      readonly ok: true;
      readonly width: number;
      readonly height: number;
      readonly durationMs: number;
      readonly codec: string;
      /** Reported for information; playback is muted in M0. */
      readonly hasAudio: boolean;
    }
  | { readonly ok: false; readonly code: MediaErrorCode; readonly detail: string | null };

const numeric = z.union([z.number(), z.string()]).optional();

const StreamSchema = z.looseObject({
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  profile: z.union([z.string(), z.number()]).optional(),
  pix_fmt: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  duration: numeric,
  /** Frames the container index declares, and packets actually read with -count_packets. */
  nb_frames: numeric,
  nb_read_packets: numeric,
  disposition: z.looseObject({ attached_pic: z.number().optional() }).optional(),
  tags: z.looseObject({ rotate: numeric }).optional(),
  side_data_list: z.array(z.looseObject({ rotation: numeric })).optional(),
});

const ProbeSchema = z.looseObject({
  streams: z.array(StreamSchema).max(64),
  format: z.looseObject({ format_name: z.string().optional(), duration: numeric }),
});

/** 8-bit 4:2:0, the only chroma layout every mainstream browser decodes in H.264. */
const PIXEL_FORMATS = new Set(['yuv420p', 'yuvj420p']);
const H264_PROFILES = new Set(['baseline', 'constrained baseline', 'main', 'extended', 'high']);

/** Every sound ffprobe's MP4 reader can name (PROBE_DECODERS says why, and from where). */
export const SOUND_DECODERS: readonly string[] = [
  // Sounds of MP4 and QuickTime files.
  ...['aac', 'aac_latm', 'ac3', 'alac', 'als', 'amrnb', 'amrwb', 'dca', 'eac3', 'evrc', 'flac'],
  ...['mlp', 'mp1', 'mp2', 'mp3float', 'mp3on4float', 'opus', 'qcelp', 'truehd', 'vorbis'],
  ...['pcm_alaw', 'pcm_mulaw', 'pcm_s8', 'pcm_u8', 'pcm_s16be', 'pcm_s16le', 'pcm_s24be'],
  ...['pcm_s24le', 'pcm_s32be', 'pcm_s32le', 'pcm_s64le', 'pcm_f32be', 'pcm_f32le', 'pcm_f64be'],
  ...['pcm_f64le', 'pcm_s64be', 'pcm_u16be', 'pcm_u16le', 'pcm_u24be', 'pcm_u24le', 'pcm_u32be'],
  ...['pcm_u32le', 'adpcm_ima_qt', 'dvaudio', 'gsm', 'ilbc', 'mace3', 'mace6', 'nellymoser'],
  ...['qdm2', 'qdmc', 'speex'],
  // Sounds of AVI and WAV files, which the reader also knows by their old numbers.
  ...['acelp.kelvin', 'adpcm_ct', 'adpcm_ima_dk3', 'adpcm_ima_dk4', 'adpcm_ima_oki'],
  ...['adpcm_ima_wav', 'adpcm_ima_xbox', 'adpcm_ms', 'adpcm_sanyo', 'adpcm_swf', 'adpcm_yamaha'],
  ...['adpcm_zork', 'atrac3', 'dfpwm', 'ftr', 'g722', 'g723_1', 'g726', 'g728', 'g729', 'gsm_ms'],
  ...['iac', 'imc', 'metasound', 'misc4', 'msnsiren', 'on2avc', 'sipr', 'sonic', 'truespeech'],
  ...['wmalossless', 'wmapro', 'wmav1', 'wmav2', 'wmavoice', 'xan_dpcm', 'xma1', 'xma2'],
];

/**
 * Every decoder ffprobe may open, by ffmpeg's name for it. ffprobe opens one for every track and
 * gives up on the whole file when it may not open one, so a name missing here is a file refused.
 * H.264 is the only video, and that is the point: ffmpeg has over 280 decoders for video and
 * pictures, and these four are all an upload can reach through ffprobe. ffmpeg's parsers are
 * another matter: they still read the headers of any track (HEVC, AV1, VP9 and others) before its
 * decoder is refused. No option closes them; only the sandbox contains them. Sound is never
 * played (DEC-43), so no file is refused for its sound: the list holds every sound the MP4 reader
 * can name, old ones included (the tables behind `avformat_get_mov_audio_tags` and
 * `avformat_get_riff_audio_tags`, `mp4_audio_types` and `ff_mov_get_lpcm_codec_id`). Read those
 * again when the Dockerfile's ffmpeg changes.
 *
 * One kind of file taken before is refused: chapter pictures, a track of stills that players show
 * beside the chapters, in anything but the JPEG, PNG and BMP of covers (GIF, TIFF, JPEG 2000, HEVC).
 */
export const PROBE_DECODERS: readonly string[] = [
  'h264',
  ...SOUND_DECODERS,
  // Captions and subtitles.
  ...['mov_text', 'cc_dec', 'dvdsub'],
  // Cover pictures.
  ...['mjpeg', 'png', 'bmp'],
];

function reject(code: MediaErrorCode, detail: string | null = null): VideoVerdict {
  return { ok: false, code, detail };
}

/** ffprobe strings come from the file's own metadata: keep them short and plain before echoing them. */
function plain(value: unknown): string {
  return String(value)
    .replace(/[^A-Za-z0-9 ._:+-]/g, '?')
    .slice(0, 40);
}

function seconds(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function quarterTurn(stream: z.infer<typeof StreamSchema>): boolean {
  const candidates: unknown[] = [stream.tags?.rotate];
  for (const side of stream.side_data_list ?? []) candidates.push(side.rotation);
  return candidates.some((value) => {
    const n = Number(value);
    return Number.isFinite(n) && Math.abs(Math.round(n)) % 180 === 90;
  });
}

/**
 * Judges what ffprobe printed to standard error when it gave up on a file. A decoder outside
 * PROBE_DECODERS is a codec TINNOX does not take, which is no damage; anything else is.
 */
export function judgeProbeFailure(stderr: string): VideoVerdict {
  const decoder = /Codec \(([^)]+)\) not on whitelist/.exec(stderr)?.[1];
  if (decoder === undefined) return reject('corrupt');
  // By the decoder's name, which is the codec's or close to it (flv for FLV1), but for AV1's, a
  // library with a name of its own.
  // Which track it is ffprobe does not say: the video may be H.264, and a chapter picture not.
  const codec = plain(decoder === 'libdav1d' ? 'av1' : decoder);
  return reject('unsupported_codec', `a track uses codec ${codec}`);
}

export function judgeProbe(probe: unknown, limits: VideoLimits): VideoVerdict {
  const parsed = ProbeSchema.safeParse(probe);
  if (!parsed.success) return reject('corrupt', 'The file structure could not be read.');
  const { streams, format } = parsed.data;

  const formats = (format.format_name ?? '').split(',');
  if (!formats.includes('mp4')) {
    return reject('unsupported_type', `container ${plain(format.format_name ?? 'unknown')}`);
  }

  const video = streams.filter(
    (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
  );
  const stream = video[0];
  if (stream === undefined) return reject('no_video_stream');
  if (video.length > 1) {
    return reject('unsupported_type', 'The file has more than one video stream.');
  }

  const codec = (stream.codec_name ?? '').toLowerCase();
  if (!(SUPPORTED_VIDEO_CODECS as readonly string[]).includes(codec)) {
    return reject('unsupported_codec', `codec ${plain(stream.codec_name ?? 'unknown')}`);
  }
  // No pixel format means ffprobe could not read a single frame header.
  if (stream.pix_fmt === undefined) return reject('corrupt', 'The video data could not be read.');
  if (!PIXEL_FORMATS.has(stream.pix_fmt)) {
    return reject('unsupported_pixel_format', `pixel format ${plain(stream.pix_fmt)}`);
  }
  const profile = String(stream.profile ?? '').toLowerCase();
  if (!H264_PROFILES.has(profile)) {
    return reject(
      'unsupported_pixel_format',
      `H.264 profile ${plain(stream.profile ?? 'unknown')}`,
    );
  }

  const codedWidth = stream.width;
  const codedHeight = stream.height;
  if (
    codedWidth === undefined ||
    codedHeight === undefined ||
    !Number.isInteger(codedWidth) ||
    !Number.isInteger(codedHeight) ||
    codedWidth <= 0 ||
    codedHeight <= 0
  ) {
    return reject('corrupt', 'The video has no valid frame size.');
  }
  // Display size: a 90 or 270 degree rotation flag swaps the sides.
  const rotated = quarterTurn(stream);
  const width = rotated ? codedHeight : codedWidth;
  const height = rotated ? codedWidth : codedHeight;
  if (width > limits.maxVideoWidthPx || height > limits.maxVideoHeightPx) {
    return reject(
      'video_resolution_too_large',
      `${width}x${height} pixels; the limit is ${limits.maxVideoWidthPx}x${limits.maxVideoHeightPx}`,
    );
  }

  const durationSeconds = seconds(stream.duration) ?? seconds(format.duration);
  if (durationSeconds === null) return reject('corrupt', 'The video has no readable duration.');
  const durationMs = Math.max(1, Math.round(durationSeconds * 1000));
  if (durationMs > limits.maxVideoDurationMs) {
    return reject(
      'video_too_long',
      `${Math.round(durationSeconds)} s; the limit is ${Math.round(limits.maxVideoDurationMs / 1000)} s`,
    );
  }

  // The index (moov) can be intact while the media data is cut short. ffprobe was asked
  // to read every packet; fewer packets than the index declares means missing data.
  const declaredFrames = Number(stream.nb_frames);
  const readPackets = Number(stream.nb_read_packets);
  if (
    stream.nb_read_packets === undefined ||
    !Number.isFinite(readPackets) ||
    readPackets <= 0 ||
    (Number.isFinite(declaredFrames) && declaredFrames > 0 && readPackets < declaredFrames)
  ) {
    return reject('corrupt', 'The video data is incomplete.');
  }

  return {
    ok: true,
    width,
    height,
    durationMs,
    codec,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}
