# LumReels — tài liệu chi tiết

[← Về README](../README.md)

## Phạm vi chạy
Chạy cục bộ trên 1 máy (đang dùng trên Windows 11). Server chỉ bind 127.0.0.1.

## Cài và chạy
Cần: Node ≥ 22, ffmpeg/ffprobe trong PATH, Google Chrome.
```
npm install          # postinstall: chép three/gsap vào engine/vendor, 25 họ font OFL có tiếng Việt vào engine/fonts
npm start            # UI + API ở http://127.0.0.1:4400 (chỉ bind 127.0.0.1)
```
`.env` ở gốc (tuỳ chọn, không commit):
| Biến | Ý nghĩa |
|---|---|
| `ANTHROPIC_API_KEY` | bật chế độ `api` (app tự viết cảnh bằng Claude API) |
| `GEN_MODEL` / `REVIEW_MODEL` / `REVIEW_ROUNDS` | model viết cảnh (mặc định `claude-haiku-5-5`) / model nhìn preview và sửa (`claude-opus-5-5`) / số vòng duyệt (≤ 2) |
| `OUTPUT_DIR` | render xong chép MP4 vào đây, vd thư mục Google Drive for Desktop |
| `PORT`, `VIDEOAI_MODE` | cổng; chế độ mặc định của web (`auto`) |
| `CLAUDE_BIN` | đường dẫn `claude` nếu không có trong PATH |
| `REWRITE_MODEL` / `REWRITE_ENGINE` | model cho nút "Viết lại kịch bản" ở chế độ api (mặc định `claude-haiku-5-5`) / ép engine `api` hoặc `claude` (mặc định `auto`) |
| `LUMREELS_HF_SLOTS` | số HyperFrames chạy song song trên máy (mặc định 3) |
| `VIDEOAI_FONTCHECK=0` | tắt kiểm font lúc preview/render |
| Model theo job | ô "Model viết cảnh" trên UI, `model` trong `POST /api/jobs` / MCP `create_video`, CLI `--model`: `auto` (mặc định: Opus cho mẫu 3D/shader, Sonnet cho mẫu 2D), `opus`, `sonnet`, `haiku`. Áp cho chế độ `claude` và `api` (api dùng thay `GEN_MODEL`). Đo mẫu 010 (2D): Opus 1,25 USD → Sonnet 0,67 USD quy giá API |
| `LUMREELS_FULL_PROMPT=1` | nạp nguyên AUTHORING + guidance và cho 2 vòng sửa như bản cũ (mặc định: đề đã gọt theo kỹ thuật/font của mẫu, 1 vòng sửa, gom thao tác vào ít lượt; đo trên 3 mẫu: rẻ hơn ~20%) |

Hướng dẫn nối agent (có hình): [docs/HUONG-DAN-KET-NOI-AGENT.md](HUONG-DAN-KET-NOI-AGENT.md).

## Luồng
```
job {templateId, content, durationS=8 (3 giây → 10 phút; "90" hoặc "1:30"), aspect=9:16, mode, runAt?}
  ├─ runAt ở tương lai → scheduled; server (15 giây/lần) hoặc `node cli.mjs run-due` chạy khi tới giờ
  └─ generator/prompt.mjs : PROMPT.md = nội dung + templates/guidance/<id>.md + engine/AUTHORING.md + luật chung
      ├─ auto   : api (có khoá) → claude (có lệnh claude) → manual
      ├─ api    : Anthropic Messages API: GEN_MODEL viết brief.json + scene; REVIEW_MODEL nhìn preview.jpg (+ ref-sheet.jpg nếu máy có),
      │           đối chiếu §12 Tự kiểm, sửa ≤ 2 vòng. Token + chi phí ghi vào job.json (usage)
      ├─ claude : claude -p trong jobs/<id>/, chỉ được Read/Write/Edit + 2 lệnh node preview/render
      └─ manual (= agent) : dừng ở waiting_agent; agent ngoài viết cảnh (submit_scene / ghi file) rồi render
  └─ engine/preview.mjs → preview.jpg (lưới 4×4 khung 0,0 / 0,5 / … / 7,5s) + kiểm font + bắt lỗi shader
  └─ engine/render.mjs  → out.mp4 (H.264, yuv420p, 1080×1920, 30fps) → chép ra OUTPUT_DIR
```
Trạng thái: `scheduled → queued → generating → (waiting_agent) → previewing → rendering → done | error`.

