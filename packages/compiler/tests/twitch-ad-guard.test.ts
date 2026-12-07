import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateDnrRuleset } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GUARD_PATH = path.resolve(
  __dirname,
  "../../extension/content/twitch-ad-guard.js"
);

function loadTwitchGuardApi() {
  const code = fs.readFileSync(GUARD_PATH, "utf8");
  const context: Record<string, unknown> = {
    globalThis: {},
    URL,
    Headers: globalThis.Headers,
    console,
  };
  (context.globalThis as Record<string, unknown>).__PRO_BLOCKER_TEST_MODE__ = true;
  context.__PRO_BLOCKER_TEST_MODE__ = true;
  vm.runInNewContext(code, context, { filename: GUARD_PATH });

  const api = (
    context.globalThis as Record<string, unknown>
  ).__proBlockerTwitchGuardApi as {
    createHlsHelpers: () => {
      normalizePlaylistUrl: (url: string) => string;
      hasAdMarkers: (m3u8Text: string) => boolean;
      hasMediaSegments: (m3u8Text: string) => boolean;
      getVideoCodecFamily: (codecs: string) => string;
      getPlaylistContainerType: (m3u8Text: string) => string;
      isPlaylistCompatible: (backupText: string, originalText: string) => boolean;
      resolvePlaylistUrls: (m3u8Text: string, basePlaylistUrl: string) => string;
      parseMasterPlaylist: (masterText: string) => Array<{
        url: string;
        name: string;
        resolution: string;
        height: number;
        bandwidth: number;
        codecs: string;
        isAudioOnly: boolean;
      }>;
      selectBestVariants: <
        T extends {
          height: number;
          bandwidth: number;
          isAudioOnly: boolean;
          url: string;
          codecs?: string;
        }
      >(
        variants: T[],
        targetHeight?: number,
        options?: {
          targetCodecFamily?: string;
          targetCodecs?: string;
          isAudioOnly?: boolean;
          strictCodec?: boolean;
        }
      ) => T[];
      stripAdSegments: (m3u8Text: string) => string;
      stripAdTagsOnly: (m3u8Text: string) => string;
      syncMediaSequence: (backupText: string, originalText: string) => string;
      buildSafeFallbackPlaylist: (adText: string, lastCleanText: string) => string;
      sanitizeUsherUrl: (
        rawUrl: string,
        overrides?: {
          signature?: string;
          token?: string;
          isAudioOnly?: boolean;
          codecsParam?: string;
          preserveCodecs?: boolean;
        }
      ) => { url: string; channel: string; strippedKeys: string[] };
      buildBackupUsherUrl: (
        channel: string,
        token: { value: string; signature: string },
        options?: {
          capturedUsherUrl?: string;
          isAudioOnly?: boolean;
          codecsParam?: string;
        }
      ) => string;
      createSequenceTracker: () => {
        reset: () => void;
        emitBackup: (
          m3u8Text: string,
          backupId?: string,
          options?: { seamless?: boolean }
        ) => string;
        emitSite: (m3u8Text: string, options?: { seamless?: boolean }) => string;
      };
    };
    rewritePlaybackAccessTokenBody: (
      rawBody: string,
      targetPlayerType?: string
    ) => {
      modified: boolean;
      body: string;
      originalPlayerType: string;
      channelLogin: string;
      rewrittenIndices: number[];
      canStripAuth: boolean;
      isBatch: boolean;
      totalOps: number;
      anonymousPatBody: string;
    };
    mergeAnonymousPatIntoBatchResponse: (
      originalBatchJson: unknown,
      anonymousPatJson: unknown,
      rewrittenIndices: number[]
    ) => { merged: unknown; replacedCount: number };
    stripAuthHeadersForAnonymousPat: (rawHeaders: unknown) => unknown;
    isRestrictedPlaybackAccessTokenResponse: (
      json: unknown,
      rewrittenIndices?: number[]
    ) => boolean;
    hasValidPlaybackAccessTokenResponse: (
      json: unknown,
      rewrittenIndices?: number[]
    ) => boolean;
    buildWorkerPrelude: (
      baseUrl: string,
      options?: {
        initialDisabled?: boolean;
        initialChannel?: string;
        gqlHeaders?: Record<string, string>;
        patSha256Hash?: string;
      }
    ) => string;
  };
  return api;
}

