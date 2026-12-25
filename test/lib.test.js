const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/lib.js');

const ev = (start, dur, text, extra) => ({ tStartMs: start, dDurationMs: dur, segs: [{ utf8: text }], ...extra });

test('ghép mảnh phụ đề, cắt phần chồng nhau, bỏ nhiễu', () => {
  const cues = L.parseCues({ events: [
    { tStartMs: 0, dDurationMs: 9000 },
    ev(0, 4000, 'xin chào'),
    ev(2000, 10, '\n', { aAppend: 1 }),
    ev(2000, 4000, 'các bạn.'),
    ev(4000, 2000, '[Âm nhạc]'),
    ev(5000, 1000, 'Câu hai'),
    ev(9000, 1000, 'Câu ba'),
  ] });
  assert.deepEqual(cues, [
    { start: 0, end: 5, text: 'xin chào các bạn.' },
    { start: 5, end: 6, text: 'Câu hai' },
    { start: 9, end: 10, text: 'Câu ba' },
  ]);
  assert.deepEqual(L.parseCues({}), []);
});

test('chọn câu theo thời gian và bỏ câu quá trễ', () => {
  const cues = [{ start: 1, end: 3 }, { start: 3, end: 5 }, { start: 5, end: 9 }];
  assert.equal(L.nextCue(cues, 0, -1), -1);
  assert.equal(L.nextCue(cues, 1.5, -1), 0);
  assert.equal(L.nextCue(cues, 1.5, 0), -1);
  assert.equal(L.nextCue(cues, 5.5, 0), 1);
  assert.equal(L.nextCue(cues, 8, 0), 2);
  assert.equal(L.nextCue(cues, 20, 0), -1);
});

test('tốc độ nằm trong giới hạn', () => {
  assert.equal(L.pickRate('a'.repeat(15), 10, 15, 1, 2), 1);
  assert.equal(L.pickRate('a'.repeat(45), 2, 15, 1, 2), 1.5);
  assert.equal(L.pickRate('a'.repeat(450), 2, 15, 1, 2), 2);
});

test('chọn giọng theo ngôn ngữ', () => {
  const voices = [{ lang: 'en-US', voiceURI: 'e' }, { lang: 'vi-VN', voiceURI: 'v' }, { lang: 'vi_VN', voiceURI: 'w' }];
  assert.equal(L.pickVoice(voices, 'vi', 'w').voiceURI, 'w');
  assert.equal(L.pickVoice(voices, 'vi', 'e').voiceURI, 'v');
  assert.equal(L.pickVoice(voices, 'ko', ''), null);
});

const texts = (...lines) => L.parseCues({ events: lines.map((t, i) => ev(i * 3000, 3000, t)) }).map((c) => c.text);

test('tách theo câu, không theo dòng phụ đề', () => {
  assert.deepEqual(texts('Hôm nay chúng ta sẽ nấu', 'phở bò. Sau đó chúng ta', 'sẽ ăn thử nhé.'),
    ['Hôm nay chúng ta sẽ nấu phở bò.', 'Sau đó chúng ta sẽ ăn thử nhé.']);
  const [a, b] = L.parseCues({ events: [ev(0, 4000, 'Một hai ba bốn. Năm sáu bảy tám')] });
  assert.ok(a.end > 1.5 && a.end < 2.5 && b.start >= a.end && b.end === 4);
});

test('câu ngắn đọc liền, viết hoa sau dấu chấm', () => {
  assert.deepEqual(texts('vâng. tôi hiểu ý bạn rồi.'), ['vâng. Tôi hiểu ý bạn rồi.']);
});

test('câu dài ngắt ở dấu phẩy', () => {
  assert.deepEqual(texts('Khi trời bắt đầu mưa thật to,', 'chúng tôi chạy vào trong', 'nhà và đóng hết cửa lại.'),
    ['Khi trời bắt đầu mưa thật to,', 'chúng tôi chạy vào trong nhà và đóng hết cửa lại.']);
});