**Video dài** (> 12 giây): PROMPT dặn AI chia thành nhiều cảnh 6–10 giây nối nhau theo §10 của guidance, giữ phần tử xuyên suốt, mỗi khung là hàm thuần của t, `render(t)` < 1 giây. Render tăng theo tỉ lệ (video 8 giây ≈ 20–60 giây render → 1:30 ≈ 4–11 phút; 10:00 ≈ 25–75 phút). Mỗi lượt HyperFrames được giới hạn 10 phút + 2 phút cho mỗi 8 giây video (trần 3 giờ); Claude Code viết cảnh được 25 phút, video > 1 phút thêm 5 phút mỗi phút (trần 90 phút).

## Viết lại kịch bản
Nút **Viết lại kịch bản** cạnh ô Nội dung (và `POST /api/rewrite {templateId, content, durationS}` → `{script, notes, engine, usage}`, CLI `node cli.mjs rewrite`, MCP `rewrite_script`): AI đọc §1–§3 và §10 guidance của mẫu, viết lại nội dung thành các ô nội dung đúng giới hạn ký tự, chia cảnh theo thời lượng; giữ ý, số liệu, thương hiệu, CTA; không bịa số liệu thật. Nội dung ≤ 4000 ký tự, tối đa 90 giây/lượt, server chỉ chạy 1 lượt một lúc (cách nhau ≥ 3 giây). Lõi: `generator/rewrite.mjs`.
Engine: `api` (có `ANTHROPIC_API_KEY`, model `REWRITE_MODEL`) → `claude` (Claude Code headless `claude -p --tools ""`, không tool, không MCP, chạy trong thư mục tạm trống) → chưa có cả hai thì báo "Chưa cấu hình AI". Ở `auto`, khoá API bị từ chối (401/403) mà máy có Claude Code thì tự chuyển sang `claude` và ghi rõ trong kết quả (`fallbackFrom`).

## Chọn nhiều mẫu cùng lúc
Bật công tắc **Chọn nhiều mẫu** cạnh bộ lọc, bấm các mẫu (tối đa 12; thẻ đang chọn có số thứ tự), gõ nội dung một lần, bấm **Dựng N video**: app tạo **1 job cho mỗi mẫu**, cùng nội dung, thời lượng, âm thanh, chế độ, model, giờ hẹn. Model "Tự chọn" thì mỗi job tự chọn theo mẫu của nó (3D/shader → Opus, 2D → Sonnet). Khung bên phải hiện dải ảnh các mẫu đã chọn (× để bỏ từng mẫu, "Bỏ chọn hết"). "Viết lại kịch bản" chỉ dùng khi chọn 1 mẫu (mỗi mẫu có ô nội dung khác nhau). Tắt công tắc thì quay về chọn 1 (giữ mẫu đầu tiên).
Cả lô được kiểm **trước** khi tạo (`validateBatch` trong `generator/jobs.mjs`): 1 id sai hoặc chưa có guidance thì không tạo job nào và báo rõ id nào. Job tạo xong xếp hàng như job đơn (mỗi lúc chạy 1 job).
- REST: `POST /api/jobs/batch {templateIds:["009","045"], content, durationS, mode, model, runAt, audio}` → `201 {jobs:[...]}`; lỗi → `400 {error, badIds}`.
- CLI: `node cli.mjs make --template 009,045,062 --content nd.txt [--mode manual …]` — tạo hết rồi chạy lần lượt, in từng job (`--json` → `{jobs:[...]}`).
- MCP: `create_video` nhận `templateIds` (mảng, tối đa 12) thay cho `templateId`, trả `{count, jobs:[{jobId, templateId, status, promptFile?}]}` (chế độ agent: đọc `promptFile` của từng job).

