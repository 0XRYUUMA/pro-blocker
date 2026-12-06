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
    { playerType: "embed", platform: "web", clientId: CLIENT_ID },
    { playerType: "popout", platform: "web", clientId: CLIENT_ID },
    { playerType: "frontpage", platform: "web", clientId: CLIENT_ID },
    { playerType: "site", platform: "ios", clientId: CLIENT_ID },
    { playerType: "site", platform: "android", clientId: ANDROID_CLIENT_ID },
    { playerType: "embed", platform: "android", clientId: ANDROID_CLIENT_ID },
    { playerType: "autoplay", platform: "web", clientId: CLIENT_ID },
    { playerType: "thunderdome", platform: "web", clientId: CLIENT_ID },
    { playerType: "picture-by-picture", platform: "web", clientId: CLIENT_ID },
  ];
  const CHANNEL_NAME = "pro-blocker-twitch-v3";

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

    function selectBestVariants(variants, targetHeight = 0) {
      if (!Array.isArray(variants) || variants.length === 0) return [];
      const videoVariants = variants.filter((v) => v && !v.isAudioOnly && v.url);
      if (videoVariants.length === 0) return [];

      const sorted = [...videoVariants];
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

        if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) {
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
            output.push(...pendingSegmentTags, rawLine);
          }
          pendingSegmentTags = [];
          pendingIsAd = false;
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

      return output.join("\n");
    }

    function hasMediaSegments(m3u8Text) {
      return typeof m3u8Text === "string" && /^#EXTINF:/m.test(m3u8Text);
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
      let lastEmittedSeq = -1;
      let maxDiscontinuitySeq = 0;
      let siteSeqOffset = 0;
      let needsSiteRealign = false;
      const pdtToSeq = new Map();

      function reset() {
        lastEmittedSeq = -1;
        maxDiscontinuitySeq = 0;
        siteSeqOffset = 0;
        needsSiteRealign = false;
        pdtToSeq.clear();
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
        return { mediaSeq, liveSeq, discSeq, segPdts };
      }

      function recordPdts(baseSeq, segPdts) {
        if (baseSeq < 0) return;
        for (const item of segPdts) {
          pdtToSeq.set(item.pdt, baseSeq + item.idx);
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
      }

      function applySeqAndDisc(m3u8Text, targetSeq, rawDiscSeq) {
        let out = m3u8Text;
        if (targetSeq >= 0 && /#EXT-X-MEDIA-SEQUENCE:\d+/.test(out)) {
          out = out.replace(
            /#EXT-X-MEDIA-SEQUENCE:\d+/,
            "#EXT-X-MEDIA-SEQUENCE:" + targetSeq
          );
        }
        const effectiveDisc = Math.max(rawDiscSeq, maxDiscontinuitySeq);
        maxDiscontinuitySeq = effectiveDisc;
        if (effectiveDisc > 0) {
          if (/#EXT-X-DISCONTINUITY-SEQUENCE:\d+/.test(out)) {
            out = out.replace(
              /#EXT-X-DISCONTINUITY-SEQUENCE:\d+/,
              "#EXT-X-DISCONTINUITY-SEQUENCE:" + effectiveDisc
            );
          } else if (/#EXT-X-MEDIA-SEQUENCE:\d+/.test(out)) {
            out = out.replace(
              /(#EXT-X-MEDIA-SEQUENCE:\d+)/,
              "$1\n#EXT-X-DISCONTINUITY-SEQUENCE:" + effectiveDisc
            );
          }
        }
        return out;
      }

      function emitBackup(m3u8Text) {
        const info = parseSeqInfo(m3u8Text);
        if (info.mediaSeq < 0) return m3u8Text;

        let emittedSeq = info.mediaSeq;
        if (lastEmittedSeq >= 0 && emittedSeq < lastEmittedSeq) {
          let matched = null;
          for (const item of info.segPdts) {
            if (pdtToSeq.has(item.pdt)) {
              matched = pdtToSeq.get(item.pdt) - item.idx;
              break;
            }
          }
          emittedSeq =
            matched !== null && matched >= lastEmittedSeq ? matched : lastEmittedSeq;
        }

        lastEmittedSeq = Math.max(lastEmittedSeq, emittedSeq);
        recordPdts(emittedSeq, info.segPdts);
        needsSiteRealign = true;
        return applySeqAndDisc(m3u8Text, emittedSeq, info.discSeq);
      }

      function emitSite(m3u8Text) {
        const info = parseSeqInfo(m3u8Text);
        if (info.mediaSeq < 0) return m3u8Text;

        if (needsSiteRealign) {
          let matchedBase = null;
          for (const item of info.segPdts) {
            if (pdtToSeq.has(item.pdt)) {
              matchedBase = pdtToSeq.get(item.pdt) - item.idx;
              break;
            }
          }
          if (matchedBase !== null && matchedBase >= info.mediaSeq) {
            siteSeqOffset = matchedBase - info.mediaSeq;
          } else if (info.liveSeq > info.mediaSeq) {
            siteSeqOffset = info.liveSeq - info.mediaSeq;
          } else if (lastEmittedSeq > info.mediaSeq) {
            siteSeqOffset = lastEmittedSeq - info.mediaSeq;
          } else {
            siteSeqOffset = 0;
          }
          needsSiteRealign = false;
        }

        let emittedSeq = info.mediaSeq + siteSeqOffset;
        if (lastEmittedSeq >= 0 && emittedSeq < lastEmittedSeq) {
          siteSeqOffset += lastEmittedSeq - emittedSeq;
          emittedSeq = lastEmittedSeq;
        }

        lastEmittedSeq = Math.max(lastEmittedSeq, emittedSeq);
        recordPdts(emittedSeq, info.segPdts);
        return applySeqAndDisc(m3u8Text, emittedSeq, info.discSeq);
      }

      return { reset, emitBackup, emitSite };
    }

    return {
      normalizePlaylistUrl,
      hasAdMarkers,
      hasMediaSegments,
      parseMasterPlaylist,
      selectBestVariants,
      stripAdSegments,
      stripAdTagsOnly,
      syncMediaSequence,
      buildSafeFallbackPlaylist,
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
          parseMasterPlaylist,
          selectBestVariants,
          stripAdTagsOnly,
          buildSafeFallbackPlaylist,
          createSequenceTracker,
        } = (${createHlsHelpers.toString()})();

        let guardDisabled = ${JSON.stringify(initialDisabled)};
        let gqlHeaders = ${JSON.stringify(initialHeaders)};
        let patSha256Hash = ${JSON.stringify(initialPatHash)};
        let currentChannel = ${JSON.stringify(initialChannel)};
        let backupPlaylistUrl = null;
        let backupHeight = 0;
        let lastBackupFetch = 0;
        let lastCleanPlaylist = "";
        let pendingBackupPromise = null;
        let wasAdActive = false;
        const masterVariantMap = new Map();
        const seqTracker = createSequenceTracker();

        bc.addEventListener("message", (ev) => {
          const data = ev.data;
          if (!data) return;
          if (data.type === "GQL_HEADERS" && data.headers) {
            gqlHeaders = { ...gqlHeaders, ...data.headers };
          } else if (data.type === "GQL_META" && data.sha256Hash) {
            patSha256Hash = data.sha256Hash;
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
            if (nextCh && nextCh !== currentChannel) {
              currentChannel = nextCh;
            }
            backupPlaylistUrl = null;
            backupHeight = 0;
            lastBackupFetch = 0;
            lastCleanPlaylist = "";
            pendingBackupPromise = null;
            wasAdActive = false;
            seqTracker.reset();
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
          const m = /\\/api\\/channel\\/hls\\/([^/?\\.]+)\\.m3u8/i.exec(url);
          return m ? m[1].toLowerCase() : "";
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
            { headers: buildAnonymousHeaders(strategy.clientId), body: templatePayload },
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
              const gqlRes = await nativeFetch("https://gql.twitch.tv/gql", {
                method: "POST",
                headers: attempt.headers,
                body: attempt.body,
              });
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

        async function fetchCleanBackupStream(channel, targetHeight) {
          if (!channel) return null;

          if (
            backupPlaylistUrl &&
            Date.now() - lastBackupFetch < 25000 &&
            (targetHeight === 0 || backupHeight === 0 || Math.abs(backupHeight - targetHeight) <= 360)
          ) {
            try {
              const cachedRes = await nativeFetch(backupPlaylistUrl, { cache: "no-store" });
              if (cachedRes.ok) {
                const txt = await cachedRes.text();
                if (!hasAdMarkers(txt) && hasMediaSegments(txt)) {
                  lastBackupFetch = Date.now();
                  return txt;
                }
              }
              backupPlaylistUrl = null;
            } catch {
              backupPlaylistUrl = null;
            }
          }

          for (const strategy of BACKUP_STRATEGIES) {
            try {
              const token = await fetchPlaybackToken(channel, strategy);
              if (!token) continue;

              const pRand = Math.floor(1000000 + Math.random() * 9000000);
              const usherUrl =
                "https://usher.ttvnw.net/api/channel/hls/" +
                encodeURIComponent(channel) +
                ".m3u8?allow_source=true&fast_bread=true&player_backend=mediaplayer&playlist_include_framerate=true&reassignments_supported=true&cdm=wv&transcode_mode=cbr_v1&p=" +
                pRand +
                "&sig=" +
                encodeURIComponent(token.signature) +
                "&token=" +
                encodeURIComponent(token.value);

              const masterRes = await nativeFetch(usherUrl, { cache: "no-store" });
              if (!masterRes.ok) continue;
              const masterText = await masterRes.text();
              const variants = parseMasterPlaylist(masterText);
              const candidates = selectBestVariants(variants, targetHeight);

              for (const candidate of candidates.slice(0, 3)) {
                const plRes = await nativeFetch(candidate.url, { cache: "no-store" });
                if (!plRes.ok) continue;
                const plText = await plRes.text();
                if (!hasAdMarkers(plText) && hasMediaSegments(plText)) {
                  backupPlaylistUrl = candidate.url;
                  backupHeight = candidate.height || 0;
                  lastBackupFetch = Date.now();
                  bc.postMessage({
                    type: "DEBUG",
                    msg:
                      "Stream limpo obtido via " +
                      strategy.platform +
                      "/" +
                      strategy.playerType +
                      (candidate.resolution ? " (" + candidate.resolution + ")" : ""),
                  });
                  return plText;
                }
              }
            } catch {
              // Try next strategy
            }
          }

          bc.postMessage({
            type: "DEBUG",
            msg: "Nenhum backup limpo disponível neste intervalo; aplicando fallback seguro.",
          });
          return null;
        }

        function getCleanBackupStream(channel, targetHeight) {
          if (pendingBackupPromise) return pendingBackupPromise;
          pendingBackupPromise = fetchCleanBackupStream(channel, targetHeight).finally(() => {
            pendingBackupPromise = null;
          });
          return pendingBackupPromise;
        }

        self.fetch = async function guardedWorkerFetch(input, init) {
          const resolvedInput = resolveRelative(input);
          const url = typeof resolvedInput === "string" ? resolvedInput : resolvedInput?.url ?? "";

          if (guardDisabled) {
            return nativeFetch(resolvedInput, init);
          }

          if (url.includes("usher.ttvnw.net/api/channel/hls/")) {
            const ch = extractChannelFromUsher(url);
            if (ch && ch !== currentChannel) {
              currentChannel = ch;
              backupPlaylistUrl = null;
              backupHeight = 0;
              lastBackupFetch = 0;
              lastCleanPlaylist = "";
              pendingBackupPromise = null;
              wasAdActive = false;
              masterVariantMap.clear();
              seqTracker.reset();
            }
            const masterRes = await nativeFetch(resolvedInput, init);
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

            if (hasAdMarkers(text)) {
              const variantInfo = masterVariantMap.get(normalizePlaylistUrl(url));
              const targetHeight = variantInfo?.height || 0;
              const cleanText = await getCleanBackupStream(currentChannel, targetHeight);
              wasAdActive = true;

              if (cleanText) {
                lastCleanPlaylist = cleanText;
                bc.postMessage({
                  type: "AD_STATE",
                  active: true,
                  fallbackMute: false,
                  label: "Bloqueando anúncio no momento",
                });
                // Preserve cleanText's genuine live EXT-X-MEDIA-SEQUENCE and track PDTs
                // so handing back to SITE when the preroll ends never drops sequence backward.
                const alignedBackup = seqTracker.emitBackup(stripAdTagsOnly(cleanText));
                return new Response(alignedBackup, {
                  status: 200,
                  headers: { "Content-Type": "application/vnd.apple.mpegurl" },
                });
              }

              bc.postMessage({
                type: "AD_STATE",
                active: true,
                fallbackMute: true,
                label: "Bloqueando anúncio...",
              });
              const fallbackPl = seqTracker.emitSite(
                buildSafeFallbackPlaylist(text, lastCleanPlaylist)
              );
              return new Response(fallbackPl, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers,
              });
            }

            if (hasMediaSegments(text)) {
              lastCleanPlaylist = text;
            }
            if (wasAdActive) {
              wasAdActive = false;
              bc.postMessage({ type: "AD_STATE", active: false, fallbackMute: false });
            }
            const alignedSite = seqTracker.emitSite(text);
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

  // Capture live GQL headers and PlaybackAccessToken persistedQuery sha256Hash
  const capturedGqlHeaders = {
    "client-id": CLIENT_ID,
  };
  let capturedPatHash = DEFAULT_PAT_HASH;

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
  window.fetch = function captureTwitchHeaders(input, init) {
    try {
      const url = typeof input === "string" ? input : input?.url ?? "";
      if (url.includes("gql.twitch.tv/gql")) {
        const rawHeaders = init?.headers ?? (input instanceof Request ? input.headers : null);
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
              lower === "client-version"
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
      setSwappingUi(false);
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

  // Fallback auto-mute and stall recovery state
  let savedMuteStates = new WeakMap();
  let mutedByFallback = false;
  let wasUiAdActive = false;
  let stallCheckTimer = null;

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
    const container =
      document.querySelector('[data-a-target="video-player"]') ||
      document.querySelector(".video-player__container");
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
      setSwappingUi(active, data.label);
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
    setSwappingUi(false);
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
