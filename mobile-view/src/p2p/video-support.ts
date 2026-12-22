export interface VideoProbeInfo {
  ffprobeAvailable?: boolean
  container?: string
  videoCodec?: string
  videoProfile?: string
  audioCodec?: string
  pixFmt?: string
  durationSec?: number
  width?: number
  height?: number
}

export interface VideoSupportDecision {
  supported: boolean
  mimeType: string
  playbackMimeType: string
  reason?: string
  codecLabel?: string
}

export const UNSUPPORTED_VIDEO_MESSAGE = 'This video format or codec is not supported for browser playback.'

export function getVideoContainerMime(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  if (ext === 'webm') return 'video/webm'
  if (ext === 'mov') return 'video/quicktime'
  if (ext === 'mkv') return 'video/x-matroska'
  if (ext === 'avi') return 'video/x-msvideo'
  if (ext === 'mpeg' || ext === 'mpg') return 'video/mpeg'
  return 'video/mp4'
}

export type CanPlayFn = (type: string) => string

function defaultCanPlay(): CanPlayFn {
  if (typeof document === 'undefined') {
    return () => 'maybe'
  }
  const el = document.createElement('video')
  return (mime: string) => {
    const basic = el.canPlayType(mime)
    if (basic) return basic
    const win = window as unknown as {
      MediaSource?: { isTypeSupported?: (t: string) => boolean }
      ManagedMediaSource?: { isTypeSupported?: (t: string) => boolean }
    }
    const mse = win.MediaSource || win.ManagedMediaSource
    if (mse?.isTypeSupported?.(mime)) return 'maybe'
    return ''
  }
}

function mapVideoCodecTag(codec?: string): string | null {
  if (!codec) return null
  const c = codec.toLowerCase()
  if (c === 'h264' || c === 'avc' || c === 'avc1') return 'avc1.42E01E'
  if (c === 'hevc' || c === 'h265' || c === 'hvc1' || c === 'hev1') return 'hvc1.1.6.L93.B0'
  if (c === 'vp8') return 'vp8'
  if (c === 'vp9') return 'vp09.00.10.08'
  if (c === 'av1') return 'av01.0.04M.08'
  return c
}

function mapAudioCodecTag(codec?: string): string | null {
  if (!codec) return null
  const c = codec.toLowerCase()
  if (c === 'aac') return 'mp4a.40.2'
  if (c === 'mp3') return 'mp3'
  if (c === 'opus') return 'opus'
  if (c === 'vorbis') return 'vorbis'
  if (c === 'ac3') return 'ac-3'
  if (c === 'eac3') return 'ec-3'
  return c
}

function isKnownUnsupportedVideoCodec(codec?: string): boolean {
  if (!codec) return false
  const c = codec.toLowerCase()
  return ['prores', 'dnxhd', 'cineform', 'mpeg2video', 'mpeg1video', 'wmv3', 'vc1', 'theora', 'rv40'].includes(c)
}

function isKnownUnsupportedAudioCodec(codec?: string): boolean {
  if (!codec) return false
  const c = codec.toLowerCase()
  return [
    'dts',
    'truehd',
    'mlp',
    'wmav2',
    'pcm_u8',
    'pcm_s16le',
    'pcm_s16be',
    'pcm_s24le',
    'pcm_s24be',
    'pcm_s32le',
    'pcm_f32le',
    'twos',
    'sowt',
    'alaw',
    'mulaw'
  ].includes(c)
}

function isUnsupportedPixelFormat(pixFmt?: string): boolean {
  if (!pixFmt) return false
  const p = pixFmt.toLowerCase()
  return /(?:10le|10be|12le|12be|422|444)/.test(p)
}