## Cổng cho agent
**MCP** (stdio): `node mcp/server.mjs` — tool `list_templates`, `get_template`, `rewrite_script`, `create_video` (`durationS` 3–600 hoặc `"1:30"`; `templateIds` cho nhiều mẫu), `submit_scene`, `preview_job` (trả ảnh), `render_job`, `get_job`, `list_jobs`. Thử: `node scripts/mcp-smoke.mjs`.

**CLI**
```
node cli.mjs templates
node cli.mjs rewrite --template 009 --content nd.txt [--duration 30] [--engine auto|api|claude] [--json]
node cli.mjs make --template 009[,045,062] --content nd.txt [--duration 8|90|1:30] [--mode manual|agent|claude|api|auto] [--at 2026-11-28T07:00] [--json]
node cli.mjs render <jobId> [--quality draft|looks|delivery] [--audio voice.mp3]
node cli.mjs run-due                     # cho Windows Task Scheduler
node cli.mjs list | show <jobId>

node engine/preview.mjs <sceneDir> [-o preview.jpg] [--frame 3.5]   # lưới 16 khung, hoặc 1 khung 1080×1920
node engine/render.mjs  <sceneDir> -o out.mp4 [--audio file]
node engine/fontcheck.mjs <sceneDir> [--readonly]                  # FONT_FALLBACK / OUTSIDE / WEIGHT / DIGITS / SMALL / DONG
```
**REST** (127.0.0.1:4400): `GET /api/templates`, `GET|POST /api/jobs`, `POST /api/jobs/batch` `{templateIds[], …}`, `GET /api/jobs/:id`, `POST /api/rewrite`, `POST /api/jobs/:id/scene` `{html, brief}`, `POST /api/jobs/:id/preview`, `POST /api/jobs/:id/render`, `GET /api/config`. Chỉ nhận Host `127.0.0.1`/`localhost`.

## Cây thư mục
```
engine/      AUTHORING.md (contract viết cảnh), preview.mjs, render.mjs, fontcheck.mjs, lib.mjs, setup.mjs
             runtime/scene.js (VideoScene + cầu nối seek HyperFrames + __fontReport), vendor/ & fonts/ (sinh)
generator/   jobs.mjs (lõi dùng chung), rewrite.mjs (viết lại kịch bản), prompt.mjs, api.mjs, claude.mjs, config.mjs
mcp/         server.mjs (MCP stdio)
server/      server.mjs, public/ (UI 1 trang, không framework)
scripts/     sync-catalog.mjs, make-thumbs.mjs, mcp-smoke.mjs, font-audit.mjs, scan-guidance-fonts.mjs, docs-shots.mjs
docs/        HUONG-DAN-KET-NOI-AGENT.md, img/
templates/   catalog.json (danh mục mẫu), GUIDANCE-SPEC.md, guidance/<id>.md, thumbs/<id>.webp (ảnh đại diện 360×640)
             ref/<id>/, private/ (video tham chiếu riêng của mày — không commit)
site/        build.mjs + src/ (trang giới thiệu), dist/media (video demo, dùng làm ảnh/video mẫu trong UI nếu có)
tools/       fetch_refs.py, batch-lumfin.mjs
jobs/<id>/   job.json, PROMPT.md, brief.json, scene/index.html, preview.jpg, out.mp4, log.txt (không commit)
cli.mjs
```

## Thư viện mẫu
`templates/catalog.json` liệt kê hơn 100 mẫu phong cách (id, tên, nhóm faceless/ads/multi-style, thể loại, kỹ thuật, độ khó, có lời đọc hay không). Mỗi mẫu có 1 file `templates/guidance/<id>.md` mô tả **phong cách bằng chữ**: bảng màu, font, chất liệu, bố cục theo % khung, dòng thời gian theo giây, cách dựng bằng code, âm thanh, câu Tự kiểm. AI dựng cảnh chỉ đọc chữ này, không cần xem video nào.

