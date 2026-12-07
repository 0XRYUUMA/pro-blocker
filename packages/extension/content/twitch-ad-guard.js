(() => {
  const IS_TEST_MODE = Boolean(globalThis.__PRO_BLOCKER_TEST_MODE__);
  if (!IS_TEST_MODE && window.__proBlockerTwitchGuardInstalled) return;
  if (!IS_TEST_MODE && typeof window !== "undefined") {
    window.__proBlockerTwitchGuardInstalled = true;
  }

  const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
  const ANDROID_CLIENT_ID = "kd1unb4b3q4t58fwlpcbzcbnm76a8fp";
  const DEFAULT_PAT_HASH =
    "0828119ded1c13477966434e15800ff57ddacf13ba1911c129dc2200705b0712";
  const BACKUP_STRATEGIES = [
    { playerType: "channel_home_live", platform: "web", clientId: CLIENT_ID },
    { playerType: "twitch_home", platform: "web", clientId: CLIENT_ID },
    { playerType: "miniplayer", platform: "web", clientId: CLIENT_ID },
    { playerType: "channel_home_live", platform: "android", clientId: ANDROID_CLIENT_ID },
    { playerType: "channel_home_live", platform: "ios", clientId: CLIENT_ID },
    { playerType: "site", platform: "tv", clientId: CLIENT_ID },
    { playerType: "embed", platform: "web", clientId: CLIENT_ID },
    { playerType: "popout", platform: "web", clientId: CLIENT_ID },
    { playerType: "frontpage", platform: "web", clientId: CLIENT_ID },
    { playerType: "autoplay", platform: "web", clientId: CLIENT_ID },
    { playerType: "thunderdome", platform: "web", clientId: CLIENT_ID },
    { playerType: "picture-by-picture", platform: "web", clientId: CLIENT_ID },
    { playerType: "site", platform: "ios", clientId: CLIENT_ID },
    { playerType: "site", platform: "android", clientId: ANDROID_CLIENT_ID },
    { playerType: "embed", platform: "android", clientId: ANDROID_CLIENT_ID },
  ];
  const CHANNEL_NAME = "pro-blocker-twitch-v3";
  const PREVENTIVE_PLAYER_TYPES = ["channel_home_live", "twitch_home", "miniplayer"];
  const LIVE_PAT_OPERATIONS = new Set([
    "PlaybackAccessToken",
    "PlaybackAccessTokenIVS",
    "PrefetchPlaybackAccessToken",
    "PrefetchPlaybackAccessTokenIVS",
    "PlaybackAccessToken_Template",
  ]);
  const NON_REWRITABLE_PLAYER_TYPES = new Set([
    "picture-by-picture",
    "clips",
    ...PREVENTIVE_PLAYER_TYPES,
  ]);
  const ANONYMOUS_STRIPPED_HEADERS = new Set([
    "authorization",
    "client-integrity",
    "x-device-id",
    "device-id",
    "client-session-id",
  ]);

  function stripAuthHeadersForAnonymousPat(rawHeaders) {
    if (typeof Headers !== "undefined" && rawHeaders instanceof Headers) {
      const cloned = new Headers(rawHeaders);
      for (const key of ANONYMOUS_STRIPPED_HEADERS) {
        cloned.delete(key);
      }
      return cloned;
    }
    if (Array.isArray(rawHeaders)) {
      return rawHeaders.filter(
        ([k]) => !ANONYMOUS_STRIPPED_HEADERS.has(String(k).toLowerCase())
      );
    }
    if (rawHeaders && typeof rawHeaders === "object") {
      const cleaned = {};
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (!ANONYMOUS_STRIPPED_HEADERS.has(k.toLowerCase())) {
          cleaned[k] = v;
        }
      }
      return cleaned;
    }
    return {
      "Client-ID": CLIENT_ID,
      "Content-Type": "text/plain;charset=UTF-8",
    };
  }

  function rewritePlaybackAccessTokenBody(rawBody, targetPlayerType = PREVENTIVE_PLAYER_TYPES[0]) {
    if (
      typeof rawBody !== "string" ||
      !targetPlayerType ||
      !rawBody.includes("PlaybackAccessToken")
    ) {
      return {
        modified: false,
        body: rawBody,
        originalPlayerType: "",
        channelLogin: "",
        rewrittenIndices: [],
        canStripAuth: false,
        isBatch: false,
        totalOps: 0,
        anonymousPatBody: "",
      };
    }
    try {
      const parsed = JSON.parse(rawBody);
      const isBatch = Array.isArray(parsed);
      const items = isBatch ? parsed : [parsed];
      const rewrittenIndices = [];
      let originalPlayerType = "";
      let channelLogin = "";

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const vars = item?.variables;
        if (
          LIVE_PAT_OPERATIONS.has(item?.operationName) &&
          typeof vars?.login === "string" &&
          vars.login.length > 0 &&
          !vars?.isVod &&
          vars?.isLive !== false &&
          !(typeof vars?.vodID === "string" && vars.vodID.length > 0) &&
          typeof vars?.playerType === "string" &&
          vars.playerType.length > 0 &&
          !NON_REWRITABLE_PLAYER_TYPES.has(vars.playerType) &&
          vars.playerType !== targetPlayerType
        ) {
          if (!originalPlayerType) {
            originalPlayerType = vars.playerType;
          }
          if (!channelLogin) {
            channelLogin = vars.login.toLowerCase();
          }
          vars.playerType = targetPlayerType;
          rewrittenIndices.push(i);
        }
      }

      if (rewrittenIndices.length === 0) {
        return {
          modified: false,
          body: rawBody,
          originalPlayerType: "",
          channelLogin: "",
          rewrittenIndices: [],
          canStripAuth: false,
          isBatch: Boolean(isBatch),
          totalOps: items.length,
          anonymousPatBody: "",
        };
      }

      const canStripAuth = rewrittenIndices.length === items.length;
      const anonymousPatBody =
        isBatch && !canStripAuth
          ? JSON.stringify(rewrittenIndices.map((idx) => items[idx]))
          : "";

      return {
        modified: true,
        body: JSON.stringify(parsed),
        originalPlayerType,
        channelLogin,
        rewrittenIndices,
        canStripAuth,
        isBatch: Boolean(isBatch),
        totalOps: items.length,
        anonymousPatBody,
      };
    } catch {
      return {
        modified: false,
        body: rawBody,
        originalPlayerType: "",
        channelLogin: "",
        rewrittenIndices: [],
        canStripAuth: false,
        isBatch: false,
        totalOps: 0,
        anonymousPatBody: "",
      };
    }
  }

  function mergeAnonymousPatIntoBatchResponse(originalBatchJson, anonymousPatJson, rewrittenIndices) {
    if (
      !Array.isArray(originalBatchJson) ||
      !Array.isArray(anonymousPatJson) ||
      !Array.isArray(rewrittenIndices) ||
      anonymousPatJson.length !== rewrittenIndices.length
    ) {
      return { merged: originalBatchJson, replacedCount: 0 };
    }
    const merged = [...originalBatchJson];
    let replacedCount = 0;
    for (let k = 0; k < rewrittenIndices.length; k++) {
      const targetIdx = rewrittenIndices[k];
      const anonEntry = anonymousPatJson[k];
      if (
        targetIdx >= 0 &&
        targetIdx < merged.length &&
        hasValidPlaybackAccessTokenResponse(anonEntry)
      ) {
        merged[targetIdx] = anonEntry;
        replacedCount++;
      }
    }
    return { merged, replacedCount };
  }

  function inspectTokenValue(token) {
    if (typeof token?.value !== "string" || !token.value.startsWith("{")) return null;
    try {
      return JSON.parse(token.value);
    } catch {
      return null;
    }
  }

  function isEntryRestricted(entry) {
    const token = entry?.data?.streamPlaybackAccessToken;
    if (!token) return false;
    if (token?.authorization?.isForbidden === true) return true;
    const parsedVal = inspectTokenValue(token);
    if (!parsedVal || typeof parsedVal !== "object") return false;
    if (parsedVal?.authorization?.forbidden === true) return true;
    if (parsedVal?.private?.allowed_to_view === false) return true;
    if (typeof parsedVal?.geoblock_reason === "string" && parsedVal.geoblock_reason.length > 0) {
      return true;
    }
    if (
      Array.isArray(parsedVal?.chansub?.restricted_bitrates) &&
      parsedVal.chansub.restricted_bitrates.length > 0
    ) {
      return true;
    }
    return false;
  }

  function isRestrictedPlaybackAccessTokenResponse(json, rewrittenIndices = [0]) {
    if (!json || typeof json !== "object") return false;
    if (Array.isArray(json)) {
      if (!Array.isArray(rewrittenIndices) || rewrittenIndices.length === 0) return false;
      for (const idx of rewrittenIndices) {
        if (isEntryRestricted(json[idx])) return true;
      }
      return false;
    }
    return isEntryRestricted(json);
  }

  function hasValidPlaybackAccessTokenResponse(json, rewrittenIndices = [0]) {
    if (!json || typeof json !== "object") return false;
    if (isRestrictedPlaybackAccessTokenResponse(json, rewrittenIndices)) return false;
    const hasToken = (entry) => {
      const token = entry?.data?.streamPlaybackAccessToken;
      return (
        typeof token?.value === "string" &&
        token.value.length > 0 &&
        typeof token?.signature === "string" &&
        token.signature.length > 0
      );
    };

    if (Array.isArray(json)) {
      if (!Array.isArray(rewrittenIndices) || rewrittenIndices.length === 0) return false;
      for (const idx of rewrittenIndices) {
        if (!hasToken(json[idx])) return false;
      }
      return true;
    }

    return Boolean(hasToken(json));
  }

  function createHlsHelpers() {
    function normalizePlaylistUrl(rawUrl) {
      if (typeof rawUrl !== "string" || !rawUrl) return "";
      try {
        const u = new URL(rawUrl);
        return u.origin + u.pathname;
      } catch {
        return rawUrl.split("?")[0];
      }
    }

    function hasAdMarkers(m3u8Text) {
      if (typeof m3u8Text !== "string" || !m3u8Text) return false;
      if (
        m3u8Text.includes("stitched-ad") ||
        m3u8Text.includes("twitch-stitched-ad") ||
        m3u8Text.includes("twitch-maf-ad") ||
        m3u8Text.includes("twitch-ad-quartz") ||
        m3u8Text.includes("X-TV-TWITCH-AD") ||
        m3u8Text.includes("EXT-X-CUE-OUT") ||
        /CLASS="[^"]*stitched[^"]*"/i.test(m3u8Text)
      ) {
        return true;
      }
      return /^#EXTINF:[^\r\n]*(?:Amazon|stitched|ADVERTISEMENT|MIDROLL|PREROLL)/im.test(
        m3u8Text
      );
    }

    function parseMasterPlaylist(masterText) {
      if (typeof masterText !== "string" || !masterText) return [];
      const lines = masterText.split(/\r?\n/);
      const variants = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;

        const attrs = line.slice("#EXT-X-STREAM-INF:".length);
        let url = "";
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j].trim();
          if (!next) continue;
          if (!next.startsWith("#")) {
            url = next;
            i = j;
            break;
          }
        }
        if (!url) continue;

        const bwMatch = /BANDWIDTH=(\d+)/i.exec(attrs);
        const resMatch = /RESOLUTION=(\d+)x(\d+)/i.exec(attrs);
        const videoMatch = /VIDEO="([^"]+)"/i.exec(attrs);
        const nameMatch = /NAME="([^"]+)"/i.exec(attrs);
        const codecsMatch = /CODECS="([^"]+)"/i.exec(attrs);

        const bandwidth = bwMatch ? Number.parseInt(bwMatch[1], 10) : 0;
        const resolution = resMatch ? `${resMatch[1]}x${resMatch[2]}` : "";
        const height = resMatch ? Number.parseInt(resMatch[2], 10) : 0;
        const name = (videoMatch?.[1] || nameMatch?.[1] || "").trim();
        const codecs = (codecsMatch?.[1] || "").trim();

        const lowerName = name.toLowerCase();
        const hasVideoCodec = /(?:avc1|hev1|hvc1|av01|vp0?9)/i.test(codecs);
        const isAudioOnly =
          lowerName === "audio_only" ||
          lowerName === "audio only" ||
          (!resolution && !hasVideoCodec && /mp4a/i.test(codecs));

        variants.push({
          url,
          name,
          resolution,
          height,
          bandwidth,
          codecs,
          isAudioOnly,
        });
      }

      return variants;
    }

    function getVideoCodecFamily(codecs) {
      if (typeof codecs !== "string" || !codecs) return "";
      if (/(?:hev1|hvc1|h265|hevc)/i.test(codecs)) return "hevc";
      if (/(?:av01|av1)/i.test(codecs)) return "av1";
      if (/(?:vp0?9|vp9)/i.test(codecs)) return "vp9";
      if (/(?:avc1|avc3|h264)/i.test(codecs)) return "avc";
      return "";
    }

    function hasMediaSegments(m3u8Text) {
      return typeof m3u8Text === "string" && /^#EXTINF:/m.test(m3u8Text);
    }

    function getPlaylistContainerType(m3u8Text) {
      if (typeof m3u8Text !== "string" || !m3u8Text) return "";
      if (/^#EXT-X-MAP:/im.test(m3u8Text)) return "fmp4";
      const lines = m3u8Text.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const pathOnly = line.split("?")[0].split("#")[0];
        if (/\.(?:m4s|mp4|cmfv|cmfa|m4a)$/i.test(pathOnly)) {
          return "fmp4";
        }
        if (/\.ts$/i.test(pathOnly)) {
          return "ts";
        }
      }
      return hasMediaSegments(m3u8Text) ? "ts" : "";
    }

    function isPlaylistCompatible(backupText, originalText) {
      if (!hasMediaSegments(backupText)) return false;
      if (hasMediaSegments(originalText)) {
        const backupContainer = getPlaylistContainerType(backupText);
        const origContainer = getPlaylistContainerType(originalText);
        if (backupContainer && origContainer && backupContainer !== origContainer) {
          return false;
        }
      }
      return true;
    }

    function resolvePlaylistUrls(m3u8Text, basePlaylistUrl) {
      if (typeof m3u8Text !== "string" || !m3u8Text || !basePlaylistUrl) {
        return m3u8Text || "";
      }
      const resolveUri = (uri) => {
        if (!uri || /^https?:\/\//i.test(uri)) return uri;
        try {
          return new URL(uri, basePlaylistUrl).href;
        } catch {
          return uri;
        }
      };
      return m3u8Text
        .split(/\r?\n/)
        .map((rawLine) => {
          const trimmed = rawLine.trim();
          if (!trimmed) return rawLine;
          if (trimmed.startsWith("#EXT-X-MAP:")) {
            return rawLine.replace(/URI="([^"]+)"/i, (_m, uri) => `URI="${resolveUri(uri)}"`);
          }
          if (!trimmed.startsWith("#")) {
            return resolveUri(trimmed);
          }
          return rawLine;
        })
        .join("\n");
    }

    function selectBestVariants(variants, targetHeight = 0, options = {}) {
      if (!Array.isArray(variants) || variants.length === 0) return [];
      const wantAudioOnly = Boolean(options?.isAudioOnly);
      let pool = wantAudioOnly
        ? variants.filter((v) => v && v.isAudioOnly && v.url)
        : variants.filter((v) => v && !v.isAudioOnly && v.url);
      if (pool.length === 0) return [];

      if (!wantAudioOnly) {
        const targetCodecFamily =
          options?.targetCodecFamily || getVideoCodecFamily(options?.targetCodecs || "");
        if (targetCodecFamily) {
          const matchingCodec = pool.filter(
            (v) => getVideoCodecFamily(v.codecs) === targetCodecFamily
          );
          if (matchingCodec.length > 0) {
            pool = matchingCodec;
          } else if (options?.strictCodec) {
            const anySpecifiesCodec = pool.some((v) => Boolean(getVideoCodecFamily(v.codecs)));
            if (anySpecifiesCodec) {
              return [];
            }
          }
        }
      }

      const sorted = [...pool];
      if (targetHeight > 0) {
        sorted.sort((a, b) => {
          const diffA = Math.abs((a.height || 0) - targetHeight);
          const diffB = Math.abs((b.height || 0) - targetHeight);
          if (diffA !== diffB) return diffA - diffB;
          if ((b.height || 0) !== (a.height || 0)) {
            return (b.height || 0) - (a.height || 0);
          }
          return (b.bandwidth || 0) - (a.bandwidth || 0);
        });
      } else {
        sorted.sort((a, b) => {
          if ((b.height || 0) !== (a.height || 0)) {
            return (b.height || 0) - (a.height || 0);
          }
          return (b.bandwidth || 0) - (a.bandwidth || 0);
        });
      }
      return sorted;
    }

    function stripAdSegments(m3u8Text) {
      if (typeof m3u8Text !== "string" || !m3u8Text) return "";
      const lines = m3u8Text.split(/\r?\n/);
      const output = [];
      let pendingSegmentTags = [];
      let pendingIsAd = false;
      let pendingDiscontinuity = false;
      let pendingMapLine = "";
      let seenKeptSegment = false;
      let removedLeadingSegments = 0;
      let removedLeadingDiscontinuities = 0;

      const isAdDaterange = (line) =>
        /(?:stitched|X-TV-TWITCH-AD|twitch-stitched-ad|twitch-maf-ad|twitch-ad-quartz|ADVERTISEMENT|MIDROLL|PREROLL)/i.test(
          line
        );
      const isAdExtInf = (line) =>
        /^#EXTINF:[^\r\n]*(?:Amazon|stitched|ADVERTISEMENT|MIDROLL|PREROLL)/i.test(line);
      const isAdSegmentUrl = (line) =>
        /(?:stitched-ad|twitch-stitched-ad|doubleclick\.net|amazon-adsystem)/i.test(line);

      for (const rawLine of lines) {
        const line = rawLine.trim();

        if (line.startsWith("#EXT-X-TWITCH-PREFETCH:")) {
          continue;
        }
        if (line.startsWith("#EXT-X-DATERANGE:") && isAdDaterange(line)) {
          continue;
        }
        if (
          line.startsWith("#EXT-X-CUE-OUT") ||
          line.startsWith("#EXT-X-CUE-IN")
        ) {
          continue;
        }

        if (line === "#EXT-X-DISCONTINUITY") {
          pendingDiscontinuity = true;
          continue;
        }

        if (line.startsWith("#EXT-X-MAP:")) {
          pendingMapLine = rawLine;
          continue;
        }

        if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:") || line.startsWith("#EXT-X-KEY:")) {
          pendingSegmentTags.push(rawLine);
          continue;
        }

        if (line.startsWith("#EXTINF:")) {
          if (isAdExtInf(line)) {
            pendingIsAd = true;
          }
          pendingSegmentTags.push(rawLine);
          continue;
        }

        if (pendingSegmentTags.length > 0 && line && !line.startsWith("#")) {
          if (!pendingIsAd && !isAdSegmentUrl(line)) {
            if (pendingDiscontinuity) {
              if (!seenKeptSegment && removedLeadingSegments > 0) {
                removedLeadingDiscontinuities++;
              } else if (output[output.length - 1]?.trim() !== "#EXT-X-DISCONTINUITY") {
                output.push("#EXT-X-DISCONTINUITY");
              }
            }
            if (pendingMapLine) {
              output.push(pendingMapLine);
              pendingMapLine = "";
            }
            output.push(...pendingSegmentTags, rawLine);
            seenKeptSegment = true;
          } else {
            if (!seenKeptSegment) {
              removedLeadingSegments++;
              if (pendingDiscontinuity) {
                removedLeadingDiscontinuities++;
              }
            }
            pendingMapLine = "";
          }
          pendingSegmentTags = [];
          pendingIsAd = false;
          pendingDiscontinuity = false;
          continue;
        }

        if (pendingSegmentTags.length > 0 && line.startsWith("#")) {
          if (!pendingIsAd) {
            output.push(...pendingSegmentTags);
          }
          pendingSegmentTags = [];
          pendingIsAd = false;
        }

        output.push(rawLine);
      }

      if (pendingSegmentTags.length > 0 && !pendingIsAd) {
        output.push(...pendingSegmentTags);
      }

      let result = output.join("\n");
      if (removedLeadingSegments > 0) {
        result = result.replace(/#EXT-X-MEDIA-SEQUENCE:(\d+)/, (_m, n) => {
          return "#EXT-X-MEDIA-SEQUENCE:" + (Number.parseInt(n, 10) + removedLeadingSegments);
        });
      }
      if (removedLeadingDiscontinuities > 0) {
        if (/#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/.test(result)) {
          result = result.replace(/#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/, (_m, d) => {
            return (
              "#EXT-X-DISCONTINUITY-SEQUENCE:" +
              (Number.parseInt(d, 10) + removedLeadingDiscontinuities)
            );
          });
        } else if (/#EXT-X-MEDIA-SEQUENCE:\d+/.test(result)) {
          result = result.replace(
            /(#EXT-X-MEDIA-SEQUENCE:\d+)/,
            "$1\n#EXT-X-DISCONTINUITY-SEQUENCE:" + removedLeadingDiscontinuities
          );
        }
      }

      return result;
    }

    function stripAdTagsOnly(m3u8Text) {
      if (typeof m3u8Text !== "string" || !m3u8Text) return "";
      const isAdDaterange = (line) =>
        /(?:stitched|X-TV-TWITCH-AD|twitch-stitched-ad|twitch-maf-ad|twitch-ad-quartz|ADVERTISEMENT|MIDROLL|PREROLL)/i.test(
          line
        );
      return m3u8Text
        .split(/\r?\n/)
        .filter((rawLine) => {
          const line = rawLine.trim();
          if (line.startsWith("#EXT-X-TWITCH-PREFETCH:")) return false;
          if (line.startsWith("#EXT-X-DATERANGE:") && isAdDaterange(line)) return false;
          if (line.startsWith("#EXT-X-CUE-OUT") || line.startsWith("#EXT-X-CUE-IN")) {
            return false;
          }
          return true;
        })
        .join("\n");
    }

    function syncMediaSequence(backupText, originalText) {
      if (typeof backupText !== "string") return "";
      let cleaned = stripAdSegments(backupText);
      const origMatch = /#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(originalText || "");
      if (!origMatch) return cleaned;
      const origSeq = Number.parseInt(origMatch[1], 10);
      const backupMatch = /#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(cleaned);
      if (backupMatch) {
        const backupSeq = Number.parseInt(backupMatch[1], 10);
        // Never rewind a live sequence back to 0 (e.g., during Twitch prerolls)
        if (Number.isFinite(origSeq) && Number.isFinite(backupSeq) && origSeq > backupSeq) {
          cleaned = cleaned.replace(
            /#EXT-X-MEDIA-SEQUENCE:\d+/,
            "#EXT-X-MEDIA-SEQUENCE:" + origSeq
          );
        }
      }
      return cleaned;
    }

    function buildSafeFallbackPlaylist(adText, lastCleanText) {
      const stripped = stripAdSegments(adText);
      if (hasMediaSegments(stripped)) {
        return stripped;
      }
      if (lastCleanText && hasMediaSegments(lastCleanText)) {
        return syncMediaSequence(lastCleanText, adText);
      }
      // Never return a 0-segment playlist — IVS treats 0 segments as stream offline
      return stripAdTagsOnly(adText);
    }

    function createSequenceTracker() {
      let lastSource = "";
      let lastBackupId = "";
      let lastEmittedSeq = -1;
      let lastEmittedEndSeq = -1;
      let maxDiscontinuitySeq = 0;
      let siteSeqOffset = 0;
      let backupSeqOffset = 0;
      let siteDiscOffset = 0;
      let backupDiscOffset = 0;
      let needsSiteRealign = false;
      let needsBackupRealign = false;
      const pdtToSeq = new Map();
      const pdtMsList = [];
      let syntheticDiscSeqs = [];
      let pendingTransitionDisc = false;

      function reset() {
        lastSource = "";
        lastBackupId = "";
        lastEmittedSeq = -1;
        lastEmittedEndSeq = -1;
        maxDiscontinuitySeq = 0;
        siteSeqOffset = 0;
        backupSeqOffset = 0;
        siteDiscOffset = 0;
        backupDiscOffset = 0;
        needsSiteRealign = false;
        needsBackupRealign = false;
        pdtToSeq.clear();
        pdtMsList.length = 0;
        syntheticDiscSeqs = [];
        pendingTransitionDisc = false;
      }

      function parseSeqInfo(m3u8Text) {
        const seqMatch = /#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(m3u8Text || "");
        const liveMatch = /#EXT-X-TWITCH-LIVE-SEQUENCE:(\d+)/.exec(m3u8Text || "");
        const discMatch = /#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/.exec(m3u8Text || "");
        const mediaSeq = seqMatch ? Number.parseInt(seqMatch[1], 10) : -1;
        const liveSeq = liveMatch ? Number.parseInt(liveMatch[1], 10) : -1;
        const discSeq = discMatch ? Number.parseInt(discMatch[1], 10) : 0;

        const lines = (m3u8Text || "").split(/\r?\n/);
        const segPdts = [];
        let pendingPdt = "";
        let segIdx = 0;
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) {
            pendingPdt = line.slice("#EXT-X-PROGRAM-DATE-TIME:".length).trim();
          } else if (line.startsWith("#EXTINF:")) {
            if (pendingPdt) {
              segPdts.push({ pdt: pendingPdt, idx: segIdx });
              pendingPdt = "";
            }
            segIdx++;
          }
        }
        return { mediaSeq, liveSeq, discSeq, segPdts, segCount: segIdx };
      }

      function recordPdts(baseSeq, segPdts) {
        if (baseSeq < 0) return;
        for (const item of segPdts) {
          const seq = baseSeq + item.idx;
          pdtToSeq.set(item.pdt, seq);
          const ms = Date.parse(item.pdt);
          if (Number.isFinite(ms)) {
            pdtMsList.push({ ms, seq });
          }
        }
        if (pdtToSeq.size > 160) {
          const excess = pdtToSeq.size - 120;
          let removed = 0;
          for (const key of pdtToSeq.keys()) {
            pdtToSeq.delete(key);
            removed++;
            if (removed >= excess) break;
          }
        }
        if (pdtMsList.length > 160) {
          pdtMsList.splice(0, pdtMsList.length - 120);
        }
      }

      function findMatchingBaseSeq(segPdts) {
        for (const item of segPdts) {
          if (pdtToSeq.has(item.pdt)) {
            return pdtToSeq.get(item.pdt) - item.idx;
          }
        }
        if (pdtMsList.length > 0) {
          for (const item of segPdts) {
            const ms = Date.parse(item.pdt);
            if (!Number.isFinite(ms)) continue;
            let bestDiff = 801;
            let bestSeq = null;
            for (const entry of pdtMsList) {
              const diff = Math.abs(entry.ms - ms);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestSeq = entry.seq;
              }
            }
            if (bestSeq !== null) {
              return bestSeq - item.idx;
            }
          }
        }
        return null;
      }

      function injectDiscontinuityAtIndices(m3u8Text, targetIndicesSet) {
        if (!targetIndicesSet || targetIndicesSet.size === 0) return m3u8Text;
        const lines = m3u8Text.split(/\r?\n/);
        const out = [];
        let currentSegIdx = 0;
        let injectedForCurrentSeg = false;
        let activeMapLine = "";

        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (
            trimmed.startsWith("#EXT-X-MAP:") ||
            trimmed.startsWith("#EXT-X-PROGRAM-DATE-TIME:") ||
            trimmed.startsWith("#EXT-X-KEY:") ||
            trimmed.startsWith("#EXTINF:")
          ) {
            if (targetIndicesSet.has(currentSegIdx) && !injectedForCurrentSeg) {
              let lastNonEmpty = "";
              for (let k = out.length - 1; k >= 0; k--) {
                if (out[k].trim()) {
                  lastNonEmpty = out[k].trim();
                  break;
                }
              }
              if (lastNonEmpty !== "#EXT-X-DISCONTINUITY") {
                out.push("#EXT-X-DISCONTINUITY");
                if (activeMapLine && !trimmed.startsWith("#EXT-X-MAP:")) {
                  out.push(activeMapLine);
                }
              }
              injectedForCurrentSeg = true;
            }
          }
          if (trimmed.startsWith("#EXT-X-MAP:")) {
            activeMapLine = rawLine;
          }
          out.push(rawLine);
          if (trimmed && !trimmed.startsWith("#")) {
            currentSegIdx++;
            injectedForCurrentSeg = false;
          }
        }
        return out.join("\n");
      }

      function applySeqAndDisc(m3u8Text, targetSeq, rawDiscSeq, segCount) {
        let out = m3u8Text;
        if (targetSeq >= 0 && /#EXT-X-MEDIA-SEQUENCE:\d+/.test(out)) {
          out = out.replace(
            /#EXT-X-MEDIA-SEQUENCE:\d+/,
            "#EXT-X-MEDIA-SEQUENCE:" + targetSeq
          );
        }

        let newlyConsumed = 0;
        const remainingSynthetic = [];
        const indicesToInject = new Set();

        for (const seq of syntheticDiscSeqs) {
          if (targetSeq >= 0 && seq < targetSeq) {
            newlyConsumed++;
          } else {
            remainingSynthetic.push(seq);
            if (targetSeq >= 0 && seq >= targetSeq && seq < targetSeq + segCount) {
              indicesToInject.add(seq - targetSeq);
            }
          }
        }
        syntheticDiscSeqs = remainingSynthetic;

        if (indicesToInject.size > 0) {
          out = injectDiscontinuityAtIndices(out, indicesToInject);
        }

        const effectiveDisc = Math.max(rawDiscSeq, maxDiscontinuitySeq + newlyConsumed);
        maxDiscontinuitySeq = effectiveDisc;
        if (/#EXT-X-DISCONTINUITY-SEQUENCE:\d+/.test(out)) {
          out = out.replace(
            /#EXT-X-DISCONTINUITY-SEQUENCE:\d+/,
            "#EXT-X-DISCONTINUITY-SEQUENCE:" + effectiveDisc
          );
        } else if (effectiveDisc > 0 && /#EXT-X-MEDIA-SEQUENCE:\d+/.test(out)) {
          out = out.replace(
            /(#EXT-X-MEDIA-SEQUENCE:\d+)/,
            "$1\n#EXT-X-DISCONTINUITY-SEQUENCE:" + effectiveDisc
          );
        }
        return out;
      }

      function emitBackup(m3u8Text, backupId = "backup", options = {}) {
        const info = parseSeqInfo(m3u8Text);
        if (info.mediaSeq < 0) return m3u8Text;

        const isTransition =
          lastSource !== "" &&
          (lastSource !== "backup" || (backupId && lastBackupId && backupId !== lastBackupId));

        let matchedPdtOnTransition = false;
        if (lastSource === "") {
          backupSeqOffset = 0;
          backupDiscOffset = 0;
        } else if (isTransition || needsBackupRealign) {
          const matchedBase = findMatchingBaseSeq(info.segPdts);
          if (matchedBase !== null && matchedBase >= lastEmittedSeq) {
            backupSeqOffset = matchedBase - info.mediaSeq;
            matchedPdtOnTransition = true;
          } else if (info.mediaSeq >= lastEmittedSeq && info.mediaSeq - lastEmittedSeq <= 30) {
            backupSeqOffset = 0;
            if (matchedBase !== null) {
              matchedPdtOnTransition = true;
            }
          } else {
            const anchor = lastEmittedEndSeq > lastEmittedSeq ? lastEmittedEndSeq : lastEmittedSeq;
            backupSeqOffset = anchor - info.mediaSeq;
          }
          if (isTransition) {
            backupDiscOffset =
              options?.seamless && matchedPdtOnTransition ? maxDiscontinuitySeq - info.discSeq : 0;
          }
          needsBackupRealign = false;
        }

        const adjustedRawDisc = Math.max(0, info.discSeq + backupDiscOffset);

        let emittedSeq = info.mediaSeq + backupSeqOffset;
        if (lastEmittedSeq >= 0 && emittedSeq < lastEmittedSeq) {
          backupSeqOffset += lastEmittedSeq - emittedSeq;
          emittedSeq = lastEmittedSeq;
        }

        if (options?.seamless && matchedPdtOnTransition) {
          pendingTransitionDisc = false;
        } else {
          if (isTransition && adjustedRawDisc > maxDiscontinuitySeq) {
            pendingTransitionDisc = false;
          }
          const needTransitionDisc =
            (isTransition || pendingTransitionDisc) &&
            adjustedRawDisc <= maxDiscontinuitySeq &&
            info.segCount > 0;
          if (needTransitionDisc) {
            const firstNewSeq = Math.max(
              emittedSeq,
              lastEmittedEndSeq >= 0 ? lastEmittedEndSeq : emittedSeq
            );
            if (firstNewSeq < emittedSeq + info.segCount) {
              if (!syntheticDiscSeqs.includes(firstNewSeq)) {
                syntheticDiscSeqs.push(firstNewSeq);
              }
              pendingTransitionDisc = false;
            } else {
              pendingTransitionDisc = true;
            }
          }
        }

        lastEmittedSeq = Math.max(lastEmittedSeq, emittedSeq);
        lastEmittedEndSeq = Math.max(lastEmittedEndSeq, emittedSeq + info.segCount);
        recordPdts(emittedSeq, info.segPdts);
        lastSource = "backup";
        lastBackupId = backupId || lastBackupId;
        needsSiteRealign = true;
        return applySeqAndDisc(m3u8Text, emittedSeq, adjustedRawDisc, info.segCount);
      }

      function emitSite(m3u8Text, options = {}) {
        const info = parseSeqInfo(m3u8Text);
        if (info.mediaSeq < 0) return m3u8Text;

        const isTransition = lastSource === "backup";

        let matchedPdtOnTransition = false;
        if (needsSiteRealign) {
          const matchedBase = findMatchingBaseSeq(info.segPdts);
          if (matchedBase !== null && matchedBase >= info.mediaSeq) {
            siteSeqOffset = matchedBase - info.mediaSeq;
            matchedPdtOnTransition = true;
          } else if (info.liveSeq > info.mediaSeq) {
            siteSeqOffset = info.liveSeq - info.mediaSeq;
          } else if (lastEmittedSeq > info.mediaSeq) {
            siteSeqOffset = lastEmittedSeq - info.mediaSeq;
          } else {
            siteSeqOffset = 0;
          }
          if (isTransition) {
            siteDiscOffset =
              options?.seamless && matchedPdtOnTransition ? maxDiscontinuitySeq - info.discSeq : 0;
          }
          needsSiteRealign = false;
        }

        const adjustedRawDisc = Math.max(0, info.discSeq + siteDiscOffset);

        let emittedSeq = info.mediaSeq + siteSeqOffset;
        if (lastEmittedSeq >= 0 && emittedSeq < lastEmittedSeq) {
          siteSeqOffset += lastEmittedSeq - emittedSeq;
          emittedSeq = lastEmittedSeq;
        }

        if (options?.seamless && matchedPdtOnTransition) {
          pendingTransitionDisc = false;
        } else {
          if (isTransition && adjustedRawDisc > maxDiscontinuitySeq) {
            pendingTransitionDisc = false;
          }
          const needTransitionDisc =
            (isTransition || pendingTransitionDisc) &&
            adjustedRawDisc <= maxDiscontinuitySeq &&
            info.segCount > 0;
          if (needTransitionDisc) {
            const firstNewSeq = Math.max(
              emittedSeq,
              lastEmittedEndSeq >= 0 ? lastEmittedEndSeq : emittedSeq
            );
            if (firstNewSeq < emittedSeq + info.segCount) {
              if (!syntheticDiscSeqs.includes(firstNewSeq)) {
                syntheticDiscSeqs.push(firstNewSeq);
              }
              pendingTransitionDisc = false;
            } else {
              pendingTransitionDisc = true;
            }
          }
        }

        lastEmittedSeq = Math.max(lastEmittedSeq, emittedSeq);
        lastEmittedEndSeq = Math.max(lastEmittedEndSeq, emittedSeq + info.segCount);
        recordPdts(emittedSeq, info.segPdts);
        lastSource = "site";
        needsBackupRealign = true;
        return applySeqAndDisc(m3u8Text, emittedSeq, adjustedRawDisc, info.segCount);
      }

      return { reset, emitBackup, emitSite };
    }

    function sanitizeUsherUrl(rawUrl, overrides = {}) {
      if (typeof rawUrl !== "string" || !rawUrl) {
        return { url: rawUrl || "", channel: "", strippedKeys: [] };
      }
      const SAFE_USHER_PARAMS = new Set([
        "allow_source",
        "fast_bread",
        "player_backend",
        "playlist_include_framerate",
        "reassignments_supported",
        "cdm",
        "transcode_mode",
        "p",
        "allow_audio_only",
        "supported_codecs",
        "sig",
        "token",
      ]);

      try {
        const u = new URL(rawUrl, "https://usher.ttvnw.net");
        const match = /\/api\/(?:v2\/)?channel\/hls\/([^/?.]+)\.m3u8/i.exec(u.pathname);
        if (!match) {
          return { url: rawUrl, channel: "", strippedKeys: [] };
        }
        const channel = match[1].toLowerCase();
        const sig = overrides.signature || u.searchParams.get("sig") || "";
        const tok = overrides.token || u.searchParams.get("token") || "";
        if (!sig || !tok) {
          return { url: rawUrl, channel, strippedKeys: [] };
        }

        const strippedSet = new Set();
        for (const key of u.searchParams.keys()) {
          if (!SAFE_USHER_PARAMS.has(key)) {
            strippedSet.add(key);
          }
        }

        const clean = new URL(
          "https://usher.ttvnw.net/api/channel/hls/" + encodeURIComponent(channel) + ".m3u8"
        );
        clean.searchParams.set("allow_source", "true");
        clean.searchParams.set("fast_bread", "true");
        clean.searchParams.set("player_backend", "mediaplayer");
        clean.searchParams.set("playlist_include_framerate", "true");
        clean.searchParams.set("reassignments_supported", "true");
        clean.searchParams.set("cdm", "wv");
        clean.searchParams.set("transcode_mode", "cbr_v1");
        clean.searchParams.set("p", String(Math.floor(1000000 + Math.random() * 9000000)));
        if (overrides.isAudioOnly || u.searchParams.get("allow_audio_only") === "true") {
          clean.searchParams.set("allow_audio_only", "true");
        }
        const codecsVal = overrides.codecsParam
          ? overrides.codecsParam
          : overrides.preserveCodecs
            ? u.searchParams.get("supported_codecs") || ""
            : "";
        if (codecsVal) {
          clean.searchParams.set("supported_codecs", codecsVal);
        }
        clean.searchParams.set("sig", sig);
        clean.searchParams.set("token", tok);

        return {
          url: clean.href,
          channel,
          strippedKeys: [...strippedSet],
        };
      } catch {
        return { url: rawUrl, channel: "", strippedKeys: [] };
      }
    }

    function buildBackupUsherUrl(channel, token, options = {}) {
      const pRand = String(Math.floor(1000000 + Math.random() * 9000000));
      const isAudioOnly = Boolean(options?.isAudioOnly);
      const codecsParam = options?.codecsParam || "";

      return (
        "https://usher.ttvnw.net/api/channel/hls/" +
        encodeURIComponent(channel) +
        ".m3u8?allow_source=true&fast_bread=true&player_backend=mediaplayer&playlist_include_framerate=true&reassignments_supported=true&cdm=wv&transcode_mode=cbr_v1&p=" +
        pRand +
        (isAudioOnly ? "&allow_audio_only=true" : "") +
        (codecsParam ? "&supported_codecs=" + encodeURIComponent(codecsParam) : "") +
        "&sig=" +
        encodeURIComponent(token.signature) +
        "&token=" +
        encodeURIComponent(token.value)
      );
    }

    return {
      normalizePlaylistUrl,
      hasAdMarkers,
      hasMediaSegments,
      getVideoCodecFamily,
      getPlaylistContainerType,
      isPlaylistCompatible,
      resolvePlaylistUrls,
      parseMasterPlaylist,
      selectBestVariants,
      stripAdSegments,
      stripAdTagsOnly,
      syncMediaSequence,
      buildSafeFallbackPlaylist,
      sanitizeUsherUrl,
      buildBackupUsherUrl,
      createSequenceTracker,
    };
  }

  function buildWorkerPrelude(baseUrl, options = {}) {
    const initialDisabled = Boolean(options.initialDisabled);
    const initialHeaders = options.gqlHeaders || { "client-id": CLIENT_ID };
    const initialPatHash = options.patSha256Hash || DEFAULT_PAT_HASH;
    const initialChannel =
      typeof options.initialChannel === "string"
        ? options.initialChannel.toLowerCase()
        : "";

    return `
      (() => {
        const BASE_URL = ${JSON.stringify(baseUrl || "")};
        const CHANNEL_NAME = ${JSON.stringify(CHANNEL_NAME)};
        const CLIENT_ID = ${JSON.stringify(CLIENT_ID)};
        const BACKUP_STRATEGIES = ${JSON.stringify(BACKUP_STRATEGIES)};
        const nativeFetch = self.fetch.bind(self);
        const bc = new BroadcastChannel(CHANNEL_NAME);

        const {
          normalizePlaylistUrl,
          hasAdMarkers,
          hasMediaSegments,
          getVideoCodecFamily,
          getPlaylistContainerType,
          isPlaylistCompatible,
          resolvePlaylistUrls,
          parseMasterPlaylist,
          selectBestVariants,
          stripAdTagsOnly,
          buildSafeFallbackPlaylist,
          sanitizeUsherUrl,
          buildBackupUsherUrl,
          createSequenceTracker,
        } = (${createHlsHelpers.toString()})();

        let guardDisabled = ${JSON.stringify(initialDisabled)};
        let gqlHeaders = ${JSON.stringify(initialHeaders)};
        let patSha256Hash = ${JSON.stringify(initialPatHash)};
        let currentChannel = ${JSON.stringify(initialChannel)};
        let capturedSupportedCodecs = "";
        let capturedUsherUrl = "";
        let activePreventivePlayerType = "";
        let activePreventiveChannel = "";
        let wasAdActive = false;
        let lastActiveStrategyKey = "";
        let preferredStrategyKey = "";
        let noBackupUntil = 0;
        let decodeErrorTimestamps = [];
        let safeFallbackUntil = 0;

        const masterVariantMap = new Map();
        const variantTrackers = new Map();
        const backupCacheByVariant = new Map();
        const lastCleanByVariant = new Map();
        const pendingBackupByVariant = new Map();
        const lastBackupSeamlessByVariant = new Map();
        const failedStrategies = new Map();

        function getVariantTracker(variantKey) {
          let tracker = variantTrackers.get(variantKey);
          if (!tracker) {
            tracker = createSequenceTracker();
            variantTrackers.set(variantKey, tracker);
          }
          return tracker;
        }

        function resetSessionState(clearBreaker = false, clearMaster = true) {
          backupCacheByVariant.clear();
          lastCleanByVariant.clear();
          pendingBackupByVariant.clear();
          lastBackupSeamlessByVariant.clear();
          variantTrackers.clear();
          if (clearMaster) {
            masterVariantMap.clear();
            capturedUsherUrl = "";
          }
          wasAdActive = false;
          lastActiveStrategyKey = "";
          noBackupUntil = 0;
          if (clearBreaker) {
            preferredStrategyKey = "";
            failedStrategies.clear();
            decodeErrorTimestamps = [];
            safeFallbackUntil = 0;
            if (!activePreventiveChannel || activePreventiveChannel !== currentChannel) {
              activePreventivePlayerType = "";
              activePreventiveChannel = "";
            }
          }
        }

        bc.addEventListener("message", (ev) => {
          const data = ev.data;
          if (!data) return;
          if (data.type === "GQL_HEADERS" && data.headers) {
            gqlHeaders = { ...gqlHeaders, ...data.headers };
          } else if (data.type === "GQL_META" && data.sha256Hash) {
            patSha256Hash = data.sha256Hash;
          } else if (data.type === "PREVENTIVE_TYPE" && typeof data.playerType === "string") {
            activePreventivePlayerType = data.playerType;
            activePreventiveChannel =
              typeof data.channel === "string" ? data.channel.toLowerCase() : "";
          } else if (data.type === "GUARD_CONFIG") {
            guardDisabled = Boolean(data.disabled);
            if (!currentChannel && typeof data.channel === "string" && data.channel) {
              currentChannel = data.channel.toLowerCase();
            }
            if (guardDisabled && wasAdActive) {
              wasAdActive = false;
              bc.postMessage({ type: "AD_STATE", active: false });
            }
          } else if (data.type === "CHANNEL_CHANGE") {
            const nextCh = typeof data.channel === "string" ? data.channel.toLowerCase() : "";
            if (nextCh && nextCh === currentChannel) {
              return;
            }
            currentChannel = nextCh;
            resetSessionState(true, true);
          } else if (data.type === "DECODE_ERROR") {
            const now = Date.now();
            if (lastActiveStrategyKey) {
              failedStrategies.set(lastActiveStrategyKey, now + 30 * 1000);
              bc.postMessage({
                type: "DEBUG",
                msg:
                  "Erro de decodificação detectado (" +
                  (data.reason || "3000") +
                  "); isolando estratégia " +
                  lastActiveStrategyKey,
              });
            }
            decodeErrorTimestamps = decodeErrorTimestamps.filter((ts) => now - ts < 60000);
            decodeErrorTimestamps.push(now);
            if (decodeErrorTimestamps.length >= 3) {
              safeFallbackUntil = now + 30000;
            }
            resetSessionState(false, false);
          }
        });
        bc.postMessage({ type: "REQUEST_CONFIG" });
        bc.postMessage({ type: "DEBUG", msg: "Worker HLS v3 interceptado com sucesso." });

        function resolveRelative(input) {
          if (!BASE_URL) return input;
          if (typeof input === "string" && !/^(https?:|blob:|data:)/i.test(input)) {
            try {
              return new URL(input, BASE_URL).href;
            } catch {
              return input;
            }
          }
          return input;
        }

        function extractChannelFromUsher(url) {
          const m = /\\/api\\/(?:v2\\/)?channel\\/hls\\/([^/?\\.]+)\\.m3u8/i.exec(url);
          return m ? m[1].toLowerCase() : "";
        }

        function extractSupportedCodecsFromUsher(url) {
          try {
            const u = new URL(url, BASE_URL || "https://usher.ttvnw.net");
            return u.searchParams.get("supported_codecs") || "";
          } catch {
            return "";
          }
        }

        function buildBackupSupportedCodecs(targetCodecFamily) {
          if (targetCodecFamily === "avc") return "";
          if (targetCodecFamily === "hevc") return capturedSupportedCodecs || "h265,h264";
          if (targetCodecFamily === "av1") return capturedSupportedCodecs || "av1,h265,h264";
          return capturedSupportedCodecs;
        }

        async function fetchWithTimeout(resource, init = {}, timeoutMs = 2000) {
          if (typeof AbortController === "undefined") {
            return nativeFetch(resource, init);
          }
          const controller = new AbortController();
          const timer = setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // Ignore abort errors
            }
          }, timeoutMs);
          try {
            return await nativeFetch(resource, { ...init, signal: controller.signal });
          } finally {
            clearTimeout(timer);
          }
        }

        function buildAnonymousHeaders(clientId = CLIENT_ID) {
          return {
            "Client-ID": clientId,
            "Content-Type": "text/plain;charset=UTF-8",
          };
        }

        async function fetchPlaybackToken(channel, strategy) {
          const templateQuery =
            'query PlaybackAccessToken_Template($login: String!, $playerType: String!, $platform: String!) { streamPlaybackAccessToken(channelName: $login, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) { value signature } }';
          const templatePayload = JSON.stringify({
            operationName: "PlaybackAccessToken_Template",
            query: templateQuery,
            variables: {
              login: channel,
              playerType: strategy.playerType,
              platform: strategy.platform,
            },
          });

          const attempts = [
            {
              headers: buildAnonymousHeaders(strategy.clientId),
              body: templatePayload,
              credentials: "omit",
            },
          ];

          if (strategy.platform === "web") {
            const persistedPayload = JSON.stringify({
              operationName: "PlaybackAccessToken",
              variables: {
                isLive: true,
                login: channel,
                isVod: false,
                vodID: "",
                playerType: strategy.playerType,
                platform: "web",
              },
              extensions: {
                persistedQuery: {
                  version: 1,
                  sha256Hash: patSha256Hash,
                },
              },
            });
            attempts.push({
              headers: { ...gqlHeaders, "Content-Type": "text/plain;charset=UTF-8" },
              body: persistedPayload,
            });
          }

          for (const attempt of attempts) {
            try {
              const fetchOpts = {
                method: "POST",
                headers: attempt.headers,
                body: attempt.body,
              };
              if (attempt.credentials) {
                fetchOpts.credentials = attempt.credentials;
              }
              const gqlRes = await fetchWithTimeout(
                "https://gql.twitch.tv/gql",
                fetchOpts,
                2000
              );
              if (!gqlRes.ok) continue;
              const json = await gqlRes.json();
              const token = json?.data?.streamPlaybackAccessToken;
              if (token?.value && token?.signature) {
                return token;
              }
            } catch {
              // Try next attempt
            }
          }
          return null;
        }

        async function fetchCleanBackupStream(variantKey, channel, reqOpts = {}) {
          if (!channel) return null;
          const targetHeight = reqOpts.targetHeight || 0;
          const targetCodecFamily = reqOpts.targetCodecFamily || "";
          const isAudioOnly = Boolean(reqOpts.isAudioOnly);
          const referenceCleanText = reqOpts.referenceCleanText || "";
          const now = Date.now();
          const isUsableBackup = (txt) =>
            !hasAdMarkers(txt) &&
            (referenceCleanText
              ? isPlaylistCompatible(txt, referenceCleanText)
              : hasMediaSegments(txt));

          const cached = backupCacheByVariant.get(variantKey);
          if (
            cached &&
            now - cached.fetchedAt < 25000 &&
            (failedStrategies.get(cached.strategyKey) || 0) <= now &&
            (!targetCodecFamily || !cached.codecFamily || cached.codecFamily === targetCodecFamily)
          ) {
            try {
              const cachedRes = await fetchWithTimeout(
                cached.url,
                { cache: "no-store", credentials: "omit" },
                2000
              );
              if (cachedRes.ok) {
                const txt = await cachedRes.text();
                if (isUsableBackup(txt)) {
                  cached.fetchedAt = Date.now();
                  lastActiveStrategyKey = cached.strategyKey;
                  preferredStrategyKey = cached.strategyKey;
                  noBackupUntil = 0;
                  return {
                    text: resolvePlaylistUrls(txt, cached.url),
                    url: cached.url,
                    strategyKey: cached.strategyKey,
                    height: cached.height || 0,
                  };
                }
              }
              backupCacheByVariant.delete(variantKey);
            } catch {
              backupCacheByVariant.delete(variantKey);
            }
          }

          const orderedStrategies =
            preferredStrategyKey && (failedStrategies.get(preferredStrategyKey) || 0) <= now
              ? [
                  ...BACKUP_STRATEGIES.filter(
                    (s) => s.platform + "/" + s.playerType === preferredStrategyKey
                  ),
                  ...BACKUP_STRATEGIES.filter(
                    (s) => s.platform + "/" + s.playerType !== preferredStrategyKey
                  ),
                ]
              : BACKUP_STRATEGIES;

          const deadline = Date.now() + 4500;
          const failReasons = [];
          const recordFail = (strategyKey, reason) => {
            if (failReasons.length < 6) {
              failReasons.push(strategyKey + ":" + reason);
            }
          };

          for (const strategy of orderedStrategies) {
            if (Date.now() >= deadline) {
              recordFail(strategy.platform + "/" + strategy.playerType, "to");
              break;
            }
            const strategyKey = strategy.platform + "/" + strategy.playerType;
            if ((failedStrategies.get(strategyKey) || 0) > Date.now()) {
              continue;
            }
            try {
              const token = await fetchPlaybackToken(channel, strategy);
              if (!token) {
                recordFail(strategyKey, "tok");
                continue;
              }
              if (Date.now() >= deadline) {
                recordFail(strategyKey, "to");
                continue;
              }

              const codecsParam = buildBackupSupportedCodecs(targetCodecFamily);
              const cleanUsherUrl = buildBackupUsherUrl(channel, token, {
                isAudioOnly,
                codecsParam,
              });

              const masterRes = await fetchWithTimeout(
                cleanUsherUrl,
                { cache: "no-store", credentials: "omit" },
                2000
              );
              if (!masterRes.ok) {
                recordFail(strategyKey, "u" + masterRes.status);
                continue;
              }
              if (Date.now() >= deadline) {
                recordFail(strategyKey, "to");
                continue;
              }
              const masterText = await masterRes.text();
              const variants = parseMasterPlaylist(masterText);
              const candidates = selectBestVariants(variants, targetHeight, {
                targetCodecFamily,
                isAudioOnly,
                strictCodec: Boolean(targetCodecFamily),
              });

              if (candidates.length === 0) {
                recordFail(strategyKey, "cand=0(codec=" + (targetCodecFamily || "any") + ")");
                continue;
              }

              let lastCandFail = "";
              for (const candidate of candidates.slice(0, 2)) {
                if (Date.now() >= deadline) {
                  lastCandFail = "to";
                  break;
                }
                const plRes = await fetchWithTimeout(
                  candidate.url,
                  { cache: "no-store", credentials: "omit" },
                  2000
                );
                if (!plRes.ok) {
                  lastCandFail = "p" + plRes.status;
                  continue;
                }
                const plText = await plRes.text();
                if (hasAdMarkers(plText)) {
                  lastCandFail = "ad";
                  continue;
                }
                if (referenceCleanText ? !isPlaylistCompatible(plText, referenceCleanText) : !hasMediaSegments(plText)) {
                  lastCandFail = "compat";
                  continue;
                }
                backupCacheByVariant.set(variantKey, {
                  url: candidate.url,
                  codecFamily: getVideoCodecFamily(candidate.codecs),
                  height: candidate.height || 0,
                  strategyKey,
                  fetchedAt: Date.now(),
                });
                lastActiveStrategyKey = strategyKey;
                preferredStrategyKey = strategyKey;
                noBackupUntil = 0;
                bc.postMessage({
                  type: "DEBUG",
                  msg:
                    "Stream limpo obtido via " +
                    strategyKey +
                    (candidate.resolution ? " (" + candidate.resolution + ")" : ""),
                });
                return {
                  text: resolvePlaylistUrls(plText, candidate.url),
                  url: candidate.url,
                  strategyKey,
                  height: candidate.height || 0,
                };
              }
              if (lastCandFail) {
                recordFail(strategyKey, lastCandFail);
              }
            } catch {
              recordFail(strategyKey, "err");
            }
          }

          noBackupUntil = Date.now() + 2000;
          bc.postMessage({
            type: "DEBUG",
            msg:
              "Nenhum backup limpo compatível disponível neste intervalo" +
              (failReasons.length > 0 ? " [" + failReasons.join(", ") + "]" : "") +
              "; mantendo stream mutado sem travar.",
          });
          return null;
        }

        function getCleanBackupStream(variantKey, channel, reqOpts) {
          if (pendingBackupByVariant.has(variantKey)) {
            return pendingBackupByVariant.get(variantKey);
          }
          const promise = fetchCleanBackupStream(variantKey, channel, reqOpts).finally(() => {
            pendingBackupByVariant.delete(variantKey);
          });
          pendingBackupByVariant.set(variantKey, promise);
          return promise;
        }

        self.fetch = async function guardedWorkerFetch(input, init) {
          const resolvedInput = resolveRelative(input);
          const url = typeof resolvedInput === "string" ? resolvedInput : resolvedInput?.url ?? "";

          if (guardDisabled) {
            return nativeFetch(resolvedInput, init);
          }

          if (url.includes("usher.ttvnw.net/api/") && url.includes("/channel/hls/")) {
            const sanitized = sanitizeUsherUrl(url, { preserveCodecs: true });
            const ch = sanitized.channel || extractChannelFromUsher(url);
            const codecs = extractSupportedCodecsFromUsher(url);
            if (codecs) {
              capturedSupportedCodecs = codecs;
            }
            const isNewChannel = Boolean(ch && ch !== currentChannel);
            if (ch) {
              currentChannel = ch;
            }
            resetSessionState(isNewChannel, true);
            capturedUsherUrl = url;

            let masterRes = null;
            if (sanitized.url && sanitized.url !== url) {
              if (sanitized.strippedKeys.length > 0) {
                bc.postMessage({
                  type: "DEBUG",
                  msg:
                    "Usher sanitizado (" +
                    (sanitized.channel || currentChannel || "live") +
                    "; removidos: " +
                    sanitized.strippedKeys.join(",") +
                    ")",
                });
              }
              try {
                masterRes = await nativeFetch(sanitized.url, {
                  cache: "no-store",
                  credentials: "omit",
                });
              } catch {
                masterRes = null;
              }
            }
            if (!masterRes || !masterRes.ok) {
              masterRes = await nativeFetch(resolvedInput, init);
            }
            if (masterRes.ok) {
              try {
                const clonedText = await masterRes.clone().text();
                const variants = parseMasterPlaylist(clonedText);
                for (const v of variants) {
                  masterVariantMap.set(normalizePlaylistUrl(v.url), v);
                }
              } catch {
                // Ignore master parse errors
              }
            }
            return masterRes;
          }

          if (url.includes(".m3u8") && url.includes("ttvnw.net")) {
            const res = await nativeFetch(resolvedInput, init);
            if (!res.ok) return res;
            const text = await res.text();

            // Do not rewrite VOD playlists (#EXT-X-ENDLIST)
            if (text.includes("#EXT-X-ENDLIST") || text.includes("#EXT-X-PLAYLIST-TYPE:VOD")) {
              return new Response(text, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers,
              });
            }

            const variantKey = normalizePlaylistUrl(url);
            const tracker = getVariantTracker(variantKey);

            if (hasAdMarkers(text)) {
              const now = Date.now();
              if (
                activePreventivePlayerType &&
                (!activePreventiveChannel || activePreventiveChannel === currentChannel)
              ) {
                failedStrategies.set("web/" + activePreventivePlayerType, now + 60 * 1000);
                bc.postMessage({
                  type: "PREVENTIVE_AD_DETECTED",
                  playerType: activePreventivePlayerType,
                });
                activePreventivePlayerType = "";
                activePreventiveChannel = "";
              }
              const variantInfo = masterVariantMap.get(variantKey);
              const targetHeight = variantInfo?.height || 0;
              const targetCodecFamily = getVideoCodecFamily(variantInfo?.codecs || "");
              const isAudioOnly = Boolean(variantInfo?.isAudioOnly);

              const cleanBackup =
                now >= safeFallbackUntil && now >= noBackupUntil && currentChannel
                  ? await getCleanBackupStream(variantKey, currentChannel, {
                      targetHeight,
                      targetCodecFamily,
                      isAudioOnly,
                      referenceCleanText: lastCleanByVariant.get(variantKey) || "",
                    })
                  : null;
              wasAdActive = true;

              if (cleanBackup) {
                const cleanText = cleanBackup.text;
                lastCleanByVariant.set(variantKey, cleanText);
                lastBackupSeamlessByVariant.set(variantKey, false);
                bc.postMessage({
                  type: "AD_STATE",
                  active: true,
                  fallbackMute: false,
                  label: "Bloqueando anúncio no momento",
                });
                const alignedBackup = tracker.emitBackup(
                  stripAdTagsOnly(cleanText),
                  cleanBackup.url,
                  { seamless: false }
                );
                return new Response(alignedBackup, {
                  status: 200,
                  headers: { "Content-Type": "application/vnd.apple.mpegurl" },
                });
              }

              lastBackupSeamlessByVariant.set(variantKey, false);
              bc.postMessage({
                type: "AD_STATE",
                active: true,
                fallbackMute: true,
                label: "Bloqueando anúncio...",
              });
              const fallbackPl = tracker.emitSite(stripAdTagsOnly(text));
              return new Response(fallbackPl, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers,
              });
            }

            if (hasMediaSegments(text)) {
              lastCleanByVariant.set(variantKey, text);
            }
            if (wasAdActive) {
              wasAdActive = false;
              lastBackupSeamlessByVariant.delete(variantKey);
              bc.postMessage({ type: "AD_STATE", active: false, fallbackMute: false });
            }
            const alignedSite = tracker.emitSite(text, { seamless: false });
            return new Response(alignedSite, {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers,
            });
          }

          return nativeFetch(resolvedInput, init);
        };
      })();
    `;
  }

  if (IS_TEST_MODE) {
    globalThis.__proBlockerTwitchGuardApi = {
      createHlsHelpers,
      buildWorkerPrelude,
      rewritePlaybackAccessTokenBody,
      mergeAnonymousPatIntoBatchResponse,
      stripAuthHeadersForAnonymousPat,
      isRestrictedPlaybackAccessTokenResponse,
      hasValidPlaybackAccessTokenResponse,
    };
    return;
  }

  const isDisabled = () =>
    document.documentElement?.dataset?.proBlockerPaused === "1" ||
    document.documentElement?.dataset?.proBlockerTwitchGuard === "0";

  // Isolated BroadcastChannel so internal messages never collide with Twitch's IVS worker protocol
  const syncChannel = new BroadcastChannel(CHANNEL_NAME);

  // Synchronously track Blob -> ObjectURL -> Worker so we NEVER miss amazon-ivs-wasmworker
  const ivsBlobs = new WeakMap();
  const blobUrlToSource = new Map();

  const NativeBlob = window.Blob;
  window.Blob = class ProBlockerTrackedBlob extends NativeBlob {
    constructor(parts = [], options) {
      super(parts, options);
      try {
        if (Array.isArray(parts) && parts.length > 0) {
          let text = "";
          for (const part of parts) {
            if (typeof part === "string") {
              text += part;
            } else if (part && typeof part === "object" && ivsBlobs.has(part)) {
              text += ivsBlobs.get(part);
            }
          }
          if (
            text.includes("amazon-ivs-wasmworker") ||
            text.includes("wasmworker") ||
            (text.includes("twitchcdn.net/assets/") && text.includes("worker"))
          ) {
            ivsBlobs.set(this, text);
          }
        }
      } catch {
        // Ignore non-text blobs
      }
    }
  };

  const nativeCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function trackedCreateObjectURL(obj) {
    const url = nativeCreateObjectURL(obj);
    try {
      const ivsText = obj && typeof obj === "object" ? ivsBlobs.get(obj) : null;
      if (ivsText) {
        blobUrlToSource.set(url, ivsText);
      }
    } catch {
      // Ignore
    }
    return url;
  };

  // Capture live GQL headers, PlaybackAccessToken sha256Hash, and apply preventive clean playerType
  const capturedGqlHeaders = {
    "client-id": CLIENT_ID,
  };
  let capturedPatHash = DEFAULT_PAT_HASH;
  const preventiveFailedTypes = new Map();

  function getCandidatePreventiveTypes() {
    const now = Date.now();
    return PREVENTIVE_PLAYER_TYPES.filter((pt) => (preventiveFailedTypes.get(pt) || 0) <= now);
  }

  function inspectGqlBody(rawBody) {
    if (typeof rawBody !== "string" || !rawBody.includes("PlaybackAccessToken")) return;
    try {
      const parsed = JSON.parse(rawBody);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item?.operationName === "PlaybackAccessToken") {
          const hash = item?.extensions?.persistedQuery?.sha256Hash;
          if (typeof hash === "string" && hash.length >= 32 && hash !== capturedPatHash) {
            capturedPatHash = hash;
            syncChannel.postMessage({
              type: "GQL_META",
              sha256Hash: capturedPatHash,
            });
          }
        }
      }
    } catch {
      // Ignore non-JSON bodies
    }
  }

  const nativeWindowFetch = window.fetch.bind(window);

  async function fetchWithPreventiveRewrite(input, init, rawBody, isRequestBody) {
    inspectGqlBody(rawBody);
    const candidates = getCandidatePreventiveTypes();
    const requestSignal =
      init?.signal ??
      (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined);
    const gqlUrl =
      typeof input === "string" ? input : input?.url ?? input?.href ?? "https://gql.twitch.tv/gql";
    let cachedOrigPromise = null;

    for (const pt of candidates) {
      const rewritten = rewritePlaybackAccessTokenBody(rawBody, pt);
      if (!rewritten.modified) {
        return cachedOrigPromise || nativeWindowFetch(input, init);
      }

      if (!rewritten.canStripAuth && rewritten.isBatch && rewritten.anonymousPatBody) {
        try {
          if (!cachedOrigPromise) {
            cachedOrigPromise = nativeWindowFetch(input, init);
          }
          const anonPromise = nativeWindowFetch(gqlUrl, {
            method: "POST",
            headers: stripAuthHeadersForAnonymousPat(isRequestBody ? input.headers : init?.headers),
            body: rewritten.anonymousPatBody,
            credentials: "omit",
            signal: requestSignal,
          });
          const [origRes, anonRes] = await Promise.all([cachedOrigPromise, anonPromise]);
          if (origRes.ok && anonRes.ok) {
            const [origJson, anonJson] = await Promise.all([
              origRes.clone().json().catch(() => null),
              anonRes.clone().json().catch(() => null),
            ]);
            if (Array.isArray(origJson) && Array.isArray(anonJson)) {
              const anonIndices = anonJson.map((_, idx) => idx);
              if (isRestrictedPlaybackAccessTokenResponse(anonJson, anonIndices)) {
                return origRes;
              }
              const { merged, replacedCount } = mergeAnonymousPatIntoBatchResponse(
                origJson,
                anonJson,
                rewritten.rewrittenIndices
              );
              if (replacedCount > 0) {
                syncChannel.postMessage({
                  type: "PREVENTIVE_TYPE",
                  playerType: pt,
                  channel: rewritten.channelLogin,
                  anonymous: true,
                });
                console.info(
                  "[Pro Blocker · Twitch] Stream preventivo limpo via " +
                    pt +
                    " (" +
                    rewritten.channelLogin +
                    ", anon=true, batch=" +
                    rewritten.totalOps +
                    ")"
                );
                return new Response(JSON.stringify(merged), {
                  status: origRes.status,
                  statusText: origRes.statusText,
                  headers: { "Content-Type": "application/json" },
                });
              }
            }
          }
        } catch (err) {
          if (requestSignal?.aborted) {
            throw err;
          }
        }

        preventiveFailedTypes.set(pt, Date.now() + 60 * 1000);
        continue;
      }

      const useAnonymous = Boolean(rewritten.canStripAuth);
      try {
        let res;
        if (isRequestBody) {
          res = await nativeWindowFetch(
            new Request(input.url, {
              method: input.method,
              headers: useAnonymous
                ? stripAuthHeadersForAnonymousPat(input.headers)
                : input.headers,
              body: rewritten.body,
              mode: input.mode,
              credentials: useAnonymous ? "omit" : input.credentials,
              cache: input.cache,
              redirect: input.redirect,
              referrer: input.referrer,
              signal: input.signal,
            })
          );
        } else {
          const nextInit = { ...(init || {}), body: rewritten.body };
          if (useAnonymous) {
            nextInit.headers = stripAuthHeadersForAnonymousPat(init?.headers);
            nextInit.credentials = "omit";
          }
          res = await nativeWindowFetch(input, nextInit);
        }

        if (res.ok) {
          let json = null;
          try {
            json = await res.clone().json();
          } catch {
            json = null;
          }
          if (hasValidPlaybackAccessTokenResponse(json, rewritten.rewrittenIndices)) {
            syncChannel.postMessage({
              type: "PREVENTIVE_TYPE",
              playerType: pt,
              channel: rewritten.channelLogin,
              anonymous: useAnonymous,
            });
            console.info(
              "[Pro Blocker · Twitch] Stream preventivo limpo via " +
                pt +
                " (" +
                rewritten.channelLogin +
                ", anon=" +
                useAnonymous +
                ", batch=" +
                rewritten.totalOps +
                ")"
            );
            return res;
          }
          if (
            useAnonymous &&
            isRestrictedPlaybackAccessTokenResponse(json, rewritten.rewrittenIndices)
          ) {
            break;
          }
        }
      } catch (err) {
        if (requestSignal?.aborted) {
          throw err;
        }
      }

      preventiveFailedTypes.set(pt, Date.now() + 60 * 1000);
    }

    return cachedOrigPromise || nativeWindowFetch(input, init);
  }

  window.fetch = function captureTwitchHeaders(input, init) {
    try {
      const url = typeof input === "string" ? input : input?.url ?? input?.href ?? "";
      if (!isDisabled() && url.includes("TWILIGHT_BLOCKER_PROBE")) {
        return Promise.resolve(
          new Response("", {
            status: 200,
            headers: { "Content-Type": "image/gif" },
          })
        );
      }
      if (url.includes("gql.twitch.tv/gql")) {
        const rawHeaders =
          init?.headers ??
          (typeof Request !== "undefined" && input instanceof Request ? input.headers : null);
        if (rawHeaders) {
          const hdrs =
            rawHeaders instanceof Headers
              ? Object.fromEntries(rawHeaders.entries())
              : rawHeaders;
          let changed = false;
          for (const [k, v] of Object.entries(hdrs)) {
            const lower = k.toLowerCase();
            if (
              lower === "client-id" ||
              lower === "x-device-id" ||
              lower === "device-id" ||
              lower === "client-integrity" ||
              lower === "client-version" ||
              lower === "client-session-id"
            ) {
              if (v && capturedGqlHeaders[lower] !== v) {
                capturedGqlHeaders[lower] = v;
                changed = true;
              }
            }
          }
          if (changed) {
            syncChannel.postMessage({
              type: "GQL_HEADERS",
              headers: { ...capturedGqlHeaders },
            });
          }
        }
        if (typeof init?.body === "string") {
          inspectGqlBody(init.body);
          if (!isDisabled() && init.body.includes("PlaybackAccessToken")) {
            return fetchWithPreventiveRewrite(input, init, init.body, false);
          }
        } else if (
          !isDisabled() &&
          typeof Request !== "undefined" &&
          input instanceof Request &&
          input.method === "POST" &&
          init?.body === undefined
        ) {
          return (async () => {
            try {
              const bodyText = await input.clone().text();
              if (bodyText.includes("PlaybackAccessToken")) {
                return fetchWithPreventiveRewrite(input, init, bodyText, true);
              }
            } catch {
              // Fall back to original request if Request body cannot be cloned
            }
            return nativeWindowFetch(input, init);
          })();
        }
      }
    } catch {
      // Never interfere with native fetch
    }
    return nativeWindowFetch(input, init);
  };

  // Watch dataset changes from cosmetic-engine so pause/toggle applies immediately
  let lastDisabledState = isDisabled();
  function broadcastGuardConfig() {
    const disabled = isDisabled();
    lastDisabledState = disabled;
    syncChannel.postMessage({ type: "GUARD_CONFIG", disabled });
    if (disabled) {
      restoreFallbackMute();
      stopDecodeWatch();
      stopBufferingWatch();
      setSwappingUi(false);
      setAdCurtainUi(false);
    }
  }

  function attachDatasetObserver() {
    if (!document.documentElement) return;
    const observer = new MutationObserver(() => {
      const nowDisabled = isDisabled();
      if (nowDisabled !== lastDisabledState) {
        broadcastGuardConfig();
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-pro-blocker-paused", "data-pro-blocker-twitch-guard"],
    });
  }

  if (document.documentElement) {
    attachDatasetObserver();
  } else {
    window.addEventListener("DOMContentLoaded", attachDatasetObserver, { once: true });
  }

  // Fallback auto-mute, stall recovery, PlayerBufferingFix, and Error #3000 decode recovery state
  let savedMuteStates = new WeakMap();
  let mutedByFallback = false;
  let wasUiAdActive = false;
  let stallCheckTimer = null;
  let lastAdActivityAt = 0;
  let lastAutoRecoverAt = 0;
  let decodeWatchTimer = null;
  let decodeWatchStopTimer = null;
  let lastVideoTime = -1;
  let frozenTicks = 0;
  let bufferingCheckTimer = null;
  let bufferingStopTimer = null;

  function stopDecodeWatch() {
    if (decodeWatchTimer) {
      clearInterval(decodeWatchTimer);
      decodeWatchTimer = null;
    }
    if (decodeWatchStopTimer) {
      clearTimeout(decodeWatchStopTimer);
      decodeWatchStopTimer = null;
    }
  }

  function stopBufferingWatch() {
    if (bufferingCheckTimer) {
      clearInterval(bufferingCheckTimer);
      bufferingCheckTimer = null;
    }
    if (bufferingStopTimer) {
      clearTimeout(bufferingStopTimer);
      bufferingStopTimer = null;
    }
    frozenTicks = 0;
    lastVideoTime = -1;
  }

  function tryJumpBufferedGap(video) {
    if (!video || !video.buffered) return false;
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        const start = video.buffered.start(i);
        const end = video.buffered.end(i);
        if (start > video.currentTime + 0.05 && end > start + 0.15) {
          video.currentTime = start + 0.05;
          video.play().catch(() => {});
          return true;
        }
      }
    } catch {
      // Ignore buffered range access errors
    }
    return false;
  }

  function toggleTwitchPausePlay(video) {
    const v = video || document.querySelector("video");
    if (!v) return;
    if (v.paused) {
      try {
        v.play().catch(() => {});
      } catch {
        // Ignore play errors
      }
      return;
    }
    try {
      v.pause();
      setTimeout(() => {
        const current = document.querySelector("video");
        if (current && current.paused && !isDisabled()) {
          current.play().catch(() => {});
        }
      }, 200);
    } catch {
      // Ignore video pause/play errors
    }
  }

  function getPlayerContainer() {
    return (
      document.querySelector('[data-a-target="video-player"]') ||
      document.querySelector(".video-player__container")
    );
  }

  function hasPlayerDecodeErrorText() {
    const container = getPlayerContainer();
    if (!container) return false;
    const text = container.textContent || "";
    return /#(?:3000|4000)\b/.test(text);
  }

  function findPlayerReloadButton() {
    const container = getPlayerContainer();
    if (!container) return null;
    const gateBtn = container.querySelector(
      '[data-a-target="player-overlay-content-gate"] button'
    );
    if (gateBtn) return gateBtn;
    const buttons = container.querySelectorAll("button");
    for (const btn of buttons) {
      if (/recarregar|reload/i.test(btn.textContent || "")) {
        return btn;
      }
    }
    return null;
  }

  function handleDecodeError(reason = "3000") {
    if (isDisabled()) return;
    if (!wasUiAdActive && Date.now() - lastAdActivityAt >= 26000) return;

    wasUiAdActive = false;
    setSwappingUi(false);
    setAdCurtainUi(false);
    restoreFallbackMute();
    stopDecodeWatch();
    stopBufferingWatch();
    syncChannel.postMessage({ type: "DECODE_ERROR", reason });

    const now = Date.now();
    if (now - lastAutoRecoverAt > 15000) {
      lastAutoRecoverAt = now;
      setTimeout(() => {
        if (isDisabled()) return;
        const btn = findPlayerReloadButton();
        if (btn && typeof btn.click === "function") {
          btn.click();
        } else {
          toggleTwitchPausePlay(document.querySelector("video"));
        }
      }, 120);
    }
  }

  function startDecodeWatch() {
    if (decodeWatchStopTimer) {
      clearTimeout(decodeWatchStopTimer);
      decodeWatchStopTimer = null;
    }
    if (!decodeWatchTimer) {
      decodeWatchTimer = setInterval(() => {
        if (hasPlayerDecodeErrorText()) {
          handleDecodeError("overlay-3000");
        }
      }, 250);
    }
  }

  function startBufferingWatch() {
    if (bufferingStopTimer) {
      clearTimeout(bufferingStopTimer);
      bufferingStopTimer = null;
    }
    if (!bufferingCheckTimer) {
      frozenTicks = 0;
      lastVideoTime = -1;
      bufferingCheckTimer = setInterval(() => {
        if (isDisabled()) return;
        const video = document.querySelector("video");
        if (!video || video.paused || video.ended) {
          frozenTicks = 0;
          lastVideoTime = -1;
          return;
        }
        if (lastVideoTime >= 0 && Math.abs(video.currentTime - lastVideoTime) < 0.05) {
          frozenTicks++;
        } else {
          frozenTicks = 0;
          lastVideoTime = video.currentTime;
          return;
        }
        if (frozenTicks === 2) {
          tryJumpBufferedGap(video);
        } else if (frozenTicks === 4) {
          toggleTwitchPausePlay(video);
        } else if (frozenTicks >= 7) {
          frozenTicks = 0;
          handleDecodeError("buffering-stall");
        }
      }, 1000);
    }
  }

  document.addEventListener(
    "error",
    (ev) => {
      const target = ev.target;
      if (
        typeof HTMLVideoElement !== "undefined" &&
        target instanceof HTMLVideoElement &&
        (target.error?.code === 3 || target.error?.code === 4)
      ) {
        handleDecodeError(`media-error-${target.error.code}`);
      }
    },
    true
  );

  function applyFallbackMute(shouldMute) {
    const videos = document.querySelectorAll("video");
    if (shouldMute) {
      if (!mutedByFallback) {
        savedMuteStates = new WeakMap();
        for (const v of videos) {
          savedMuteStates.set(v, v.muted);
          if (!v.muted) v.muted = true;
        }
        mutedByFallback = true;
      } else {
        for (const v of videos) {
          if (!savedMuteStates.has(v)) savedMuteStates.set(v, v.muted);
          if (!v.muted) v.muted = true;
        }
      }
    } else {
      restoreFallbackMute();
    }
  }

  function restoreFallbackMute() {
    if (!mutedByFallback) return;
    const videos = document.querySelectorAll("video");
    for (const v of videos) {
      if (savedMuteStates.has(v)) {
        v.muted = Boolean(savedMuteStates.get(v));
      }
    }
    mutedByFallback = false;
  }

  function scheduleStallRecovery() {
    if (stallCheckTimer) {
      clearTimeout(stallCheckTimer);
      stallCheckTimer = null;
    }
    const video = document.querySelector("video");
    if (!video || video.paused) return;
    const initialTime = video.currentTime;

    stallCheckTimer = setTimeout(() => {
      stallCheckTimer = null;
      const v = document.querySelector("video");
      if (!v || v.paused || isDisabled()) return;
      if (v.readyState < 2 || Math.abs(v.currentTime - initialTime) < 0.05) {
        try {
          v.play().catch(() => {});
        } catch {
          // Ignore playback nudge errors
        }
      }
    }, 3500);
  }

  // Visual curtain for rare fallbackMute safety net (non-blocking pointer-events:none)
  let curtainEl = null;

  function setAdCurtainUi(active) {
    if (!active) {
      if (curtainEl) {
        curtainEl.remove();
        curtainEl = null;
      }
      return;
    }

    const container = getPlayerContainer();
    if (!container) return;

    if (!curtainEl || !curtainEl.isConnected) {
      curtainEl = document.createElement("div");
      curtainEl.id = "pro-blocker-twitch-curtain";
      curtainEl.className = "pb-twitch-curtain";

      const card = document.createElement("div");
      card.className = "pb-twitch-curtain-card";

      const icon = document.createElement("div");
      icon.className = "pb-twitch-curtain-icon";
      icon.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 2L4 5.5v6.2c0 5.1 3.4 9.8 8 11.3 4.6-1.5 8-6.2 8-11.3V5.5L12 2z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>' +
        '<path d="M9 12.2l2.1 2.1 4.2-4.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</svg>";

      const title = document.createElement("div");
      title.className = "pb-twitch-curtain-title";
      title.textContent = "Anúncio bloqueado e silenciado";

      const sub = document.createElement("div");
      sub.className = "pb-twitch-curtain-sub";
      sub.textContent = "Retornando à live automaticamente...";

      card.append(icon, title, sub);
      curtainEl.appendChild(card);
      container.appendChild(curtainEl);
    }
  }

  // Xbox achievement-style animated badge
  let pillEl = null;
  let pillRemoveTimer = null;

  function setSwappingUi(active, modeLabel = "Bloqueando anúncio no momento") {
    if (!active) {
      if (!pillEl) return;
      pillEl.classList.remove("pb-xbox-open");
      pillEl.classList.add("pb-xbox-exit");
      clearTimeout(pillRemoveTimer);
      const target = pillEl;
      pillRemoveTimer = setTimeout(() => {
        target.remove();
        if (pillEl === target) pillEl = null;
      }, 340);
      return;
    }

    clearTimeout(pillRemoveTimer);
    const container = getPlayerContainer();
    if (!container) return;

    if (!pillEl || !pillEl.isConnected) {
      pillEl = document.createElement("div");
      pillEl.id = "pro-blocker-twitch-pill";
      pillEl.className = "pb-xbox-toast";

      const emblem = document.createElement("div");
      emblem.className = "pb-xbox-emblem";
      emblem.innerHTML =
        '<span class="pb-xbox-ring"></span>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 2L4 5.5v6.2c0 5.1 3.4 9.8 8 11.3 4.6-1.5 8-6.2 8-11.3V5.5L12 2z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>' +
        '<path d="M9 12.2l2.1 2.1 4.2-4.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</svg>";

      const copy = document.createElement("div");
      copy.className = "pb-xbox-copy";

      const title = document.createElement("div");
      title.className = "pb-xbox-title";
      const dot = document.createElement("span");
      dot.className = "pb-xbox-dot";
      const titleText = document.createElement("span");
      titleText.textContent = "PRO BLOCKER";
      title.append(dot, titleText);

      const subtitle = document.createElement("div");
      subtitle.className = "pb-xbox-sub";
      subtitle.textContent = modeLabel;

      copy.append(title, subtitle);
      pillEl.append(emblem, copy);
      container.appendChild(pillEl);

      // Force layout before triggering open animation
      void pillEl.offsetWidth;
      pillEl.classList.add("pb-xbox-open");
    } else {
      pillEl.classList.remove("pb-xbox-exit");
      pillEl.classList.add("pb-xbox-open");
      const sub = pillEl.querySelector(".pb-xbox-sub");
      if (sub && sub.textContent !== modeLabel) {
        sub.textContent = modeLabel;
      }
    }
  }

  syncChannel.addEventListener("message", (ev) => {
    const data = ev.data;
    if (!data) return;

    if (data.type === "AD_STATE") {
      const active = Boolean(data.active);
      lastAdActivityAt = Date.now();
      if (active) {
        startDecodeWatch();
        startBufferingWatch();
      } else {
        if (decodeWatchTimer && !decodeWatchStopTimer) {
          decodeWatchStopTimer = setTimeout(stopDecodeWatch, 12000);
        }
        if (bufferingCheckTimer && !bufferingStopTimer) {
          bufferingStopTimer = setTimeout(stopBufferingWatch, 25000);
        }
      }
      setSwappingUi(active, data.label);
      setAdCurtainUi(active && Boolean(data.fallbackMute));
      if (active && data.fallbackMute) {
        applyFallbackMute(true);
      } else {
        applyFallbackMute(false);
      }
      if (wasUiAdActive && !active) {
        scheduleStallRecovery();
      }
      wasUiAdActive = active;
    } else if (data.type === "REQUEST_CONFIG" || data.type === "REQUEST_HEADERS") {
      syncChannel.postMessage({
        type: "GQL_HEADERS",
        headers: { ...capturedGqlHeaders },
      });
      syncChannel.postMessage({
        type: "GQL_META",
        sha256Hash: capturedPatHash,
      });
      syncChannel.postMessage({
        type: "GUARD_CONFIG",
        disabled: isDisabled(),
        channel: getChannelFromLocation(),
      });
    } else if (data.type === "PREVENTIVE_AD_DETECTED" && typeof data.playerType === "string") {
      preventiveFailedTypes.set(data.playerType, Date.now() + 60 * 1000);
      console.info(
        "[Pro Blocker · Twitch] Rotacionando playerType preventivo após anúncio em " +
          data.playerType
      );
    } else if (data.type === "DEBUG") {
      console.info("[Pro Blocker · Twitch]", data.msg);
    }
  });

  // Reset ad UI, fallback mute, and worker cache when navigating between Twitch channels (SPA)
  const RESERVED_TWITCH_PATHS = new Set([
    "",
    "directory",
    "videos",
    "clips",
    "settings",
    "subscriptions",
    "drops",
    "inventory",
    "wallet",
    "search",
    "downloads",
    "jobs",
    "turbo",
  ]);

  function getChannelFromLocation() {
    const seg = (location.pathname.split("/")[1] || "").trim().toLowerCase();
    return RESERVED_TWITCH_PATHS.has(seg) ? "" : seg;
  }

  let lastRouteChannel = getChannelFromLocation();
  function handleRouteChange() {
    const nextChannel = getChannelFromLocation();
    if (nextChannel === lastRouteChannel) return;
    lastRouteChannel = nextChannel;
    wasUiAdActive = false;
    if (stallCheckTimer) {
      clearTimeout(stallCheckTimer);
      stallCheckTimer = null;
    }
    stopDecodeWatch();
    stopBufferingWatch();
    setSwappingUi(false);
    setAdCurtainUi(false);
    restoreFallbackMute();
    syncChannel.postMessage({ type: "CHANNEL_CHANGE", channel: nextChannel });
  }

  const nativePushState = history.pushState.bind(history);
  history.pushState = function patchedPushState(...args) {
    const res = nativePushState(...args);
    handleRouteChange();
    return res;
  };
  const nativeReplaceState = history.replaceState.bind(history);
  history.replaceState = function patchedReplaceState(...args) {
    const res = nativeReplaceState(...args);
    handleRouteChange();
    return res;
  };
  window.addEventListener("popstate", handleRouteChange);

  // Hide static display banners and overlays + Xbox-style toast animation
  const adCss = document.createElement("style");
  adCss.id = "pro-blocker-twitch-css";
  adCss.textContent = `
    .stream-display-ad__wrapper,
    .channel-leaderboard-ad,
    [data-a-target="video-ad-label"],
    [data-a-target="video-ad-countdown"],
    [data-test-selector="ad-banner-default-text"],
    [data-test-selector="sad-overlay"],
    [data-a-target="ax-overlay"],
    .tw-ad-banner {
      display: none !important;
    }

    #pro-blocker-twitch-curtain.pb-twitch-curtain {
      position: absolute;
      inset: 0;
      z-index: 99990;
      pointer-events: none;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at center, rgba(16, 22, 30, 0.94) 0%, rgba(10, 12, 16, 0.98) 100%);
      backdrop-filter: blur(8px);
      font-family: "Google Sans", "Roboto", -apple-system, BlinkMacSystemFont, sans-serif;
    }

    #pro-blocker-twitch-curtain .pb-twitch-curtain-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 8px;
      padding: 20px 28px;
      border-radius: 16px;
      background: rgba(22, 27, 34, 0.9);
      border: 1px solid rgba(129, 201, 149, 0.32);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }

    #pro-blocker-twitch-curtain .pb-twitch-curtain-icon {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at 30% 30%, #81c995, #0f7b3b);
      color: #062814;
      box-shadow: 0 0 16px rgba(129, 201, 149, 0.45);
    }

    #pro-blocker-twitch-curtain .pb-twitch-curtain-icon svg {
      width: 22px;
      height: 22px;
    }

    #pro-blocker-twitch-curtain .pb-twitch-curtain-title {
      font-size: 15px;
      font-weight: 700;
      color: #e8eaed;
    }

    #pro-blocker-twitch-curtain .pb-twitch-curtain-sub {
      font-size: 12.5px;
      color: #81c995;
    }

    @keyframes pb-xbox-pop {
      0% { transform: scale(0.45); opacity: 0; }
      55% { transform: scale(1.12); opacity: 1; }
      100% { transform: scale(1); opacity: 1; }
    }

    @keyframes pb-xbox-ring {
      0% { transform: scale(0.85); opacity: 0.9; }
      100% { transform: scale(1.85); opacity: 0; }
    }

    @keyframes pb-xbox-sheen {
      0% { transform: translateX(-140%) skewX(-24deg); opacity: 0; }
      25% { opacity: 0.55; }
      100% { transform: translateX(320%) skewX(-24deg); opacity: 0; }
    }

    @keyframes pb-xbox-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.8); }
    }

    #pro-blocker-twitch-pill.pb-xbox-toast {
      position: absolute;
      top: 16px;
      left: 16px;
      z-index: 99999;
      pointer-events: none;
      display: inline-flex;
      align-items: center;
      height: 40px;
      max-width: 40px;
      padding: 3px;
      border-radius: 999px;
      background: linear-gradient(135deg, rgba(22, 25, 29, 0.96), rgba(30, 35, 42, 0.94));
      border: 1px solid rgba(129, 201, 149, 0.42);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55), 0 0 18px rgba(129, 201, 149, 0.18);
      font-family: "Google Sans", "Roboto", -apple-system, BlinkMacSystemFont, sans-serif;
      overflow: hidden;
      opacity: 0;
      transform: scale(0.45);
      transition: max-width 0.48s cubic-bezier(0.22, 1, 0.36, 1) 0.24s,
                  padding-right 0.48s cubic-bezier(0.22, 1, 0.36, 1) 0.24s,
                  opacity 0.26s ease,
                  transform 0.28s ease;
    }

    #pro-blocker-twitch-pill.pb-xbox-toast::after {
      content: "";
      position: absolute;
      inset: 0;
      width: 42%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.22), transparent);
      opacity: 0;
      pointer-events: none;
    }

    #pro-blocker-twitch-pill.pb-xbox-toast.pb-xbox-open {
      opacity: 1;
      transform: scale(1);
      max-width: 340px;
      padding-right: 16px;
      animation: pb-xbox-pop 0.36s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    #pro-blocker-twitch-pill.pb-xbox-toast.pb-xbox-open::after {
      animation: pb-xbox-sheen 0.9s ease-out 0.65s 1;
    }

    #pro-blocker-twitch-pill.pb-xbox-toast.pb-xbox-exit {
      max-width: 40px;
      padding-right: 3px;
      opacity: 0;
      transform: scale(0.75);
      transition: max-width 0.22s ease, padding-right 0.22s ease, opacity 0.26s ease 0.06s, transform 0.26s ease 0.06s;
    }

    #pro-blocker-twitch-pill .pb-xbox-emblem {
      position: relative;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      flex-shrink: 0;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at 30% 30%, #81c995, #0f7b3b);
      color: #062814;
      box-shadow: 0 0 12px rgba(129, 201, 149, 0.55);
    }

    #pro-blocker-twitch-pill .pb-xbox-emblem svg {
      width: 18px;
      height: 18px;
      position: relative;
      z-index: 2;
    }

    #pro-blocker-twitch-pill .pb-xbox-ring {
      position: absolute;
      inset: -2px;
      border-radius: 50%;
      border: 2px solid #81c995;
      opacity: 0;
      pointer-events: none;
    }

    #pro-blocker-twitch-pill.pb-xbox-open .pb-xbox-ring {
      animation: pb-xbox-ring 0.65s ease-out 0.1s 1;
    }

    #pro-blocker-twitch-pill .pb-xbox-copy {
      display: flex;
      flex-direction: column;
      gap: 1px;
      margin-left: 10px;
      white-space: nowrap;
      opacity: 0;
      transform: translateX(-8px);
      transition: opacity 0.3s ease 0.34s, transform 0.35s cubic-bezier(0.22, 1, 0.36, 1) 0.34s;
    }

    #pro-blocker-twitch-pill.pb-xbox-open .pb-xbox-copy {
      opacity: 1;
      transform: translateX(0);
    }

    #pro-blocker-twitch-pill.pb-xbox-exit .pb-xbox-copy {
      opacity: 0;
      transition: opacity 0.14s ease;
    }

    #pro-blocker-twitch-pill .pb-xbox-title {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #81c995;
      line-height: 1.1;
    }

    #pro-blocker-twitch-pill .pb-xbox-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #81c995;
      box-shadow: 0 0 6px #81c995;
      animation: pb-xbox-pulse 1.6s ease-in-out infinite;
    }

    #pro-blocker-twitch-pill .pb-xbox-sub {
      font-size: 12px;
      font-weight: 500;
      color: #e8eaed;
      line-height: 1.25;
    }

    @media (prefers-reduced-motion: reduce) {
      #pro-blocker-twitch-pill.pb-xbox-toast,
      #pro-blocker-twitch-pill .pb-xbox-copy,
      #pro-blocker-twitch-pill .pb-xbox-ring,
      #pro-blocker-twitch-pill .pb-xbox-dot {
        animation: none !important;
        transition: none !important;
      }
    }
  `;
  (document.head || document.documentElement).appendChild(adCss);

  const NativeWorker = window.Worker;
  window.Worker = class ProBlockerTwitchWorker extends NativeWorker {
    constructor(scriptURL, options) {
      const urlStr = typeof scriptURL === "string" ? scriptURL : String(scriptURL ?? "");
      const isDirectIvs =
        urlStr.includes("amazon-ivs-wasmworker") ||
        urlStr.includes("wasmworker") ||
        (urlStr.includes("twitchcdn.net/assets/") && urlStr.includes("worker"));
      const blobOriginalText = blobUrlToSource.get(urlStr);

      if (isDisabled() || (!isDirectIvs && !blobOriginalText)) {
        super(scriptURL, options);
        return;
      }

      try {
        let baseUrl = "";
        if (isDirectIvs) {
          baseUrl = new URL(urlStr, location.href).href;
        } else if (blobOriginalText) {
          const m = /https:\/\/[^'"\s]+(?:amazon-ivs-wasmworker|wasmworker)[^'"\s]*/.exec(
            blobOriginalText
          );
          if (m) baseUrl = m[0];
        }

        const prelude = buildWorkerPrelude(baseUrl, {
          initialDisabled: isDisabled(),
          initialChannel: getChannelFromLocation(),
          gqlHeaders: capturedGqlHeaders,
          patSha256Hash: capturedPatHash,
        });
        const wrappedCode = isDirectIvs
          ? `${prelude}\nimportScripts(${JSON.stringify(baseUrl)});`
          : `${prelude}\n${blobOriginalText}`;

        const blobUrl = nativeCreateObjectURL(
          new NativeBlob([wrappedCode], { type: "application/javascript" })
        );
        super(blobUrl, options);
      } catch {
        super(scriptURL, options);
      }
    }
  };
})();