describe("Twitch Ad Guard HLS & Worker Engine", () => {
  const api = loadTwitchGuardApi();
  const helpers = api.createHlsHelpers();

  it("gera prelude de worker sintaticamente válido com GQL válido e estratégias multi-plataforma", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "mrsavage" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain("pro-blocker-twitch-v3");
    expect(prelude).toContain("PlaybackAccessToken_Template");
    expect(prelude).not.toContain("$vodID");
    expect(prelude).not.toContain("$isVod");
    expect(prelude).toContain('"embed"');
    expect(prelude).toContain('"popout"');
    expect(prelude).toContain('"ios"');
    expect(prelude).toContain('"android"');
    expect(prelude).toContain('let currentChannel = "mrsavage"');
    expect(prelude).toContain("stripAdTagsOnly(cleanText)");
    expect(prelude).toContain('cache: "no-store"');
  });

  it("detecta marcadores de anúncio sem falsos positivos em stream limpa", () => {
    const cleanPlaylist = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-MEDIA-SEQUENCE:1042",
      "#EXTINF:2.000,live",
      "https://video-weaver.gru01.hls.ttvnw.net/v1/segment/seg-1042.ts",
      "#EXTINF:2.000,live",
      "https://video-weaver.gru01.hls.ttvnw.net/v1/segment/seg-1043.ts",
    ].join("\n");

    expect(helpers.hasAdMarkers(cleanPlaylist)).toBe(false);

    const adSamples = [
      '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"',
      "#EXT-X-DATERANGE:ID=\"ad\",X-TV-TWITCH-AD-URL=\"https://example.com\"",
      "#EXT-X-CUE-OUT:DURATION=30",
      "#EXTINF:2.000,Amazon|12345",
      "#EXT-X-DATERANGE:ID=\"1\",CLASS=\"twitch-maf-ad\"",
    ];

    for (const marker of adSamples) {
      expect(helpers.hasAdMarkers(`${cleanPlaylist}\n${marker}`)).toBe(true);
    }
  });

  it("faz parse do master playlist e seleciona variantes excluindo audio_only", () => {
    const masterPlaylist = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p60 (source)",AUTOSELECT=YES,DEFAULT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=6500000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/1080p60.m3u8",
      '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p60",NAME="720p60",AUTOSELECT=YES,DEFAULT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/720p60.m3u8",
      '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="480p30",NAME="480p",AUTOSELECT=YES,DEFAULT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=852x480,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="480p30"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/480p30.m3u8",
      '#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="160p30",NAME="160p",AUTOSELECT=YES,DEFAULT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=250000,RESOLUTION=284x160,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="160p30"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/160p30.m3u8",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio_only",NAME="audio_only",AUTOSELECT=NO,DEFAULT=NO',
      '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2",VIDEO="audio_only"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/audio_only.m3u8",
    ].join("\n");

    const variants = helpers.parseMasterPlaylist(masterPlaylist);
    expect(variants).toHaveLength(5);
    expect(variants.find((v) => v.name === "audio_only")?.isAudioOnly).toBe(true);

    const bestFor720 = helpers.selectBestVariants(variants, 720);
    expect(bestFor720.some((v) => v.isAudioOnly)).toBe(false);
    expect(bestFor720[0]?.height).toBe(720);

    const bestFor1080 = helpers.selectBestVariants(variants, 1080);
    expect(bestFor1080.some((v) => v.isAudioOnly)).toBe(false);
    expect(bestFor1080[0]?.height).toBe(1080);

    const bestUnknown = helpers.selectBestVariants(variants, 0);
    expect(bestUnknown.some((v) => v.isAudioOnly)).toBe(false);
    expect(bestUnknown[0]?.height).toBe(1080);
  });

  it("remove tags e segmentos de anúncio preservando segmentos válidos", () => {
    const adPlaylist = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:500",
      "#EXT-X-TWITCH-PREFETCH:https://video-edge.hls.ttvnw.net/prefetch-ad.ts",
      '#EXT-X-DATERANGE:ID="stitched-ad-99",CLASS="twitch-stitched-ad",DURATION=15.0',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-05T12:00:00Z",
      "#EXTINF:2.000,Amazon|ad-1",
      "https://video-edge.hls.ttvnw.net/ad-seg-1.ts",
      "#EXT-X-CUE-OUT:15",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-05T12:00:02Z",
      "#EXTINF:2.000,live",
      "https://video-weaver.gru01.hls.ttvnw.net/v1/segment/live-501.ts",
      "#EXT-X-CUE-IN",
    ].join("\n");

    const stripped = helpers.stripAdSegments(adPlaylist);
    expect(stripped).not.toContain("EXT-X-TWITCH-PREFETCH");
    expect(stripped).not.toContain("twitch-stitched-ad");
    expect(stripped).not.toContain("ad-seg-1.ts");
    expect(stripped).not.toContain("EXT-X-CUE-OUT");
    expect(stripped).toContain("live-501.ts");
  });

  it("sincroniza EXT-X-MEDIA-SEQUENCE apenas para frente e nunca regride live para 0", () => {
    const higherOriginal = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:8812\n#EXTINF:2.000,live\nseg.ts";
    const backup =
      "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1200\n#EXT-X-TWITCH-PREFETCH:https://x/p.ts\n#EXTINF:2.000,live\nclean.ts";

    const synced = helpers.syncMediaSequence(backup, higherOriginal);
    expect(synced).toContain("#EXT-X-MEDIA-SEQUENCE:8812");
    expect(synced).not.toContain("EXT-X-TWITCH-PREFETCH");
    expect(synced).toContain("clean.ts");

    // During Twitch prerolls, SITE reports EXT-X-MEDIA-SEQUENCE:0 while live backup is at 719
    const prerollOriginal = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.000,Amazon|ad\nad.ts";
    const liveBackup = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:719\n#EXTINF:2.000,live\nlive.ts";
    const preserved = helpers.syncMediaSequence(liveBackup, prerollOriginal);
    expect(preserved).toContain("#EXT-X-MEDIA-SEQUENCE:719");
    expect(preserved).not.toContain("#EXT-X-MEDIA-SEQUENCE:0");
  });

  it("nunca retorna playlist vazia no fallback para não derrubar o player para Offline", () => {
    const fullAdOnly = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:910",
      "#EXT-X-TWITCH-PREFETCH:https://video-edge.hls.ttvnw.net/prefetch-ad.ts",
      '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"',
      "#EXTINF:2.000,Amazon|ad-1",
      "https://video-edge.hls.ttvnw.net/ad-seg-1.ts",
      "#EXTINF:2.000,Amazon|ad-2",
      "https://video-edge.hls.ttvnw.net/ad-seg-2.ts",
    ].join("\n");

    const lastClean = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:900",
      "#EXTINF:2.000,live",
      "https://video-weaver.gru01.hls.ttvnw.net/v1/segment/live-900.ts",
    ].join("\n");

    // 1. Com cache de stream limpa anterior: reutiliza segmentos limpos e sincroniza sequência
    const withCache = helpers.buildSafeFallbackPlaylist(fullAdOnly, lastClean);
    expect(helpers.hasMediaSegments(withCache)).toBe(true);
    expect(withCache).toContain("#EXT-X-MEDIA-SEQUENCE:910");
    expect(withCache).toContain("live-900.ts");

    // 2. Sem cache anterior (ex: pre-roll ao abrir/voltar): preserva segmentos sem tags de anúncio
    const withoutCache = helpers.buildSafeFallbackPlaylist(fullAdOnly, "");
    expect(helpers.hasMediaSegments(withoutCache)).toBe(true);
    expect(withoutCache).not.toContain("twitch-stitched-ad");
    expect(withoutCache).not.toContain("EXT-X-TWITCH-PREFETCH");
    expect(withoutCache).toContain("ad-seg-1.ts");
  });

  it("realinha EXT-X-MEDIA-SEQUENCE na volta de EMBED para SITE após preroll sem travar o player", () => {
    const tracker = helpers.createSequenceTracker();

    const embedAt1648 = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:1648",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T02:10:18.796Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-1648.ts",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T02:10:20.796Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-1649.ts",
    ].join("\n");

    const emittedEmbed = tracker.emitBackup(embedAt1648);
    expect(emittedEmbed).toContain("#EXT-X-MEDIA-SEQUENCE:1648");

    // Quando o preroll termina, SITE entrega seq=16 mas com o mesmo PROGRAM-DATE-TIME de 1649
    const siteCleanAfterPreroll = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:16",
      "#EXT-X-DISCONTINUITY-SEQUENCE:1",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T02:10:20.796Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-1649.ts",
    ].join("\n");

    const handoff1 = tracker.emitSite(siteCleanAfterPreroll);
    expect(handoff1).toContain("#EXT-X-MEDIA-SEQUENCE:1649");

    // Polls seguintes de SITE (seq=17, 18) devem continuar crescendo monotonicamente (1650, 1651)
    const sitePoll2 = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:17",
      "#EXT-X-DISCONTINUITY-SEQUENCE:1",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T02:10:22.796Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-1650.ts",
    ].join("\n");
    const handoff2 = tracker.emitSite(sitePoll2);
    expect(handoff2).toContain("#EXT-X-MEDIA-SEQUENCE:1650");

    // Num midroll futuro, EMBED sem DISCONTINUITY-SEQUENCE não deve regredir abaixo de 1
    const nextMidrollEmbed = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:1651",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T02:10:24.796Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-1651.ts",
    ].join("\n");
    const emittedMidroll = tracker.emitBackup(nextMidrollEmbed);
    expect(emittedMidroll).toContain("#EXT-X-MEDIA-SEQUENCE:1651");
    expect(emittedMidroll).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:1");
  });

  it("filtra variantes por família de codec (avc, hevc, av1) e audio_only com strictCodec", () => {
    expect(helpers.getVideoCodecFamily("avc1.64002A,mp4a.40.2")).toBe("avc");
    expect(helpers.getVideoCodecFamily("hev1.1.6.L120.90,mp4a.40.2")).toBe("hevc");
    expect(helpers.getVideoCodecFamily("hvc1.1.6.L150.B0,mp4a.40.2")).toBe("hevc");
    expect(helpers.getVideoCodecFamily("av01.0.08M.08,mp4a.40.2")).toBe("av1");

    const mixedMaster = [
      "#EXTM3U",
      '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=2560x1440,CODECS="hev1.1.6.L150.90,mp4a.40.2",VIDEO="1440p60"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/1440p60-hevc.m3u8",
      '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/1080p60-avc.m3u8",
      '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2",VIDEO="audio_only"',
      "https://video-weaver.gru01.hls.ttvnw.net/v1/playlist/audio_only.m3u8",
    ].join("\n");

    const variants = helpers.parseMasterPlaylist(mixedMaster);

    const avcOnly = helpers.selectBestVariants(variants, 1440, {
      targetCodecFamily: "avc",
      strictCodec: true,
    });
    expect(avcOnly).toHaveLength(1);
    expect(avcOnly[0]?.url).toContain("1080p60-avc.m3u8");

    const av1Strict = helpers.selectBestVariants(variants, 1080, {
      targetCodecFamily: "av1",
      strictCodec: true,
    });
    expect(av1Strict).toHaveLength(0);

    const audioOnly = helpers.selectBestVariants(variants, 0, { isAudioOnly: true });
    expect(audioOnly).toHaveLength(1);
    expect(audioOnly[0]?.url).toContain("audio_only.m3u8");
  });

  it("verifica compatibilidade de container (TS vs fMP4) e resolve URIs relativos e EXT-X-MAP", () => {
    const tsPlaylist = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:10",
      "#EXTINF:2.000,live",
      "seg-10.ts?token=abc",
    ].join("\n");
    const fmp4Playlist = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:10",
      '#EXT-X-MAP:URI="init-0.mp4"',
      "#EXTINF:2.000,live",
      "seg-10.m4s",
    ].join("\n");

    expect(helpers.getPlaylistContainerType(tsPlaylist)).toBe("ts");
    expect(helpers.getPlaylistContainerType(fmp4Playlist)).toBe("fmp4");
    expect(helpers.isPlaylistCompatible(tsPlaylist, tsPlaylist)).toBe(true);
    expect(helpers.isPlaylistCompatible(fmp4Playlist, tsPlaylist)).toBe(false);
    expect(helpers.isPlaylistCompatible(tsPlaylist, fmp4Playlist)).toBe(false);

    const resolved = helpers.resolvePlaylistUrls(
      fmp4Playlist,
      "https://video-edge.gru01.hls.ttvnw.net/v1/playlist/sub/index.m3u8"
    );
    expect(resolved).toContain(
      '#EXT-X-MAP:URI="https://video-edge.gru01.hls.ttvnw.net/v1/playlist/sub/init-0.mp4"'
    );
    expect(resolved).toContain(
      "https://video-edge.gru01.hls.ttvnw.net/v1/playlist/sub/seg-10.m4s"
    );
  });

  it("incrementa MEDIA-SEQUENCE ao remover ads iniciais e limpa EXT-X-MAP/DISCONTINUITY órfãos", () => {
    const leadingAdPlaylist = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:200",
      "#EXT-X-DISCONTINUITY-SEQUENCE:1",
      "#EXT-X-DISCONTINUITY",
      '#EXT-X-MAP:URI="https://ad.cdn/ad-init.mp4"',
      "#EXTINF:2.000,Amazon|ad-1",
      "https://video-edge.hls.ttvnw.net/ad-seg-1.ts",
      "#EXT-X-DISCONTINUITY",
      '#EXT-X-MAP:URI="https://live.cdn/live-init.mp4"',
      "#EXTINF:2.000,live",
      "https://video-weaver.gru01.hls.ttvnw.net/v1/segment/live-201.ts",
      "#EXT-X-DISCONTINUITY",
    ].join("\n");

    const stripped = helpers.stripAdSegments(leadingAdPlaylist);
    expect(stripped).toContain("#EXT-X-MEDIA-SEQUENCE:201");
    expect(stripped).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:3");
    expect(stripped).not.toContain("ad-init.mp4");
    expect(stripped).toContain('URI="https://live.cdn/live-init.mp4"');
    expect(stripped).toContain("live-201.ts");
    expect(stripped.trim().endsWith("#EXT-X-DISCONTINUITY")).toBe(false);
  });

  it("injeta EXT-X-DISCONTINUITY na troca SITE->BACKUP, tolera jitter de PDT e avança DISCONTINUITY-SEQUENCE", () => {
    const tracker = helpers.createSequenceTracker();

    const siteLive = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:500",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:00.000Z",
      "#EXTINF:2.000,live",
      "https://site/500.ts",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:02.000Z",
      "#EXTINF:2.000,live",
      "https://site/501.ts",
    ].join("\n");
    const outSite1 = tracker.emitSite(siteLive);
    expect(outSite1).toContain("#EXT-X-MEDIA-SEQUENCE:500");

    // Mid-roll entra via EMBED com outra numeração (seq=9000) e PDT com jitter de 300ms do seg 501
    const midrollEmbed1 = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:9000",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:02.300Z",
      "#EXTINF:2.000,live",
      "https://embed/9000.ts",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:04.300Z",
      "#EXTINF:2.000,live",
      "https://embed/9001.ts",
    ].join("\n");
    const outBackup1 = tracker.emitBackup(midrollEmbed1, "https://embed/pl.m3u8");
    expect(outBackup1).toContain("#EXT-X-MEDIA-SEQUENCE:501");
    expect(outBackup1).toContain("#EXT-X-DISCONTINUITY\n#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:04.300Z");

    // No poll seguinte do backup (janela avança para 503, fora do segmento 502), DISCONTINUITY-SEQUENCE sobe para 1
    const midrollEmbed2 = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:9002",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T10:00:06.300Z",
      "#EXTINF:2.000,live",
      "https://embed/9002.ts",
    ].join("\n");
    const outBackup2 = tracker.emitBackup(midrollEmbed2, "https://embed/pl.m3u8");
    expect(outBackup2).toContain("#EXT-X-MEDIA-SEQUENCE:503");
    expect(outBackup2).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:1");
  });

  it("inclui supported_codecs, checagem de compatibilidade e handler de DECODE_ERROR no prelude do worker", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "gaules" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain("supported_codecs");
    expect(prelude).toContain("isPlaylistCompatible");
    expect(prelude).toContain("resolvePlaylistUrls");
    expect(prelude).toContain("DECODE_ERROR");
  });

  it("adia EXT-X-DISCONTINUITY quando o primeiro poll da troca só sobrepõe segmentos já emitidos", () => {
    const tracker = helpers.createSequenceTracker();

    const siteLive = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:700",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T11:00:00.000Z",
      "#EXTINF:2.000,live",
      "https://site/700.ts",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T11:00:02.000Z",
      "#EXTINF:2.000,live",
      "https://site/701.ts",
    ].join("\n");
    tracker.emitSite(siteLive);

    // Primeiro poll do backup só contém o segmento já emitido (701 via PDT)
    const overlapBackup = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:9000",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T11:00:02.000Z",
      "#EXTINF:2.000,live",
      "https://embed/9000.ts",
    ].join("\n");
    const outOverlap = tracker.emitBackup(overlapBackup, "https://embed/pl.m3u8");
    expect(outOverlap).toContain("#EXT-X-MEDIA-SEQUENCE:701");
    expect(outOverlap).not.toContain("#EXT-X-DISCONTINUITY");

    // No poll seguinte aparece o primeiro segmento realmente novo (702): injeta DISCONTINUITY nele
    const nextBackup = [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:9001",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T11:00:04.000Z",
      "#EXTINF:2.000,live",
      "https://embed/9001.ts",
    ].join("\n");
    const outNext = tracker.emitBackup(nextBackup, "https://embed/pl.m3u8");
    expect(outNext).toContain("#EXT-X-MEDIA-SEQUENCE:702");
    expect(outNext).toContain("#EXT-X-DISCONTINUITY\n#EXT-X-PROGRAM-DATE-TIME:2026-12-06T11:00:04.000Z");
    expect(outNext).not.toContain("#EXT-X-DISCONTINUITY-SEQUENCE:1");
  });

  it("usa AbortController, backoff noBackupUntil, referenceCleanText e fallback sem replay congelado no worker", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "alanzoka" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain("fetchWithTimeout");
    expect(prelude).toContain("AbortController");
    expect(prelude).toContain("noBackupUntil");
    expect(prelude).toContain("preferredStrategyKey");
    expect(prelude).toContain("referenceCleanText");
    expect(prelude).toContain("tracker.emitSite(stripAdTagsOnly(text))");
    expect(prelude).not.toContain("buildSafeFallbackPlaylist(text");
  });

  it("usa motor sequencial com channel_home_live/twitch_home/miniplayer antes de embed e preserva masterVariantMap no DECODE_ERROR", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "sypherpk" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude.indexOf('"channel_home_live"')).toBeLessThan(prelude.indexOf('"embed"'));
    expect(prelude.indexOf('"twitch_home"')).toBeLessThan(prelude.indexOf('"embed"'));
    expect(prelude.indexOf('"miniplayer"')).toBeLessThan(prelude.indexOf('"embed"'));
    expect(prelude.indexOf('"embed"')).toBeLessThan(prelude.indexOf('"popout"'));
    expect(prelude).toContain("candidates.slice(0, 2)");
    expect(prelude).toContain("resetSessionState(false, false)");
    expect(prelude).not.toContain("pickProbeCandidates");
    expect(prelude).not.toContain("raceStrategyBatch");
  });

  it("re-emite EXT-X-MAP imediatamente após EXT-X-DISCONTINUITY em streams HLS v6 fMP4", () => {
    const tracker = helpers.createSequenceTracker();

    const siteFmp4 = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:5000",
      '#EXT-X-MAP:URI="https://cdn/site-init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T12:00:00.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/5000.mp4",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T12:00:02.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/5001.mp4",
    ].join("\n");
    tracker.emitSite(siteFmp4);

    // Backup em outra resolução (seamless: false) precisa de EXT-X-DISCONTINUITY + reemissão de EXT-X-MAP
    const backupFmp4 = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:5001",
      '#EXT-X-MAP:URI="https://cdn/backup-init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T12:00:02.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/b-5001.mp4",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T12:00:04.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/b-5002.mp4",
    ].join("\n");
    const out = tracker.emitBackup(backupFmp4, "https://cdn/backup.m3u8", { seamless: false });
    expect(out).toContain(
      '#EXT-X-DISCONTINUITY\n#EXT-X-MAP:URI="https://cdn/backup-init.mp4"\n#EXT-X-PROGRAM-DATE-TIME:2026-12-06T12:00:04.000Z'
    );
  });

  it("omite EXT-X-DISCONTINUITY sintético quando seamless=true e PDTs alinham na mesma resolução", () => {
    const tracker = helpers.createSequenceTracker();

    const siteLive = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:50261",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:18:16.998Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-50261.mp4",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:18:18.998Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-50262.mp4",
    ].join("\n");
    tracker.emitSite(siteLive);

    const backupSameStream = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:50262",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:18:18.998Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-50262.mp4",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:18:20.998Z",
      "#EXTINF:2.000,live",
      "https://cdn/seg-50263.mp4",
    ].join("\n");
    const outBackup = tracker.emitBackup(backupSameStream, "https://cdn/ch_home.m3u8", {
      seamless: true,
    });
    expect(outBackup).toContain("#EXT-X-MEDIA-SEQUENCE:50262");
    expect(outBackup).not.toContain("#EXT-X-DISCONTINUITY");
  });

  it("reescreve PlaybackAccessToken ao vivo para playerType preventivo sem afetar VODs nem lotes inválidos", () => {
    const singleLive = JSON.stringify({
      operationName: "PlaybackAccessToken",
      variables: {
        isLive: true,
        login: "SypherPK",
        isVod: false,
        vodID: "",
        playerType: "site",
        platform: "web",
      },
    });
    const resSingle = api.rewritePlaybackAccessTokenBody(singleLive, "channel_home_live");
    expect(resSingle.modified).toBe(true);
    expect(resSingle.originalPlayerType).toBe("site");
    expect(resSingle.channelLogin).toBe("sypherpk");
    expect(resSingle.rewrittenIndices).toEqual([0]);
    expect(JSON.parse(resSingle.body).variables.playerType).toBe("channel_home_live");

    const batchPayload = JSON.stringify([
      { operationName: "UseViewCount", variables: { channelLogin: "sypherpk" } },
      {
        operationName: "PlaybackAccessToken",
        variables: {
          isLive: true,
          login: "gaules",
          isVod: false,
          vodID: "",
          playerType: "site",
        },
      },
      {
        operationName: "PlaybackAccessToken",
        variables: {
          isLive: false,
          login: "",
          isVod: true,
          vodID: "2400000",
          playerType: "site",
        },
      },
    ]);
    const resBatch = api.rewritePlaybackAccessTokenBody(batchPayload, "twitch_home");
    expect(resBatch.modified).toBe(true);
    expect(resBatch.rewrittenIndices).toEqual([1]);
    const parsedBatch = JSON.parse(resBatch.body);
    expect(parsedBatch[0].operationName).toBe("UseViewCount");
    expect(parsedBatch[1].variables.playerType).toBe("twitch_home");
    expect(parsedBatch[2].variables.playerType).toBe("site");

    const pipPayload = JSON.stringify({
      operationName: "PlaybackAccessToken",
      variables: {
        isLive: true,
        login: "gaules",
        isVod: false,
        playerType: "picture-by-picture",
      },
    });
    expect(api.rewritePlaybackAccessTokenBody(pipPayload).modified).toBe(false);
    expect(api.rewritePlaybackAccessTokenBody("not-json-PlaybackAccessToken").modified).toBe(
      false
    );
  });

  it("valida resposta de PlaybackAccessToken simples e em lote antes de aceitar token preventivo", () => {
    expect(
      api.hasValidPlaybackAccessTokenResponse({
        data: { streamPlaybackAccessToken: { value: "tok", signature: "sig" } },
      })
    ).toBe(true);

    expect(
      api.hasValidPlaybackAccessTokenResponse(
        [
          { data: { user: { id: "1" } } },
          { data: { streamPlaybackAccessToken: { value: "tok", signature: "sig" } } },
        ],
        [1]
      )
    ).toBe(true);

    expect(
      api.hasValidPlaybackAccessTokenResponse({
        data: { streamPlaybackAccessToken: null },
      })
    ).toBe(false);
    expect(
      api.hasValidPlaybackAccessTokenResponse(
        [
          { data: { streamPlaybackAccessToken: { value: "tok", signature: "sig" } } },
          { data: { streamPlaybackAccessToken: { value: "", signature: "sig" } } },
        ],
        [1]
      )
    ).toBe(false);
  });

  it("gera sempre URL Usher v1 limpa sem parâmetros contaminados em buildBackupUsherUrl", () => {
    const cleanUrl = helpers.buildBackupUsherUrl(
      "sypherpk",
      { value: "new_tok", signature: "new_sig" },
      { isAudioOnly: true, codecsParam: "h265,h264" }
    );
    const parsed = new URL(cleanUrl);
    expect(parsed.pathname).toBe("/api/channel/hls/sypherpk.m3u8");
    expect(parsed.searchParams.get("allow_source")).toBe("true");
    expect(parsed.searchParams.get("fast_bread")).toBe("true");
    expect(parsed.searchParams.get("supported_codecs")).toBe("h265,h264");
    expect(parsed.searchParams.get("sig")).toBe("new_sig");
    expect(parsed.searchParams.get("token")).toBe("new_tok");
    expect(parsed.searchParams.get("allow_audio_only")).toBe("true");
    expect(parsed.searchParams.has("acmb")).toBe(false);
    expect(parsed.searchParams.has("play_session_id")).toBe(false);
    expect(parsed.searchParams.has("warp")).toBe(false);
    expect(parsed.searchParams.has("player_type")).toBe(false);

    const untaintedEvenIfPassed = helpers.buildBackupUsherUrl(
      "gaules",
      { value: "tok2", signature: "sig2" },
      {
        capturedUsherUrl:
          "https://usher.ttvnw.net/api/v2/channel/hls/gaules.m3u8?acmb=evil&play_session_id=123&warp=true&player_type=site&sig=old&token=old",
      }
    );
    const parsedSecond = new URL(untaintedEvenIfPassed);
    expect(parsedSecond.pathname).toBe("/api/channel/hls/gaules.m3u8");
    expect(parsedSecond.searchParams.has("acmb")).toBe(false);
    expect(parsedSecond.searchParams.has("play_session_id")).toBe(false);
    expect(parsedSecond.searchParams.has("warp")).toBe(false);
    expect(parsedSecond.searchParams.has("player_type")).toBe(false);
    expect(parsedSecond.searchParams.get("sig")).toBe("sig2");
  });

  it("normaliza salto de DISCONTINUITY-SEQUENCE no handoff seamless BACKUP->SITE em fMP4 v6", () => {
    const tracker = helpers.createSequenceTracker();

    const backupClean = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:50750",
      "#EXT-X-DISCONTINUITY-SEQUENCE:0",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:20:00.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/50750.mp4",
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:20:02.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/50751.mp4",
    ].join("\n");
    const outBackup = tracker.emitBackup(backupClean, "https://cdn/ch_home.m3u8", {
      seamless: true,
    });
    expect(outBackup).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:0");

    // SITE volta após preroll com MEDIA-SEQUENCE:15 e DISCONTINUITY-SEQUENCE:2, mas mesmo PDT de 50751
    const siteAfterPreroll = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:15",
      "#EXT-X-DISCONTINUITY-SEQUENCE:2",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:20:02.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/50751.mp4",
    ].join("\n");
    const handoff1 = tracker.emitSite(siteAfterPreroll, { seamless: true });
    expect(handoff1).toContain("#EXT-X-MEDIA-SEQUENCE:50751");
    expect(handoff1).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:0");
    expect(handoff1).not.toContain("#EXT-X-DISCONTINUITY\n");

    const sitePoll2 = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:16",
      "#EXT-X-DISCONTINUITY-SEQUENCE:2",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:20:04.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/50752.mp4",
    ].join("\n");
    const handoff2 = tracker.emitSite(sitePoll2, { seamless: true });
    expect(handoff2).toContain("#EXT-X-MEDIA-SEQUENCE:50752");
    expect(handoff2).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:0");

    const sitePoll3 = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-MEDIA-SEQUENCE:17",
      "#EXT-X-DISCONTINUITY-SEQUENCE:3",
      '#EXT-X-MAP:URI="https://cdn/init.mp4"',
      "#EXT-X-PROGRAM-DATE-TIME:2026-12-06T15:20:06.000Z",
      "#EXTINF:2.000,live",
      "https://cdn/50753.mp4",
    ].join("\n");
    const handoff3 = tracker.emitSite(sitePoll3, { seamless: true });
    expect(handoff3).toContain("#EXT-X-MEDIA-SEQUENCE:50753");
    expect(handoff3).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:1");
  });

  it("inclui buildBackupUsherUrl, suporte a Usher v2 e PREVENTIVE_AD_DETECTED no prelude do worker", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "sypherpk" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain("buildBackupUsherUrl");
    expect(prelude).toContain("(?:v2\\/)?channel\\/hls\\/");
    expect(prelude).toContain("PREVENTIVE_AD_DETECTED");
    expect(prelude).toContain("PREVENTIVE_TYPE");
  });

  it("reescreve operações SPA PrefetchPlaybackAccessToken* e PlaybackAccessTokenIVS preservando VODs e isForbidden", () => {
    for (const opName of [
      "PrefetchPlaybackAccessToken",
      "PrefetchPlaybackAccessTokenIVS",
      "PlaybackAccessTokenIVS",
    ]) {
      const payload = JSON.stringify({
        operationName: opName,
        variables: {
          login: "MrSavage",
          playerType: opName.startsWith("Prefetch") ? "channel_home_carousel" : "site",
          platform: "web",
        },
      });
      const res = api.rewritePlaybackAccessTokenBody(payload, "channel_home_live");
      expect(res.modified).toBe(true);
      expect(res.channelLogin).toBe("mrsavage");
      expect(JSON.parse(res.body).variables.playerType).toBe("channel_home_live");
    }

    const vodWithId = JSON.stringify({
      operationName: "PlaybackAccessToken",
      variables: {
        login: "mrsavage",
        vodID: "2345678",
        playerType: "site",
      },
    });
    expect(api.rewritePlaybackAccessTokenBody(vodWithId).modified).toBe(false);

    const clipsPayload = JSON.stringify({
      operationName: "PlaybackAccessToken",
      variables: {
        login: "mrsavage",
        playerType: "clips",
      },
    });
    expect(api.rewritePlaybackAccessTokenBody(clipsPayload).modified).toBe(false);

    expect(
      api.hasValidPlaybackAccessTokenResponse({
        data: {
          streamPlaybackAccessToken: {
            value: "tok",
            signature: "sig",
            authorization: { isForbidden: true },
          },
        },
      })
    ).toBe(false);
  });

  it("isola activePreventiveChannel por canal e protege CHANNEL_CHANGE contra race de preload", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "mrsavage" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain("activePreventiveChannel");
    expect(prelude).toContain("nextCh && nextCh === currentChannel");
  });

  it("remove headers de sessão apenas para PAT anônimo completo e rejeita tokens restritos (sub-only/geo)", () => {
    const strippedObj = api.stripAuthHeadersForAnonymousPat({
      "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
      Authorization: "OAuth secret-user-token",
      "Client-Integrity": "integrity-val",
      "X-Device-Id": "dev-123",
      "Device-ID": "dev-456",
      "Client-Session-Id": "sess-789",
      "Content-Type": "text/plain;charset=UTF-8",
    }) as Record<string, string>;
    expect(strippedObj["Client-ID"]).toBe("kimne78kx3ncx6brgo4mv6wki5h1ko");
    expect(strippedObj["Content-Type"]).toBe("text/plain;charset=UTF-8");
    expect(strippedObj.Authorization).toBeUndefined();
    expect(strippedObj["Client-Integrity"]).toBeUndefined();
    expect(strippedObj["X-Device-Id"]).toBeUndefined();
    expect(strippedObj["Device-ID"]).toBeUndefined();
    expect(strippedObj["Client-Session-Id"]).toBeUndefined();

    const hdrs = new Headers({
      "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
      authorization: "OAuth tok",
      "x-device-id": "dev",
    });
    const strippedHdrs = api.stripAuthHeadersForAnonymousPat(hdrs) as Headers;
    expect(strippedHdrs.get("client-id")).toBe("kimne78kx3ncx6brgo4mv6wki5h1ko");
    expect(strippedHdrs.has("authorization")).toBe(false);
    expect(strippedHdrs.has("x-device-id")).toBe(false);

    const strippedEntries = api.stripAuthHeadersForAnonymousPat([
      ["Client-ID", "kimne78kx3ncx6brgo4mv6wki5h1ko"],
      ["Authorization", "OAuth tok"],
      ["Client-Version", "1.0"],
    ]) as Array<[string, string]>;
    expect(strippedEntries).toEqual([
      ["Client-ID", "kimne78kx3ncx6brgo4mv6wki5h1ko"],
      ["Client-Version", "1.0"],
    ]);

    const singlePat = JSON.stringify({
      operationName: "PlaybackAccessToken",
      variables: { isLive: true, login: "sypherpk", isVod: false, playerType: "site" },
    });
    expect(api.rewritePlaybackAccessTokenBody(singlePat).canStripAuth).toBe(true);

    const mixedBatch = JSON.stringify([
      { operationName: "FollowButton_FollowUser", variables: { input: {} } },
      {
        operationName: "PlaybackAccessToken",
        variables: { isLive: true, login: "sypherpk", isVod: false, playerType: "site" },
      },
    ]);
    const mixedRes = api.rewritePlaybackAccessTokenBody(mixedBatch);
    expect(mixedRes.modified).toBe(true);
    expect(mixedRes.canStripAuth).toBe(false);

    const normalTokenResp = {
      data: {
        streamPlaybackAccessToken: {
          value: JSON.stringify({
            authorization: { forbidden: false },
            private: { allowed_to_view: true },
            geoblock_reason: "",
            chansub: { restricted_bitrates: [] },
          }),
          signature: "sig-ok",
        },
      },
    };
    expect(api.isRestrictedPlaybackAccessTokenResponse(normalTokenResp)).toBe(false);
    expect(api.hasValidPlaybackAccessTokenResponse(normalTokenResp)).toBe(true);

    const subOnlyResp = {
      data: {
        streamPlaybackAccessToken: {
          value: JSON.stringify({
            authorization: { forbidden: true },
            private: { allowed_to_view: true },
            chansub: { restricted_bitrates: ["chunked"] },
          }),
          signature: "sig-sub",
        },
      },
    };
    expect(api.isRestrictedPlaybackAccessTokenResponse(subOnlyResp)).toBe(true);
    expect(api.hasValidPlaybackAccessTokenResponse(subOnlyResp)).toBe(false);

    const geoBlockedResp = {
      data: {
        streamPlaybackAccessToken: {
          value: JSON.stringify({
            private: { allowed_to_view: false },
            geoblock_reason: "geo",
          }),
          signature: "sig-geo",
        },
      },
    };
    expect(api.isRestrictedPlaybackAccessTokenResponse(geoBlockedResp)).toBe(true);
    expect(api.hasValidPlaybackAccessTokenResponse(geoBlockedResp)).toBe(false);
  });

  it("impõe seamless:false entre sessões, inclui android/channel_home_live e cooldown curto de 30s no worker", () => {
    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "sypherpk" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain('"android"');
    expect(prelude).toContain('"channel_home_live"');
    expect(prelude).toContain("{ seamless: false }");
    expect(prelude).toContain("now + 30 * 1000");
    expect(prelude).toContain("decodeErrorTimestamps.length >= 3");
    expect(prelude).not.toContain("{ seamless: sameResolution }");
  });

  it("extrai PAT anônimo em lotes mistos, faz merge seguro na resposta e inclui fallback Usher/telemetria", () => {
    const mixedBatch = JSON.stringify([
      { operationName: "FollowButton_FollowUser", variables: { input: {} } },
      {
        operationName: "PlaybackAccessToken",
        variables: { isLive: true, login: "MrSavage", isVod: false, playerType: "site" },
      },
      {
        operationName: "PlaybackAccessToken",
        variables: { isLive: false, login: "", isVod: true, vodID: "999", playerType: "site" },
      },
    ]);

    const res = api.rewritePlaybackAccessTokenBody(mixedBatch, "channel_home_live");
    expect(res.modified).toBe(true);
    expect(res.canStripAuth).toBe(false);
    expect(res.isBatch).toBe(true);
    expect(res.totalOps).toBe(3);
    expect(res.rewrittenIndices).toEqual([1]);

    const extracted = JSON.parse(res.anonymousPatBody);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].operationName).toBe("PlaybackAccessToken");
    expect(extracted[0].variables.playerType).toBe("channel_home_live");
    expect(extracted[0].variables.login).toBe("MrSavage");

    const origBatchJson = [
      { data: { followUser: { follow: { user: { id: "1" } } } } },
      { data: { streamPlaybackAccessToken: { value: "auth-tok", signature: "auth-sig" } } },
      { data: { videoPlaybackAccessToken: { value: "vod-tok", signature: "vod-sig" } } },
    ];
    const validAnonJson = [
      { data: { streamPlaybackAccessToken: { value: "anon-tok", signature: "anon-sig" } } },
    ];
    const mergedOk = api.mergeAnonymousPatIntoBatchResponse(
      origBatchJson,
      validAnonJson,
      res.rewrittenIndices
    ) as { merged: Array<Record<string, unknown>>; replacedCount: number };
    expect(mergedOk.replacedCount).toBe(1);
    expect(mergedOk.merged[0]).toEqual(origBatchJson[0]);
    expect(mergedOk.merged[1]).toEqual(validAnonJson[0]);
    expect(mergedOk.merged[2]).toEqual(origBatchJson[2]);

    const restrictedAnonJson = [
      {
        data: {
          streamPlaybackAccessToken: {
            value: JSON.stringify({ authorization: { forbidden: true } }),
            signature: "anon-sig",
          },
        },
      },
    ];
    const mergedFallback = api.mergeAnonymousPatIntoBatchResponse(
      origBatchJson,
      restrictedAnonJson,
      res.rewrittenIndices
    ) as { merged: Array<Record<string, unknown>>; replacedCount: number };
    expect(mergedFallback.replacedCount).toBe(0);
    expect(mergedFallback.merged[1]).toEqual(origBatchJson[1]);

    const prelude = api.buildWorkerPrelude(
      "https://static-cdn.jtvnw.net/assets/amazon-ivs-wasmworker.js",
      { initialDisabled: false, initialChannel: "mrsavage" }
    );
    expect(() => new vm.Script(prelude)).not.toThrow();
    expect(prelude).toContain('"ios"');
    expect(prelude).toContain('"tv"');
    expect(prelude).toContain("sanitizeUsherUrl");
    expect(prelude).toContain('credentials: "omit"');
    expect(prelude).toContain("failReasons");
  });

  it("sanitiza Usher v2 para v1 limpa removendo acmb/play_session_id/warp/player_type e valida regra anti-probe DNR", () => {
    const tainted =
      "https://usher.ttvnw.net/api/v2/channel/hls/Tfue.m3u8?acmb=abc123&play_session_id=deadbeef&player_type=site&warp=true&allow_source=true&supported_codecs=av1,h265,h264&p=1111111&sig=S123&token=T456";
    const sanitized = helpers.sanitizeUsherUrl(tainted, { preserveCodecs: true });
    expect(sanitized.channel).toBe("tfue");
    expect(sanitized.strippedKeys).toEqual(
      expect.arrayContaining(["acmb", "play_session_id", "player_type", "warp"])
    );
    const parsedClean = new URL(sanitized.url);
    expect(parsedClean.pathname).toBe("/api/channel/hls/tfue.m3u8");
    expect(parsedClean.searchParams.get("sig")).toBe("S123");
    expect(parsedClean.searchParams.get("token")).toBe("T456");
    expect(parsedClean.searchParams.get("supported_codecs")).toBe("av1,h265,h264");
    expect(parsedClean.searchParams.has("acmb")).toBe(false);
    expect(parsedClean.searchParams.has("play_session_id")).toBe(false);
    expect(parsedClean.searchParams.has("player_type")).toBe(false);
    expect(parsedClean.searchParams.has("warp")).toBe(false);

    const quickfixesPath = path.resolve(
      __dirname,
      "../../extension/rulesets/ruleset_quickfixes.json"
    );
    const quickfixes = JSON.parse(fs.readFileSync(quickfixesPath, "utf8")) as Array<{
      id: number;
      priority: number;
      action: { type: string; redirect?: { extensionPath?: string } };
      condition: { urlFilter?: string; initiatorDomains?: string[] };
    }>;
    const probeRule = quickfixes.find((r) =>
      r.condition?.urlFilter?.includes("TWILIGHT_BLOCKER_PROBE")
    );
    expect(probeRule).toBeDefined();
    expect(probeRule?.priority).toBe(50);
    expect(probeRule?.action.type).toBe("redirect");
    expect(probeRule?.action.redirect?.extensionPath).toBe("/resources/1x1.gif");
    const dnrValidation = validateDnrRuleset(quickfixes as never);
    expect(dnrValidation.valid).toBe(true);
    expect(dnrValidation.errors).toHaveLength(0);
  });
});
