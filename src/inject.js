// Chạy trong context của trang (MAIN world) để dùng được API của player.
// YouTube yêu cầu token "pot" khi tải phụ đề, nên ta bắt URL mà chính player gọi
// rồi mượn các tham số đó để tải bản phụ đề mình cần.
(() => {
  const captured = new Map(); // videoId -> URL timedtext player đã gọi
  const nativeFetch = window.fetch;

  function capture(raw) {
    try {
      const url = new URL(raw, location.origin);
      if (url.pathname === '/api/timedtext' && url.searchParams.get('v')) {
        captured.set(url.searchParams.get('v'), url);
      }
    } catch { /* URL không hợp lệ: bỏ qua */ }
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    capture(url);
    return nativeOpen.apply(this, arguments);
  };
  window.fetch = function (input) {
    capture(input instanceof Request ? input.url : input);
    return nativeFetch.apply(this, arguments);
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = fn();
      if (value) return value;
      if (Date.now() > deadline) return null;
      await sleep(150);
    }
  }

  const fail = (code) => Object.assign(new Error(code), { code });
  const base = (lang) => lang.toLowerCase().split('-')[0];
  const player = () => document.getElementById('movie_player');
  const adShowing = () => player()?.classList.contains('ad-showing');

  function pickTrack(tracks, lang) {
    const manual = tracks.filter((t) => t.kind !== 'asr');
    const auto = tracks.filter((t) => t.kind === 'asr');
    const inLang = (list, l) => list.find((t) => base(t.languageCode) === base(l));
    if (lang !== 'original') {
      const exact = inLang(manual, lang) || inLang(auto, lang);
      if (exact) return exact;
    }
    // Track tự động luôn đúng ngôn ngữ nói, nên bản thủ công cùng ngôn ngữ là tốt nhất.
    return (auto[0] && inLang(manual, auto[0].languageCode))
      || inLang(manual, 'en') || manual[0] || auto[0];
  }

  // Bật CC trong chốc lát để player tự gọi timedtext, sau đó trả về như cũ.
  async function captureUrl(videoId) {
    if (captured.has(videoId)) return captured.get(videoId);
    const button = await waitFor(() => document.querySelector('.ytp-subtitles-button'), 10000);
    if (!button) throw fail('no-player');
    const isOn = () => button.getAttribute('aria-pressed') === 'true';
    const wasOn = isOn();
    if (wasOn) {
      // CC đang bật: player có thể sắp tự gọi, chờ một chút trước khi can thiệp.
      const url = await waitFor(() => captured.get(videoId), 2000);
      if (url) return url;
      button.click();
      await sleep(200);
    }
    // CC vốn đang tắt thì giấu phụ đề đi để người xem không thấy nháy.
    if (!wasOn) player()?.classList.add('ysr-capturing');
    let url;
    try {
      button.click();
      url = await waitFor(() => captured.get(videoId), 8000);
      if (isOn() !== wasOn) button.click();
    } finally {
      setTimeout(() => player()?.classList.remove('ysr-capturing'), 300);
    }
    if (!url) throw fail('no-token');
    return url;
  }

  async function getCaptions(videoId, lang) {
    const response = await waitFor(() => {
      const r = player()?.getPlayerResponse?.();
      return r?.videoDetails?.videoId === videoId && !adShowing() ? r : null;
    }, 120000);
    if (!response) throw fail('no-player');

    const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!tracks?.length) throw fail('no-captions');

    const track = pickTrack(tracks, lang);
    const seen = await captureUrl(videoId);
    const url = new URL(track.baseUrl, location.origin);
    for (const [key, value] of seen.searchParams) {
      if (!['lang', 'kind', 'name', 'tlang'].includes(key) && !url.searchParams.has(key)) {
        url.searchParams.set(key, value);
      }
    }
    url.searchParams.set('fmt', 'json3');
    const translate = lang !== 'original' && base(track.languageCode) !== base(lang);
    if (translate) url.searchParams.set('tlang', lang);

    for (let attempt = 0; ; attempt++) {
      const res = await nativeFetch.call(window, url.href);
      const text = res.ok ? await res.text() : '';
      if (text) {
        return { data: JSON.parse(text), lang: translate ? lang : track.languageCode, translated: translate };
      }
      if (attempt >= 2) {
        captured.delete(videoId); // token có thể đã hết hạn
        throw fail(res.status === 429 ? 'rate-limited' : 'empty');
      }
      await sleep(1500 * (attempt + 1));
    }
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.data?.type !== 'ysr:request') return;
    const { id, videoId, lang } = event.data;
    let reply;
    try {
      reply = { result: await getCaptions(videoId, lang) };
    } catch (e) {
      reply = { error: e.code || 'unknown' };
    }
    window.postMessage({ type: 'ysr:response', id, ...reply }, location.origin);
  });
})();