test('không ngắt nhầm ở số, tên miền, chữ viết tắt', () => {
  for (const t of ['Giá là 3.5 triệu lúc 10:30 trên youtube.com nhé.', 'Tôi sống ở TP. Hồ Chí Minh từ nhỏ.',
    'Mua rau, thịt, v.v. rồi về nhà.', '1. Mở nắp hộp ra trước.', 'Tác giả là J. K. Rowling đấy.']) {
    assert.deepEqual(texts(t), [t]);
  }
});

test('chuẩn hoá dấu câu', () => {
  assert.equal(L.cleanText('Phở - món ngon — của Hà Nội'), 'Phở, món ngon, của Hà Nội');
  assert.equal(L.cleanText('ăn phở.Sau đó , về nhà!!!'), 'ăn phở. Sau đó, về nhà!');
  assert.equal(L.cleanText('từ 5 - 10 phút, covid-19'), 'từ 5 - 10 phút, covid-19');
  assert.equal(L.cleanText('- Anh khỏe không?\n- Tôi khỏe'), 'Anh khỏe không? Tôi khỏe');
  assert.equal(L.cleanText('- Đi chưa\n- Rồi'), 'Đi chưa. Rồi');
  assert.equal(L.cleanText('tôi... không biết'), 'tôi… không biết');
  assert.equal(L.cleanText('nhiệt độ -5 độ'), 'nhiệt độ -5 độ');
});

test('tiếng Trung, Nhật ngắt câu không cần dấu cách', () => {
  assert.deepEqual(texts('今天我们一起来学习做越南菜。然后我们一起吃'), ['今天我们一起来学习做越南菜。', '然后我们一起吃']);
});

test('nghỉ cuối câu lâu hơn cuối vế', () => {
  assert.ok(L.pauseAfter('Xong rồi.') > L.pauseAfter('xong rồi,'));
  assert.equal(L.pauseAfter('chưa hết'), 0);
});

test('câu chưa hết thì nối qua khoảng lặng ngắn', () => {
  const cues = L.parseCues({ events: [ev(0, 2000, 'Hôm nay tôi sẽ hướng dẫn'), ev(3000, 2000, 'các bạn nấu phở.'), ev(6000, 2000, 'Bắt đầu nào các bạn.')] });
  assert.deepEqual(cues, [
    { start: 0, end: 5, text: 'Hôm nay tôi sẽ hướng dẫn các bạn nấu phở.' },
    { start: 6, end: 8, text: 'Bắt đầu nào các bạn.' },
  ]);
});

test('phụ đề không dấu câu: tách ở từ mở đầu câu', () => {
  assert.deepEqual(texts('hôm nay chúng ta sẽ cùng nhau nấu', 'một nồi phở nhưng trước hết chúng', 'ta cần mua xương bò'),
    ['hôm nay chúng ta sẽ cùng nhau nấu một nồi phở', 'nhưng trước hết chúng ta cần mua xương bò']);
});

test('phụ đề có thời gian từng từ: tách ở chỗ người nói ngừng', () => {
  const segs = [['we', 0], [' made', 300], [' soup', 600], [' it', 2500], [' was', 2800], [' great', 3100]]
    .map(([utf8, tOffsetMs]) => ({ utf8, tOffsetMs }));
  const cues = L.parseCues({ events: [{ tStartMs: 1000, dDurationMs: 6000, segs }] });
  assert.deepEqual(cues.map((c) => [c.start, c.text]), [[1, 'we made soup'], [3.5, 'it was great']]);
});

test('định dạng thời gian có phần mười giây', () => {
  assert.deepEqual([0, 3.94, 59.97, 65.32, 3725].map(L.formatTime), ['0:00.0', '0:03.9', '1:00.0', '1:05.3', '1:02:05.0']);
});
