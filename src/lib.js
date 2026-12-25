// Logic thuần (không đụng DOM), dùng chung cho extension và test.
(function (root) {
  const DEFAULTS = {
    enabled: false,
    lang: 'vi',       // mã ngôn ngữ, hoặc 'original' để không dịch
    voiceURI: '',     // rỗng = tự chọn
    rate: 1.1,        // tốc độ đọc tối thiểu
    maxRate: 1.8,     // tăng tối đa tới mức này khi câu dài hơn thời gian cho phép
    voiceVolume: 1,
    videoVolume: 0.3, // phần âm lượng video còn lại khi đang đọc
  };

  const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
  const SENTENCE_END = /[.!?…。！？]["'”’»)\]]*$/;
  const CLAUSE_END = /[,;:、，；：]["'”’»)\]]*$/;
  const PUNCTUATION = /[.!?…。！？,;:、，；：]+["'”’»)\]]*/g;
  const ABBREVIATION = /^(tp|tx|ths|ts|pgs|gs|bs|ks|mr|mrs|ms|dr|prof|st|vs|jr|sr|no)$/i;
  const MAX_GAP = 0.6, MAX_DURATION = 8, MAX_CHARS = 140;
  const MIN_SENTENCE = 12; // câu ngắn hơn ("Vâng.") được đọc liền với câu sau
  const MIN_CLAUSE = 20;   // không tách một vế quá ngắn ra khỏi câu dài
  const MIN_GUESS = 40;    // phụ đề không dấu câu: đủ dài mới coi từ mở đầu là câu mới
  const MAX_GAP_IN_SENTENCE = 1.5; // phụ đề có dấu câu: câu chưa hết thì vẫn nối qua khoảng lặng này
  // Từ thường mở đầu câu mới, và từ nối chỉ nên ngắt khi câu quá dài.
  const words = (list) => new RegExp(`(?<=\\S) (?=(?:${list})(?: |$))`, 'giu');
  const OPENERS = words('nhưng|tuy nhiên|vì vậy|vì thế|do đó|sau đó|tiếp theo|bây giờ|ngoài ra|thực ra|được rồi|xin chào|ví dụ'
    + '|và (?:sau đó|bây giờ|tôi|chúng ta|chúng tôi|bạn|đó là|điều)'
    + '|but|however|okay|(?:and|so|now) (?:then|now|i|we|you|he|she|it|they|this|that|let\'s)');
  const CONNECTORS = words('và|vì|bởi vì|nên|nếu|khi|thì|mà|để|rồi|hoặc|trong khi|and|or|because|if|when|then|so|which|where|while');
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const baseLang = (l) => l.toLowerCase().split(/[-_]/)[0];

  // Bỏ nhiễu và chuẩn hoá dấu câu: giọng đọc chỉ nghỉ khi dấu câu viết đúng quy cách.
  function cleanText(text) {
    return text
      .replace(/<[^>]*>/g, ' ')
      .replace(/\[[^\]]*\]|【[^】]*】/g, ' ') // [Âm nhạc], [Applause]
      .replace(/[♪♫\u200b\ufeff]|>>+/g, ' ')
      .replace(/([\p{L}\p{N}])[^\S\n]*\n\s*[-–—]\s*(?=\p{L})/gu, '$1. ') // "- A\n- B": đổi người nói
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[-–—]+\s*(?=\p{L})/u, '')
      .replace(/([.!?…]["'”’)\]]*) [-–—]+ ?(?=\p{L})/gu, '$1 ')
      .replace(/\.{2,}/g, '…')
      .replace(/([,;:!?])[,;:!?]+/g, '$1')
      .replace(/ +(?=[,;:!?.…]+(?: |$))/g, '')
      .replace(/(\p{L})([,;!?…])(?=\p{L})/gu, '$1$2 ')
      .replace(/(\p{Ll}{2}\.)(?=\p{Lu}[\p{Ll} ])/gu, '$1 ')
      .replace(/([^\s,;:]) [-–—]+ (?=(\S))/g, (m, a, b) => (/\d/.test(a) && /\d/.test(b) ? m : `${a}, `))
      .replace(/(\p{L})—(?=\p{L})/gu, '$1, ');
  }

  function join(a, b) {
    if (/^[,;:!?.…]+( |$)/.test(b)) return a + b;
    return CJK.test(a.slice(-1)) && CJK.test(b[0]) ? a + b : `${a} ${b}`;
  }

  // Phụ đề tự động (bản gốc) có thời điểm của từng từ: tách dòng ở chỗ người nói ngừng.
  function timedLines(event, start) {
    const lines = [];
    let previous = 0;
    for (const seg of event.segs) {
      const text = cleanText(seg.utf8 || '');
      if (!text) continue;
      const at = start + (seg.tOffsetMs || 0) / 1000;
      const line = lines[lines.length - 1];
      if (line && at - previous <= MAX_GAP + 0.3) {
        line.text = join(line.text, text);
        line.end = at + 0.3;
      } else {
        lines.push({ start: at, end: at + 0.3, text });
      }
      previous = at;
    }
    return lines;
  }

  // json3 -> [{ start, end, text }] (giây), mỗi phần tử là một câu để đọc liền mạch.
  function parseCues(json) {
    const raw = [];
    for (const e of json?.events || []) {
      if (!e.segs || e.aAppend) continue;
      const start = (e.tStartMs || 0) / 1000;
      const lines = e.segs.some((s) => s.tOffsetMs) ? timedLines(e, start) : [{
        start, end: start + (e.dDurationMs || 0) / 1000, text: cleanText(e.segs.map((s) => s.utf8 || '').join('')),
      }];
      raw.push(...lines.filter((line) => /[\p{L}\p{N}]/u.test(line.text)));
    }
    raw.sort((a, b) => a.start - b.start);

    const length = raw.reduce((sum, line) => sum + line.text.length, 0);
    const stops = raw.reduce((sum, line) => sum + (line.text.match(/[.!?…。！？](?=\s|$)|[。！？]/g) || []).length, 0);
    const punctuated = stops * 300 >= length;

    // Nối các dòng liền nhau thành một đoạn, nhớ vị trí từng dòng để suy ra thời gian.
    const runs = [];
    raw.forEach((cue, i) => {
      // Phụ đề tự động hiển thị chồng nhau hai dòng: cắt tại lúc dòng sau bắt đầu.
      const next = raw[i + 1];
      const end = next ? Math.min(cue.end, Math.max(next.start, cue.start)) : cue.end;
      let run = runs[runs.length - 1];
      const gap = run ? cue.start - run.lines[run.lines.length - 1].end : Infinity;
      const unfinished = punctuated && run && !SENTENCE_END.test(run.text.slice(-8)) && /^\p{Ll}/u.test(cue.text);
      if (gap > (unfinished ? MAX_GAP_IN_SENTENCE : MAX_GAP)) {
        run = { text: '', lines: [], punctuated };
        runs.push(run);
      }
      run.text = run.text ? join(run.text, cue.text) : cue.text;
      run.lines.push({ from: run.text.length - cue.text.length, to: run.text.length, start: cue.start, end });
    });
    return runs.flatMap(splitRun);
  }

  // Các điểm có thể ngắt: 3 = hết câu, 2.5 = đoán là hết câu, 2 = hết vế câu,
  // 1.5 = trước từ nối, 1 = hết dòng phụ đề.
  function findBreaks({ text, lines, punctuated }) {
    const breaks = new Map(lines.map((line) => [line.to, 1]));
    for (const m of text.matchAll(CONNECTORS)) breaks.set(m.index, 1.5);
    if (!punctuated) for (const m of text.matchAll(OPENERS)) breaks.set(m.index, 2.5);
    let sentence = 0;
    for (const m of text.matchAll(PUNCTUATION)) {
      const at = m.index + m[0].length;
      const wide = /[。！？、，；：]/.test(m[0]);
      if (!wide && at < text.length && text[at] !== ' ') continue; // 3.5, 10:30, youtube.com
      const next = text.slice(at).match(/[\p{L}\p{N}]/u)?.[0] || '';
      let level = /[.!?…。！？]/.test(m[0]) ? 3 : 2;
      if (m[0].includes('…') && /\p{Ll}/u.test(next)) level = 2; // ngập ngừng giữa câu
      if (m[0][0] === '.') {
        const word = text.slice(sentence, m.index).match(/[^\s("'“‘]*$/)[0];
        const listNumber = /^\s*\d+$/.test(text.slice(sentence, m.index));
        const dotted = word.includes('.') && !/\p{Lu}/u.test(next); // v.v., a.m.
        if (listNumber || dotted || ABBREVIATION.test(word) || /^\p{Lu}$/u.test(word)) continue;
      }
      breaks.set(at, level);
      if (level === 3) sentence = at;
    }
    return [...breaks].map(([at, level]) => ({ at, level })).sort((a, b) => a.at - b.at);
  }

  // Tách một đoạn thành từng câu; câu quá dài thì ngắt ở dấu phẩy, bất đắc dĩ mới ngắt ở cuối dòng.
  function splitRun(run) {
    const { text, lines } = run;
    const time = (line, at) => line.start + (line.end - line.start) * (at - line.from) / (line.to - line.from);
    const lineAt = (at) => { // dòng đầu tiên có to >= at
      let lo = 0, hi = lines.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].to >= at) hi = mid; else lo = mid + 1;
      }
      return lines[lo];
    };
    const startAt = (at) => { const line = lineAt(at + 1); return time(line, Math.max(at, line.from)); };
    const endAt = (at) => { const line = lineAt(at); return time(line, Math.max(at, line.from)); };
    const skipSpace = (at) => (text[at] === ' ' ? at + 1 : at);

    const cues = [];
    let from = 0;
    let pending = [];
    const emit = (at) => {
      let spoken = text.slice(from, at);
      // Viết hoa đầu câu, nếu không giọng đọc sẽ bỏ qua dấu chấm phía trước.
      for (const b of pending) {
        const i = skipSpace(b.at) - from;
        if (b.level === 3 && b.at < at && /^\p{Ll}(?!\p{Lu})/u.test(spoken.slice(i))) {
          const upper = spoken[i].toUpperCase();
          if (upper.length === 1) spoken = spoken.slice(0, i) + upper + spoken.slice(i + 1);
        }
      }
      cues.push({ start: startAt(from), end: endAt(at), text: spoken });
      from = skipSpace(at);
      pending = pending.filter((b) => b.at > at);
    };

    for (const b of findBreaks(run)) {
      while (pending.length && (b.at - from > MAX_CHARS || endAt(b.at) - startAt(from) > MAX_DURATION)) {
        const best = pending.filter((p) => p.level === 3).pop()
          || pending.filter((p) => p.level >= 2 && p.at - from >= MIN_CLAUSE).pop()
          || pending.filter((p) => p.level === 1.5 && p.at - from >= MIN_CLAUSE).pop()
          || pending[pending.length - 1];
        emit(best.at);
      }
      pending.push(b);
      const enough = { 3: MIN_SENTENCE, 2.5: MIN_GUESS }[b.level];
      if (b.at - from >= enough) emit(b.at);
    }
    if (from < text.length) emit(text.length);
    return cues;
  }

  // Số mili giây nghỉ thêm sau khi đọc xong (giọng đọc đã tự có khoảng lặng ngắn ở cuối).
  function pauseAfter(text) {
    if (SENTENCE_END.test(text)) return 250;
    return CLAUSE_END.test(text) ? 80 : 0;
  }

  // Vị trí câu cuối cùng đã bắt đầu tại thời điểm t, hoặc -1.
  function indexAt(cues, t) {
    let lo = 0, hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) lo = mid + 1; else hi = mid;
    }
    return lo - 1;
  }

  // Câu cần đọc lúc này, hoặc -1. `last` là câu vừa đọc.
  // Cho phép trễ tối đa 2 giây; trễ hơn thì bỏ câu để bắt kịp video.
  function nextCue(cues, t, last) {
    const current = indexAt(cues, t);
    for (let i = Math.max(last + 1, 0); i <= current; i++) {
      if (cues[i].end + 2 >= t) return i;
    }
    return -1;
  }

  // Số giây (theo thời gian video) có thể dùng để đọc câu i tính từ t.
  function availableTime(cues, i, t) {
    const limit = cues[i].end + 2;
    const end = cues[i + 1] ? Math.min(limit, cues[i + 1].start) : limit;
    return Math.max(0.3, end - t);
  }

  // 65.32 -> "1:05.3", 3725 -> "1:02:05.0"
  function formatTime(seconds) {
    const tenths = Math.round(Math.max(0, seconds) * 10);
    const h = Math.floor(tenths / 36000), m = Math.floor(tenths / 600) % 60;
    const s = ((tenths % 600) / 10).toFixed(1).padStart(4, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  function defaultCps(text) { return CJK.test(text) ? 5 : 15; }

  function pickRate(text, seconds, cps, min, max) {
    return clamp(text.length / (cps * seconds), min, Math.max(min, max));
  }

  function pickVoice(voices, lang, voiceURI) {
    const matching = voices.filter((v) => baseLang(v.lang) === baseLang(lang));
    return matching.find((v) => v.voiceURI === voiceURI)
      || matching.find((v) => v.default) || matching[0] || null;
  }

  const api = { DEFAULTS, clamp, baseLang, cleanText, parseCues, indexAt, nextCue,
    availableTime, defaultCps, pickRate, pickVoice, pauseAfter, formatTime };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YSR = api;
})(globalThis);
