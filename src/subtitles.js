(() => {
  const L = globalThis.YSR;
  const synth = window.speechSynthesis;
  const ERRORS = {
    'no-captions': 'Video này không có phụ đề.',
    'no-player': 'Không tìm thấy trình phát video.',
    'no-token': 'Không lấy được phụ đề. Hãy bật CC trên video rồi thử lại.',
    'rate-limited': 'YouTube đang giới hạn lượt dịch phụ đề. Hãy thử lại sau vài phút.',
    empty: 'YouTube trả về phụ đề rỗng. Hãy tải lại trang.',
  };

  let settings = { ...L.DEFAULTS };
  let videoId = null;     // video có phụ đề đã tải hoặc đang tải
  let cues = [];
  let cueLang = '';
  let translated = false;
  let status = '';        // '' | 'loading' | 'ready' | 'error'
  let errorText = '';
  let last = -1;          // câu vừa đọc
  let replay = false;     // đọc lại từ đầu câu sau khi tạm dừng
  let speaking = null;    // { utterance, startedAt }
  let resumeAt = 0;       // chưa đọc câu tiếp trước mốc này, để nghỉ ở cuối câu
  let loadId = 0;
  let ducked = null;      // { video, original, value }
  let unduckTimer = 0;
  let button = null;
  let previewButton = null;
  let panel = null;       // bảng xem trước phụ đề
  let activeRow = -1;
  const measuredCps = new Map(); // voiceURI -> số ký tự/giây đo được ở rate 1

  // Player có thể tạo thẻ <video> mới (vd. sau quảng cáo) và bỏ lại thẻ cũ: ưu tiên thẻ đang phát.
  const getVideo = () => {
    const videos = [...document.querySelectorAll('#movie_player video')];
    return videos.find((v) => !v.paused && !v.ended) || videos[0] || null;
  };
  const adShowing = () => !!document.querySelector('#movie_player.ad-showing');
  const currentVideoId = () => (location.pathname === '/watch'
    ? new URLSearchParams(location.search).get('v') : null);

  // ---------- Giao diện ----------
  function toast(text) {
    const host = document.getElementById('movie_player');
    if (!host) return;
    host.querySelector('.ysr-toast')?.remove();
    const el = document.createElement('div');
    el.className = 'ysr-toast';
    el.textContent = text;
    host.append(el);
    setTimeout(() => el.remove(), 4500);
  }

  function createButton(icon, onClick) {
    const el = document.createElement('button');
    el.className = 'ytp-button ysr-button';
    // Icon viền trắng để nổi trên nền đen của trình phát.
    const img = new Image(26, 26);
    img.src = chrome.runtime.getURL(`icons/${icon}.svg`);
    img.alt = '';
    el.append(img);
    el.addEventListener('click', onClick);
    return el;
  }

  function setPressed(el, on, title) {
    if (el.getAttribute('aria-pressed') === String(on)) return;
    el.setAttribute('aria-pressed', String(on));
    el.title = title;
    el.setAttribute('aria-label', title);
  }

  function renderButtons() {
    if (!button?.isConnected) {
      const bar = document.querySelector('#movie_player .ytp-right-controls-left')
        || document.querySelector('#movie_player .ytp-right-controls');
      if (!bar) return;
      previewButton?.remove();
      button = createButton('player', () => chrome.storage.local.set({ enabled: !settings.enabled }));
      previewButton = createButton('preview', () => (panel ? closePanel() : openPanel()));
      previewButton.classList.add('ysr-preview-button');
      bar.prepend(button, previewButton);
    }
    setPressed(button, settings.enabled, settings.enabled ? 'Tắt đọc phụ đề' : 'Bật đọc phụ đề');
    setPressed(previewButton, !!panel, panel ? 'Đóng xem trước phụ đề' : 'Xem trước phụ đề');
  }

  // ---------- Xem trước phụ đề ----------
  function openPanel() {
    const host = document.getElementById('movie_player');
    if (!host) return;
    if (status === 'error') reset(); // tick() sẽ tải lại
    panel = document.createElement('div');
    panel.className = 'ysr-panel';
    const head = document.createElement('div');
    head.className = 'ysr-panel-head';
    const close = document.createElement('button');
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Đóng');
    close.addEventListener('click', closePanel);
    head.append(document.createElement('span'), close);
    const list = document.createElement('div');
    list.className = 'ysr-panel-list';
    list.addEventListener('click', (e) => {
      const cue = cues[e.target.closest('.ysr-row')?.dataset.index];
      const video = getVideo();
      if (!cue || !video || adShowing()) return;
      video.currentTime = cue.start;
      highlightRow();
    });
    panel.append(head, list);
    // Không để thao tác trong bảng lọt xuống trình phát (tạm dừng, toàn màn hình, chỉnh âm lượng).
    for (const type of ['click', 'dblclick', 'mousedown', 'wheel', 'keydown']) {
      panel.addEventListener(type, (e) => e.stopPropagation());
    }
    host.append(panel);
    renderPanel();
    renderButtons();
  }

  function closePanel() {
    panel?.remove();
    panel = null;
    renderButtons();
  }

  function renderPanel() {
    if (!panel) return;
    activeRow = -1;
    const [title, list] = [panel.querySelector('.ysr-panel-head span'), panel.querySelector('.ysr-panel-list')];
    title.textContent = cues.length ? `Phụ đề (${cues.length} câu)` : 'Phụ đề';
    if (!cues.length) {
      list.textContent = { ready: 'Phụ đề không có nội dung.', error: errorText }[status] || 'Đang tải phụ đề…';
      return;
    }
    list.replaceChildren(...cues.map((cue, index) => {
      const row = document.createElement('button');
      row.className = 'ysr-row';
      row.dataset.index = index;
      const time = document.createElement('span');
      time.className = 'ysr-time';
      time.textContent = `${L.formatTime(cue.start)} – ${L.formatTime(cue.end)}`;
      const text = document.createElement('span');
      text.textContent = cue.text;
      row.append(time, text);
      return row;
    }));
    highlightRow();
  }

  // Tô sáng câu ứng với vị trí video; đang rê chuột trong bảng thì không tự cuộn.
  function highlightRow() {
    const video = getVideo();
    if (!panel || !cues.length || !video || adShowing()) return;
    const index = L.indexAt(cues, video.currentTime + 0.05);
    if (index === activeRow) return;
    const list = panel.querySelector('.ysr-panel-list');
    list.children[activeRow]?.classList.remove('ysr-active');
    activeRow = index;
    const row = list.children[index];
    if (!row) return;
    row.classList.add('ysr-active');
    if (!list.matches(':hover')) {
      list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    }
  }

  // ---------- Âm lượng video ----------
  function duck(video) {
    clearTimeout(unduckTimer);
    if (ducked) return;
    const value = video.volume * settings.videoVolume;
    ducked = { video, original: video.volume, value };
    video.volume = value;
  }

  function unduck() {
    clearTimeout(unduckTimer);
    if (!ducked) return;
    // Nếu người dùng đã tự chỉnh âm lượng trong lúc đọc thì giữ nguyên.
    if (Math.abs(ducked.video.volume - ducked.value) < 0.01) ducked.video.volume = ducked.original;
    ducked = null;
  }

  // ---------- Đọc ----------
  function stopSpeaking() {
    resumeAt = 0;
    if (speaking) {
      speaking = null; // xoá trước để các sự kiện do cancel() sinh ra bị bỏ qua
      synth.cancel();
    }
    unduck();
  }

  function speak(index, video) {
    const cue = cues[index];
    const voice = L.pickVoice(synth.getVoices(), cueLang, settings.voiceURI);
    if (!voice) return;

    const from = replay ? cue.start : video.currentTime;
    replay = false;
    const seconds = L.availableTime(cues, index, from) / (video.playbackRate || 1);
    const cps = measuredCps.get(voice.voiceURI) || L.defaultCps(cue.text);

    const utterance = new SpeechSynthesisUtterance(cue.text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.volume = settings.voiceVolume;
    utterance.rate = L.pickRate(cue.text, seconds, cps, settings.rate, settings.maxRate);

    const job = { utterance, startedAt: Date.now(), began: 0 };
    utterance.onstart = () => { job.began = performance.now(); };
    utterance.onend = () => {
      if (speaking !== job) return;
      const elapsed = (performance.now() - job.began) / 1000;
      if (job.began && elapsed > 0.8) {
        const measured = L.clamp(cue.text.length / elapsed / utterance.rate, 2, 40);
        measuredCps.set(voice.voiceURI, cps * 0.7 + measured * 0.3);
      }
      speaking = null;
      unduckTimer = setTimeout(unduck, 500);
      // Đang trễ so với video thì đọc tiếp luôn, không nghỉ thêm.
      const next = cues[index + 1];
      const late = next && video.currentTime > next.start + 1;
      const pause = late ? 0 : L.pauseAfter(cue.text);
      resumeAt = performance.now() + pause;
      if (pause) setTimeout(tick, pause + 5); else tick();
    };
    utterance.onerror = (e) => {
      if (speaking !== job) return;
      speaking = null;
      unduck();
      if (e.error === 'not-allowed') {
        last = index - 1;
        toast('Hãy bấm vào trang một lần để trình duyệt cho phép đọc.');
      }
    };

    last = index;
    speaking = job;
    duck(video);
    synth.speak(utterance);
  }

  // ---------- Tải phụ đề ----------
  function requestCaptions(id, lang) {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => finish({ error: 'unknown' }), 150000);
      function finish(message) {
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        if (message.error) reject(new Error(message.error));
        else resolve(message.result);
      }
      function onMessage(event) {
        if (event.source === window && event.data?.type === 'ysr:response'
            && event.data.id === requestId) finish(event.data);
      }
      window.addEventListener('message', onMessage);
      window.postMessage({ type: 'ysr:request', id: requestId, videoId: id, lang }, location.origin);
    });
  }

  function reset() {
    loadId++;
    stopSpeaking();
    videoId = null;
    status = '';
    cues = [];
    last = -1;
    replay = false;
    renderPanel();
  }

  // Tải sẵn cả khi chưa bật đọc; lúc đó không hiện thông báo nào.
  async function load(id) {
    reset();
    videoId = id;
    status = 'loading';
    const mine = loadId;
    try {
      const result = await requestCaptions(id, settings.lang);
      if (mine !== loadId) return;
      cues = L.parseCues(result.data);
      cueLang = result.lang;
      translated = result.translated;
      status = 'ready';
      renderPanel();
      if (settings.enabled) startReading();
    } catch (e) {
      if (mine !== loadId) return;
      status = 'error';
      errorText = ERRORS[e.message] || 'Không tải được phụ đề.';
      renderPanel();
      if (settings.enabled) toast(errorText);
    }
  }

  function startReading() {
    if (!cues.length) return toast('Phụ đề không có nội dung để đọc.');
    seekTo(getVideo()?.currentTime || 0);
    if (!L.pickVoice(synth.getVoices(), cueLang)) {
      return toast(`Máy chưa có giọng đọc cho ngôn ngữ "${cueLang}". Hãy cài thêm trong cài đặt hệ thống.`);
    }
    toast(translated ? `Đang đọc phụ đề (tự động dịch sang "${cueLang}")` : 'Đang đọc phụ đề');
  }

  function onToggle() {
    if (!settings.enabled) stopSpeaking();
    else if (status === 'ready') startReading();
    else if (status === 'loading') toast('Đang tải phụ đề…');
    else if (status === 'error') reset(); // tick() sẽ tải lại
  }

  // Đọc tiếp từ t; câu đã qua quá nửa thì chờ câu sau.
  function seekTo(t) {
    const i = L.indexAt(cues, t);
    const cue = cues[i];
    last = cue && t > (cue.start + cue.end) / 2 ? i : i - 1;
    replay = false;
  }

  // ---------- Đồng bộ ----------
  function tick() {
    renderButtons();
    const id = currentVideoId();
    if (panel && !id) closePanel();
    highlightRow();
    const video = getVideo();
    if (id !== videoId) {
      if (videoId) reset();
      // Tab mở ngầm chưa xem tới thì khoan tải, để đỡ bị YouTube giới hạn lượt.
      if (id && (!document.hidden || (video && !video.paused))) load(id);
      return;
    }
    if (!settings.enabled || !video || !cues.length) return;
    if (adShowing()) { stopSpeaking(); return; }
    if (video.paused || video.ended || video.seeking) return;
    // Bộ đọc dùng chung cho cả trình duyệt nên có thể bị nơi khác tạm dừng.
    if (synth.paused) synth.resume();
    if (speaking) {
      // Chrome thỉnh thoảng không bắt đầu hoặc không báo kết thúc: tự gỡ kẹt.
      const limit = speaking.began ? 30000 : 5000;
      if (Date.now() - speaking.startedAt > limit) stopSpeaking();
      return;
    }
    if (performance.now() < resumeAt) return;
    // Mốc thời gian có thể nhảy vọt quanh quảng cáo; không để kẹt ở câu phía sau.
    if (last > L.indexAt(cues, video.currentTime)) seekTo(video.currentTime);
    const next = L.nextCue(cues, video.currentTime, last);
    if (next >= 0) speak(next, video);
  }

  // Sự kiện media không nổi bọt nên phải bắt ở pha capture.
  const onVideo = (type, handler) => document.addEventListener(type, (e) => {
    if (e.target === getVideo() && !adShowing()) handler(e.target);
  }, true);
  onVideo('pause', () => {
    if (!speaking) return;
    stopSpeaking();
    last -= 1; // đọc lại câu đang dở khi phát tiếp
    replay = true;
  });
  onVideo('timeupdate', () => tick()); // timer bị trình duyệt làm chậm khi tab chạy nền
  onVideo('seeking', () => stopSpeaking());
  onVideo('seeked', (video) => { stopSpeaking(); seekTo(video.currentTime); });

  window.addEventListener('pagehide', stopSpeaking);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      settings[key] = newValue ?? L.DEFAULTS[key];
    }
    if (changes.lang) reset();
    if (changes.enabled) onToggle();
    tick();
  });

  chrome.storage.local.get(L.DEFAULTS).then((stored) => {
    settings = stored;
    synth.getVoices(); // kích hoạt việc nạp danh sách giọng
    setInterval(tick, 200);
  });
})();
