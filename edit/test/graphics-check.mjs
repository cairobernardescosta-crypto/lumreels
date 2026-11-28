#!/usr/bin/env node
// Kiểm nhanh lớp đồ hoạ (không cần GPU/LLM): đọc số tiếng Việt, luật "không bịa số", chồng thời gian,
// dàn trang né mặt, và validateEdl bắt đồ hoạ đè mặt / quá ngắn / 2 đồ hoạ lớn cùng lúc.
//   node edit/test/graphics-check.mjs
import { extractNumbers, fmtVi } from '../numbers.mjs';
import { checkGraphics, spokenNumbers, compileGraphics, layoutGraphics, graphicsErrors } from '../graphics.mjs';

let fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fail++; };
const nums = (s) => extractNumbers(s.split(' ')).map((x) => x.value);

ok(nums('Mỗi ngày 50 nghìn').includes(50000), 'đọc "50 nghìn" = 50000');
ok(nums('một tháng 1 triệu rưỡi').includes(1500000), 'đọc "1 triệu rưỡi" = 1500000');
ok(nums('giá mười hai triệu chín trăm chín mươi nghìn').includes(12990000), 'đọc số bằng chữ = 12990000');
ok(nums('săn sale giá khoảng 9 rưỡi').includes(9.5), 'đọc "9 rưỡi" = 9,5');
ok(nums('thêm 300.000 đ').includes(300000) && nums('lãi 6%').includes(6) && nums('16GB').includes(16), 'chữ số có nhóm nghìn / % / đơn vị dính');
ok(nums('card 40 60 ti').includes(4060), '"40 60" ghép thành 4060');
ok(!nums('hai năm trước').includes(7), '"hai năm" không thành 7');
ok(fmtVi(12990000) === '12.990.000' && fmtVi(9.5) === '9,5', 'định dạng số kiểu Việt');

// lời giả: 0..n chữ, 0,4 s mỗi chữ
const text = 'giá RTX 5060 bây giờ khoảng 9 rưỡi còn RTX 5070 thì 22 triệu và sắp tới có thể lên 30 triệu anh em ạ';
const words = text.split(' ').map((w, i) => ({ i, w, s: i * 0.4, e: i * 0.4 + 0.3 }));
const spoken = spokenNumbers(words, ['RTX 5060', 'RTX 5070']);
const all = () => true;
const bar = { type: 'bar_chart', at: 0, until: 17, title: 'Giá', unit: 'triệu', items: [{ label: 'RTX 5060', value: 9.5, word: 6 }, { label: 'RTX 5070', value: 22, word: 12 }] };
let r = checkGraphics({ graphics: [bar] }, words, all, spoken);
ok(!r.errors.length && r.clean.length === 1, 'bar_chart đúng số người nói → hợp lệ');
r = checkGraphics({ graphics: [{ ...bar, items: [{ label: 'RTX 5060', value: 10, word: 6 }, { label: 'RTX 5070', value: 22, word: 12 }] }] }, words, all, spoken);
ok(r.errors.some((e) => e.includes('không có trong lời')), 'số bịa (10) bị bắt');
r = checkGraphics({ graphics: [{ ...bar, estimate: true, items: [{ label: 'RTX 5060', value: 10, word: 6 }, { label: 'RTX 5070', value: 22, word: 12 }] }] }, words, all, spoken);
ok(!r.errors.length, 'số suy ra có estimate: true → được, ghi "ước tính"');
r = checkGraphics({ graphics: [{ type: 'spec_table', at: 0, until: 10, rows: [{ label: 'Giá', value: '12 triệu', word: 2 }] }] }, words, all, spoken);
ok(r.errors.length > 0, 'số bịa trong ô chữ bị bắt');
r = checkGraphics({ graphics: [bar, { type: 'title_card', at: 10, until: 20, title: 'Giá sắp tới' }] }, words, all, spoken);
ok(r.errors.some((e) => e.includes('chồng thời gian')) && r.clean.length === 1, '2 đồ hoạ lớn chồng nhau bị bắt');
r = checkGraphics({ graphics: [{ ...bar, items: [{ label: 'RTX 5060', value: 9.5, word: 30 }, { label: 'RTX 5070', value: 22, word: 12 }] }] }, words, all, spoken);
ok(r.errors.length > 0, 'mốc dòng ngoài at..until bị bắt');

// compile + layout: mặt ở 30–48% khung, đồ hoạ phải nằm ngoài
const keep = [{ start: 0, end: 10 }];
const style = { graphics: { zoom: 1.06, sfxBig: 'whoosh', sfxSmall: 'pop', sfxStamp: 'stamp', sfxTick: 'tick', sfxGainDb: -11 } };
const cg = compileGraphics({ plan: checkGraphics({ graphics: [bar, { type: 'counter', at: 20, until: 20, value: 30, suffix: 'triệu' }] }, words, all, spoken).clean, words, keep, style });
ok(cg.graphics.length === 2 && cg.zooms.length === 1 && cg.sfx.length === 2, 'compile: 2 đồ hoạ, 1 zoom, 2 sfx');
ok(cg.graphics.every((g) => g.end - g.start >= 1.5 - 1e-6), 'mỗi đồ hoạ ≥ 1,5 s');
const face = [360, 560, 720, 920];
const faces = { step: 0.25, boxes: Array.from({ length: 41 }, (_, k) => [k * 0.25, face]) };
const warn = layoutGraphics(cg.graphics, keep, faces, 1360);
const edl = { keep, graphics: cg.graphics };
ok(!warn.length && !graphicsErrors(edl).length, 'dàn trang né mặt, không tràn, validateEdl không lỗi');
ok(cg.graphics.every((g) => g.box.y + g.box.h <= g.face[1] || g.box.y >= g.face[3]), 'đồ hoạ ở ngoài dải mặt (mặt sau khi thu hình nếu có)');
ok(cg.graphics.some((g) => g.squeeze) && cg.graphics.every((g) => g.box.scale >= 0.8), 'cận mặt: thu hình để đồ hoạ ≥ 0,8×');
const bad = { keep, graphics: [{ ...cg.graphics[0], box: { x: 120, y: 600, w: 840, h: 300, scale: 1 }, face: [360, 500, 720, 900] }] };
ok(graphicsErrors(bad).some((e) => e.msg.includes('đè mặt')), 'validateEdl bắt đồ hoạ đè mặt');

console.log(fail ? `${fail} FAIL` : 'ALL PASS');
process.exit(fail ? 1 : 0);