Repo **không kèm video tham chiếu**. Ví dụ trong guidance (tên quán, khẩu hiệu, giá…) là ví dụ trung tính chỉ để hiểu định dạng ô nội dung; mọi chữ trên video lấy từ nội dung của mày. Ảnh trong lưới mẫu của UI lấy theo thứ tự: poster video demo (`site/dist/media/<id>.webp`, có sau khi chạy `node site/build.mjs`) → `templates/thumbs/<id>.webp` (khung keyframe do chính LumReels dựng, có sẵn trong repo nên máy vừa clone vẫn thấy ảnh) → khung video tham chiếu riêng trên máy → poster SVG tự sinh. Video xem thử chỉ có khi máy có demo hoặc video tham chiếu riêng.

## Thêm mẫu mới
1. Chọn video tham chiếu của chính mày: tự quay, tự dựng, hoặc video mày có quyền dùng. Ghi vào `templates/private/refs.json` (thư mục riêng, không commit): `[{"id": "106", "file": "D:/quay/mau.mp4"}]` (hoặc `"url"`).
2. `python tools/fetch_refs.py 106` (hoặc `python tools/fetch_refs.py --file D:/quay/mau.mp4 106`) → `templates/ref/106/` có video.mp4, frames/f_01..16.jpg, sheet.jpg.
3. Viết `templates/guidance/106.md` đúng khuôn `templates/GUIDANCE-SPEC.md`: tả phong cách bằng số đo, ví dụ ô nội dung trung tính, chỉ dùng font trong AUTHORING §4 (`node scripts/scan-guidance-fonts.mjs`) và kỹ thuật chạy được với engine (AUTHORING §10).
4. `node scripts/sync-catalog.mjs` → thêm mẫu vào `templates/catalog.json` (tên lấy từ `title` của guidance; tự viết thêm `blurb` 1 câu). Mẫu tự hiện trong UI.
5. Dựng thử 1 job `agent`, so `preview.jpg` với `ref/106/sheet.jpg`, sửa guidance chỗ AI hiểu sai.
6. Render xong, tạo ảnh đại diện cho lưới mẫu: `node scripts/make-thumbs.mjs 106 <jobId>` → `templates/thumbs/106.webp` (khung giây 5,5; đổi bằng `--at 4`, ghi đè bằng `--force`). Commit file này cùng guidance. `sync-catalog.mjs` liệt kê mẫu nào còn thiếu ảnh.

## Âm thanh
Cảnh kèm `scene/audio.json` (AUTHORING §9): engine tự tổng hợp nhạc nền + tiếng động (DSP thuần JS), đọc lời tiếng Việt (VieNeu, dự phòng edge-tts) hoặc tiếng Anh (Kokoro, dự phòng edge-tts), trộn −14 LUFS rồi ghép vào MP4 lúc render. Đã render rồi: `node cli.mjs audio <jobId>`. Ghép file có sẵn: `render.mjs --audio file`.

Nhạc và tiếng động không cần cài gì thêm (chỉ ffmpeg). **Giọng đọc là tuỳ chọn**, cần Python 3.10+:
```
pip install vieneu      # giọng Việt chạy trên máy (mặc định, ~1 GB mô hình tải lần đầu; máy yếu đọc 1 câu mất 1–10 phút)
pip install kokoro soundfile   # giọng Anh chạy trên máy (Kokoro-82M, Apache-2.0, ~330 MB tải lần đầu; CPU đọc 1 câu vài giây)
pip install edge-tts    # dự phòng khi chưa có VieNeu/Kokoro hoặc chúng lỗi (cần mạng)
```
Thiếu VieNeu thì UI ghi "Cài giọng đọc: pip install vieneu", thiếu Kokoro thì ghi "Cài giọng Anh: pip install kokoro soundfile", và tự dùng edge-tts cùng ngôn ngữ, cùng giới. Kokoro không cần cài espeak-ng riêng (gói `espeakng-loader` kèm sẵn); lần chạy đầu tự tải mô hình từ Hugging Face và gói `en_core_web_sm`. Máy có torch cũ (< 2.6) thì giữ `transformers<4.48` (`pip install "transformers>=4.40,<4.48"`), vì transformers 5 tắt torch cũ và Kokoro không chạy. `LUMREELS_PYTHON` = đường dẫn python nếu không phải `python`.

