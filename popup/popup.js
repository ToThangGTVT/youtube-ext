const L = globalThis.YSR;
const $ = (id) => document.getElementById(id);
const RANGES = ['rate', 'maxRate', 'voiceVolume', 'videoVolume'];
const SAMPLES = {
  vi: 'Xin chào, đây là giọng đọc phụ đề.',
  ko: '안녕하세요, 자막 음성입니다.',
  ja: 'こんにちは、字幕の音声です。',
  zh: '你好，这是字幕朗读的声音。',
  fr: 'Bonjour, voici la voix des sous-titres.',
  de: 'Hallo, dies ist die Untertitelstimme.',
  es: 'Hola, esta es la voz de los subtítulos.',
};
let settings;

const save = (patch) => {
  Object.assign(settings, patch);
  chrome.storage.local.set(patch);
};

function renderRange(id) {
  const text = id.endsWith('Volume')
    ? `${Math.round(settings[id] * 100)}%` : `${settings[id].toFixed(1)}x`;
  document.querySelector(`output[for="${id}"]`).textContent = text;
}

function renderVoices() {
  const original = settings.lang === 'original';
  const voices = original ? []
    : speechSynthesis.getVoices().filter((v) => L.baseLang(v.lang) === L.baseLang(settings.lang));
  $('voiceURI').replaceChildren(
    new Option('Tự động', ''),
    ...voices.map((v) => new Option(`${v.name} (${v.lang})`, v.voiceURI)),
  );
  $('voiceURI').value = voices.some((v) => v.voiceURI === settings.voiceURI) ? settings.voiceURI : '';
  $('warning').hidden = original || voices.length > 0;
}

chrome.storage.local.get(L.DEFAULTS).then((stored) => {
  settings = stored;
  $('enabled').checked = settings.enabled;
  $('lang').value = settings.lang;
  for (const id of RANGES) {
    $(id).value = settings[id];
    renderRange(id);
    $(id).addEventListener('input', () => {
      settings[id] = Number($(id).value);
      renderRange(id);
    });
    $(id).addEventListener('change', () => save({ [id]: Number($(id).value) }));
  }
  renderVoices();
  speechSynthesis.addEventListener('voiceschanged', renderVoices);

  $('enabled').addEventListener('change', () => save({ enabled: $('enabled').checked }));
  $('lang').addEventListener('change', () => {
    save({ lang: $('lang').value, voiceURI: '' });
    renderVoices();
  });
  $('voiceURI').addEventListener('change', () => save({ voiceURI: $('voiceURI').value }));
  $('test').addEventListener('click', () => {
    const lang = settings.lang === 'original' ? 'en' : settings.lang;
    const voice = L.pickVoice(speechSynthesis.getVoices(), lang, settings.voiceURI);
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(SAMPLES[L.baseLang(lang)] || 'Hello, this is the subtitle voice.');
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = settings.rate;
    u.volume = settings.voiceVolume;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
});
