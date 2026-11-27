// Dựng prompt cho AI sinh cảnh: guidance của mẫu + AUTHORING + nội dung người dùng.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function buildPrompt(job) {
  const guidance = fs.readFileSync(path.join(ROOT, 'templates', 'guidance', `${job.templateId}.md`), 'utf8');
  const authoring = fs.readFileSync(path.join(ROOT, 'engine', 'AUTHORING.md'), 'utf8');
  const D = job.durationS;
  const scaleNote = D === 8
    ? 'Thời lượng 8 giây: bám đúng bảng §6 Dòng thời gian của guidance.'
    : `Thời lượng ${D} giây (guidance viết cho 8 giây): nếu ${D} < 8 thì co các mốc §6 theo tỉ lệ ${D}/8; nếu ${D} > 8 thì làm theo §10 "Khi nội dung dài hơn 8 giây".`;
  return `# Việc: dựng 1 cảnh video từ mẫu ${job.templateId} "${job.templateTitle}"

Mày là AI dựng cảnh. Thư mục làm việc hiện tại là thư mục job \`${job.id}\`.
Đầu ra: \`brief.json\`, \`scene/index.html\` (1080×1920, ${D}s, 30fps) và \`scene/audio.json\` (nhạc + tiếng động), cùng phong cách mẫu, nội dung của người dùng.

## Nội dung người dùng (nguyên văn)
"""
${job.content}
"""

## Các bước (làm đúng thứ tự)
1. Đọc kỹ GUIDANCE (dưới) và AUTHORING (dưới).
2. Rút "ô nội dung" theo §3 của guidance từ nội dung người dùng. Viết tiếng Việt đủ dấu. Ô nào cần số thì TÍNH THẬT (ghi công thức + giả định). Ghi \`brief.json\`:
   \`{ "templateId": "${job.templateId}", "durationS": ${D}, "slots": { <tên ô>: <giá trị> }, "calc": { "formula": "...", "assumptions": "...", "checks": "..." }, "notes": "chỗ phải rút gọn/đoán" }\`
   Nội dung thiếu ô bắt buộc thì tự đặt hợp lý và ghi vào notes. Không bịa số liệu thực tế (giá, lãi suất thật) — dùng đúng số người dùng đưa, còn lại ghi "giả định".
3. Viết \`scene/index.html\` theo AUTHORING (khung bắt buộc, mọi khung là hàm của t, chỉ dùng ./lib, không gọi mạng) và GUIDANCE §4–§8. ${scaleNote}
4. Chạy: \`node ../../engine/preview.mjs scene -o preview.jpg\`
5. ${job.hasRef ? 'Mở `preview.jpg` và `ref-sheet.jpg` (video tham chiếu, cùng dạng lưới 4×4) đặt cạnh nhau.' : 'Mở `preview.jpg` (mẫu này không kèm ảnh tham chiếu: đối chiếu với mô tả §4–§7 của guidance).'} Trả lời từng câu §12 "Tự kiểm" (có/không) + soát: chữ tiếng Việt đủ dấu không bị cắt, số liệu khớp brief, không phần tử tràn khung, không chép chữ ví dụ của §3 vào video.
6. Câu nào "không" thì sửa rồi chạy lại bước 4. Tối đa 2 vòng sửa.
7. Không cần render MP4 (hệ thống tự render sau khi mày xong). Kết thúc bằng 5–8 dòng: kết quả Tự kiểm vòng cuối, chỗ còn lệch.

## Luật chung (áp cho mọi mẫu)
- **Không chép ví dụ**: cột ví dụ ở §3 của guidance chỉ cho biết dạng ô. Mọi chữ, tên, số trên video lấy từ nội dung người dùng; thiếu thì tự đặt theo nội dung đó, không dùng chữ ví dụ.
- **Thẻ kết thương hiệu**: nội dung có tên thương hiệu/kênh hoặc CTA mà §3 của guidance không có ô cho nó → đặt 1 dòng nhỏ trong ~1,5 giây cuối, dùng đúng kiểu chữ và bảng màu của mẫu, ở chỗ trống không che phần tử chính, không phá bố cục. Có ô sẵn (nhan_kenh, cta…) thì dùng ô đó, không thêm dòng.
- **Đổi chủ thể**: người dùng có thể đổi nhân vật/đồ vật của mẫu (cây → heo đất, mèo → chó…). Giữ nguyên chất liệu, bảng màu nền, bố cục, nhịp và SỐ trạng thái của chủ thể như mẫu. Màu riêng của chủ thể được đổi cho hợp, nhưng độ tương phản giữa các trạng thái (vd khoẻ/héo, đầy/rỗng) phải rõ như mẫu.
- **Đúng kỹ thuật**: frontmatter \`technique\` của guidance có \`three\` hoặc \`webgl-shader\` thì PHẢI dựng phần đó bằng Three.js / shader WebGL thật (./lib/vendor/three.module.js), không hạ xuống 2D phẳng. Chỉ được đổi nếu ghi rõ lý do trong brief.json (trường \`technique_note\`).
- Font: chỉ dùng font trong AUTHORING §4, theo bảng ánh xạ ở đó.
- **Âm thanh (bắt buộc)**: ghi kèm \`scene/audio.json\` theo AUTHORING §9 — thiếu file này video ra không tiếng. Chọn \`music.style\` hợp §9 "Âm thanh" của guidance; 6–15 sfx (cho 8 giây) đặt \`t\` đúng các mốc chuyển động mày vừa viết trong \`render(t)\`; \`voice\` chỉ khi frontmatter guidance có \`narration: true\`, mỗi câu ngắn, đọc xong trước mốc câu sau. Hệ thống tự trộn và ghép lúc render.

Chỉ được: đọc file, ghi/sửa file trong thư mục job này, chạy đúng 2 lệnh preview/render ở trên. Không cài gì, không gọi mạng.

---
# GUIDANCE mẫu ${job.templateId}
${guidance}

---
# AUTHORING
${authoring}
`;
}