Chọn âm thanh khi tạo job: `{ audio: { music: <style>|"auto"|"none", voice: <tên giọng>|"auto"|"none", sfx: true|false } }` (REST `POST /api/jobs`, MCP `create_video`, CLI `make --music chill --voice "Trúc Ly" --no-sfx`). `auto` = AI chọn theo §9 guidance.
Đổi tiếng video đã dựng (không dựng lại hình): UI "Âm thanh · đổi nhạc, giọng đọc" trong mỗi video, REST `POST /api/jobs/:id/audio {music, voice, sfx}`, MCP `set_audio`, CLI `node cli.mjs audio <jobId> --music epic --voice "Thiện Minh"`. `out.mp4` luôn là bản mới nhất, bản cũ ở `versions/out-<n>.mp4` (+ `audio-<n>.json`), hình không tiếng ở `out.silent.mp4`. Chọn giọng mà chưa có lời → AI viết lời ngắn (api → claude, như "Viết lại kịch bản").
**Giọng Anh** (`lang: "en"`, Kokoro): `af_heart` Heart (US, nữ, mặc định) · `af_bella` Bella (US, nữ) · `am_michael` Michael (US, nam) · `am_fenrir` Fenrir (US, nam) · `bf_emma` Emma (UK, nữ) · `bm_george` George (UK, nam). Giọng Kokoro khác cũng nhận (`am_puck`…). Dự phòng edge-tts: `af_*` → `en-US-AvaMultilingualNeural`, `am_*` → `en-US-AndrewNeural`, `bf_*` → `en-GB-SoniaNeural`, `bm_*` → `en-GB-RyanNeural`; chọn thẳng được bằng `edge:en-US-AvaMultilingualNeural`…
Mỗi giọng trong `GET /api/audio/options` có `lang: "vi"|"en"`; UI nhóm theo Tiếng Việt / English. `voice: "auto"` đoán ngôn ngữ từ nội dung (có chữ có dấu tiếng Việt → vi, không thì en); en thì AI viết lời đọc tiếng Anh, giọng mặc định `af_heart`. Chọn giọng khác ngôn ngữ với lời đang có (vd lời Việt, chọn `am_michael`) → bỏ lời cũ, AI viết lại đúng ngôn ngữ giọng. Lời tiếng Anh: engine tự đọc số kiểu Anh (`12%` → twelve percent, `$4.99` → four dollars and ninety-nine cents, `$1.5M` → one point five million dollars, `2024` → twenty twenty-four, `1st`, `the 1990s`).
Lựa chọn + nghe thử: `GET /api/audio/options`, `GET /api/audio/preview?style=chill`, `GET /api/audio/preview?voice=Hải Đăng&text=...`, `?voice=af_heart` (câu mẫu tiếng Anh) (cache trong `engine/audio/samples/`). Nghe toàn bộ tiếng động: `engine/audio/samples/sfx-all.wav` (sinh lại: `node engine/audio/samples.mjs`).
## Engine
HyperFrames (npm `hyperframes`, Apache-2.0) chạy bằng CLI cục bộ, tắt telemetry/kiểm cập nhật. Khoá render toàn máy của HyperFrames được tắt và thay bằng hàng chờ riêng (`LUMREELS_HF_SLOTS`). Runtime `scene.js` đăng ký `window.__timelines.main` cho HyperFrames và xuất `window.__scene.seek(t)` để có thể đổi bộ chụp nếu cần.
