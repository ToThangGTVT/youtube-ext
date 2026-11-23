// TubeTick — đếm thời gian mở YouTube trong ngày + nút Picture-in-Picture + nút lặp video
(() => {
  'use strict';

  const STORAGE_KEY = 'yt-timer';
  const BUTTON_ID = 'timmer-yt-id';
  const LOOP_BUTTON_ID = 'loop-yt-id';
  const LOOP_KEY = 'yt-loop';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Icon MdRepeat (Material Design) trong react-icons — viewBox 0 0 24 24
  const REPEAT_ICON_PATH =
    'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z';
  // Tab bị ẩn có thể bị trình duyệt giãn setInterval tới ~1 phút.
  // Khoảng trống lớn hơn mức này (vd: máy sleep) thì không cộng vào.
  const MAX_GAP_MS = 70 * 1000;

  const today = () => new Date().toDateString();

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (data && typeof data.seconds === 'number') return data;
    } catch (_) {}
    return { day: today(), seconds: 0, lastTick: 0 };
  }

  function save(data) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  const pad = (n) => String(n).padStart(2, '0');

  function format(total) {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  // Mỗi tick đọc lại từ localStorage và cộng theo thời gian thực đã trôi qua,
  // nên mở nhiều tab YouTube cùng lúc cũng không bị đếm gấp đôi.
  function tick() {
    const now = Date.now();
    const data = load();

    if (data.day !== today()) {
      data.day = today();
      data.seconds = 0;
      data.lastTick = now;
    } else {
      const gap = now - (data.lastTick || 0);
      if (gap >= 950 && gap <= MAX_GAP_MS) {
        const add = Math.round(gap / 1000);
        data.seconds += add;
        data.lastTick += add * 1000;
      } else if (gap > MAX_GAP_MS || gap < 0) {
        data.lastTick = now;
      }
    }

    save(data);
    render(data.seconds);
  }

  // Ưu tiên player chính (trang xem video / Shorts). Không lấy bừa <video> đầu tiên
  // vì YouTube còn có video preview khi hover thumbnail (cũng mang class html5-main-video).
  const getVideo = () =>
    document.querySelector('#movie_player video') ||
    document.querySelector('#shorts-player video') ||
    document.querySelector('ytd-player video') ||
    document.querySelector('video');

  function togglePiP() {
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
      return;
    }
    const video = getVideo();
    if (!video) return;
    video.requestPictureInPicture().catch((err) => {
      console.warn('[TubeTick] Không bật được PiP:', err);
    });
  }

  function createButton() {
    const btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.className = 'timmer-yt';
    btn.title = 'Thời gian xem hôm nay — bấm để bật/tắt Picture-in-Picture';
    btn.textContent = format(load().seconds);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePiP();
    });
    return btn;
  }

  // Trạng thái lặp lưu toàn cục trong localStorage: mở video mới, reload trang
  // hay mở tab YouTube khác đều giữ nguyên bật/tắt.
  const isLoopOn = () => localStorage.getItem(LOOP_KEY) === '1';

  function toggleLoop() {
    localStorage.setItem(LOOP_KEY, isLoopOn() ? '0' : '1');
    applyLoop();
  }

  // Ép video hiện tại theo trạng thái đã lưu (YouTube có thể reset loop khi chuyển video).
  function applyLoop() {
    const on = isLoopOn();
    const video = getVideo();
    if (video && video.loop !== on) video.loop = on;
    syncLoopButton(on);
  }

  function syncLoopButton(on) {
    const btn = document.getElementById(LOOP_BUTTON_ID);
    if (!btn) return;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Đang lặp video — bấm để tắt' : 'Lặp lại video';
  }

  function createLoopButton() {
    const btn = document.createElement('button');
    btn.id = LOOP_BUTTON_ID;
    btn.className = 'loop-yt';

    // Dựng SVG bằng DOM API (YouTube bật Trusted Types nên không dùng innerHTML).
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', REPEAT_ICON_PATH);
    svg.appendChild(path);
    btn.appendChild(svg);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleLoop();
    });
    return btn;
  }

  // YouTube là SPA, masthead có thể render lại → kiểm tra và gắn lại nút nếu mất.
  function ensureButtons() {
    const logo =
      document.querySelector('ytd-masthead #start #logo') ||
      document.querySelector('ytd-masthead #logo');
    if (!logo) return;
    if (!document.getElementById(BUTTON_ID)) logo.appendChild(createButton());
    if (!document.getElementById(LOOP_BUTTON_ID)) logo.appendChild(createLoopButton());
  }

  function render(seconds) {
    ensureButtons();
    const btn = document.getElementById(BUTTON_ID);
    if (btn) btn.textContent = format(seconds);
    applyLoop();
  }

  // Khởi tạo: bỏ qua khoảng thời gian từ lần đóng tab trước tới giờ.
  const init = load();
  if (Date.now() - (init.lastTick || 0) > MAX_GAP_MS) {
    init.lastTick = Date.now();
    save(init);
  }

  // Video mới vừa load (chuyển video trong SPA) → áp trạng thái lặp ngay, không chờ tick.
  // Sự kiện media không bubble nên phải bắt ở capture phase.
  document.addEventListener('loadedmetadata', applyLoop, true);

  ensureButtons();
  tick();
  setInterval(tick, 1000);
})();