export function checkBrowserVideoSupport(
  fileName: string,
  probe?: VideoProbeInfo | null,
  canPlay: CanPlayFn = defaultCanPlay()
): VideoSupportDecision {
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  const containerMime = getVideoContainerMime(fileName)
  const vCodec = probe?.videoCodec?.toLowerCase()
  const aCodec = probe?.audioCodec?.toLowerCase()
  const codecLabel = [vCodec?.toUpperCase(), aCodec?.toUpperCase()].filter(Boolean).join(' / ') || undefined

  if (['avi', 'wmv', 'flv', 'vob', 'rmvb', '3gp'].includes(ext)) {
    if (!canPlay(containerMime)) {
      return {
        supported: false,
        mimeType: containerMime,
        playbackMimeType: containerMime,
        reason: UNSUPPORTED_VIDEO_MESSAGE,
        codecLabel
      }
    }
  }

  if (isKnownUnsupportedVideoCodec(vCodec) || isKnownUnsupportedAudioCodec(aCodec) || isUnsupportedPixelFormat(probe?.pixFmt)) {
    return {
      supported: false,
      mimeType: containerMime,
      playbackMimeType: containerMime,
      reason: UNSUPPORTED_VIDEO_MESSAGE,
      codecLabel
    }
  }

  // Test HEVC explicitly when detected because many Chromium builds lack HEVC decoding
  if (vCodec === 'hevc' || vCodec === 'h265') {
    const hevcMimes = [
      `${containerMime}; codecs="hvc1.1.6.L93.B0"`,
      `${containerMime}; codecs="hev1.1.6.L93.B0"`,
      'video/mp4; codecs="hvc1.1.6.L93.B0"',
      'video/mp4; codecs="hev1.1.6.L93.B0"'
    ]
    const playableMime =
      ext === 'mov' && canPlay('video/quicktime; codecs="hvc1.1.6.L93.B0"')
        ? 'video/quicktime'
        : canPlay('video/mp4; codecs="hvc1.1.6.L93.B0"') || canPlay('video/mp4; codecs="hev1.1.6.L93.B0"')
        ? containerMime === 'video/x-matroska' && !canPlay('video/x-matroska; codecs="hvc1.1.6.L93.B0"')
          ? ''
          : containerMime
        : ''
    if (!playableMime && !hevcMimes.some((m) => Boolean(canPlay(m)))) {
      return {
        supported: false,
        mimeType: containerMime,
        playbackMimeType: containerMime,
        reason: UNSUPPORTED_VIDEO_MESSAGE,
        codecLabel
      }
    }
    if (ext === 'mkv' && !canPlay('video/x-matroska; codecs="hvc1.1.6.L93.B0"')) {
      return {
        supported: false,
        mimeType: containerMime,
        playbackMimeType: containerMime,
        reason: UNSUPPORTED_VIDEO_MESSAGE,
        codecLabel
      }
    }
    return {
      supported: true,
      mimeType: containerMime,
      playbackMimeType: playableMime || containerMime,
      codecLabel
    }
  }

  const vTag = mapVideoCodecTag(vCodec)
  const aTag = mapAudioCodecTag(aCodec)
  const codecClause = [vTag, aTag].filter(Boolean).join(', ')

  if (ext === 'mkv') {
    const exactMkv = codecClause ? `video/x-matroska; codecs="${codecClause}"` : 'video/x-matroska'
    if (canPlay(exactMkv) || (!vCodec && canPlay('video/x-matroska'))) {
      return { supported: true, mimeType: containerMime, playbackMimeType: 'video/x-matroska', codecLabel }
    }
    if ((vCodec === 'vp8' || vCodec === 'vp9') && (!aCodec || aCodec === 'opus' || aCodec === 'vorbis')) {
      const webmMime = codecClause ? `video/webm; codecs="${codecClause}"` : 'video/webm'
      if (canPlay(webmMime)) {
        return { supported: true, mimeType: containerMime, playbackMimeType: 'video/webm', codecLabel }
      }
    }
    return {
      supported: false,
      mimeType: containerMime,
      playbackMimeType: containerMime,
      reason: UNSUPPORTED_VIDEO_MESSAGE,
      codecLabel
    }
  }

  if (ext === 'mov') {
    const movTest = codecClause ? `video/quicktime; codecs="${codecClause}"` : 'video/quicktime'
    if (canPlay(movTest) || (!vCodec && canPlay('video/quicktime'))) {
      return { supported: true, mimeType: containerMime, playbackMimeType: 'video/quicktime', codecLabel }
    }
    // Chromium/Electron supports H.264/AAC MOV files via its ISO-BMFF mp4 demuxer even when canPlayType('video/quicktime') === ""
    if ((!vCodec || vCodec === 'h264' || vCodec === 'avc') && (!aCodec || aCodec === 'aac' || aCodec === 'mp3')) {
      const mp4CompatTest = codecClause ? `video/mp4; codecs="${codecClause}"` : 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'
      if (canPlay(mp4CompatTest)) {
        return { supported: true, mimeType: containerMime, playbackMimeType: 'video/mp4', codecLabel }
      }
    }
    return {
      supported: false,
      mimeType: containerMime,
      playbackMimeType: containerMime,
      reason: UNSUPPORTED_VIDEO_MESSAGE,
      codecLabel
    }
  }

  const probeStr = codecClause ? `${containerMime}; codecs="${codecClause}"` : containerMime
  if (!canPlay(probeStr) && !canPlay(containerMime)) {
    return {
      supported: false,
      mimeType: containerMime,
      playbackMimeType: containerMime,
      reason: UNSUPPORTED_VIDEO_MESSAGE,
      codecLabel
    }
  }

  return {
    supported: true,
    mimeType: containerMime,
    playbackMimeType: containerMime,
    codecLabel
  }
}
