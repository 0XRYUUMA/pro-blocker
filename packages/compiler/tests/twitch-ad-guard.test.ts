import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
        T extends { height: number; bandwidth: number; isAudioOnly: boolean; url: string }
      >(
        variants: T[],
        targetHeight?: number
      ) => T[];
      stripAdSegments: (m3u8Text: string) => string;
      stripAdTagsOnly: (m3u8Text: string) => string;
      syncMediaSequence: (backupText: string, originalText: string) => string;
      buildSafeFallbackPlaylist: (adText: string, lastCleanText: string) => string;
      createSequenceTracker: () => {
        reset: () => void;
        emitBackup: (m3u8Text: string) => string;
        emitSite: (m3u8Text: string) => string;
      };
    };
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
});
