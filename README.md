# LumReels

Nội dung chữ + 1 mẫu video → AI viết 1 cảnh HTML mới theo *guidance* của mẫu → MP4 dọc 1080×1920, 30fps.
AI agent (Claude, Codex…) gọi thẳng được qua MCP, CLI hoặc REST; hẹn giờ dựng; tự chép video ra thư mục Google Drive.

Giới thiệu: https://reels.lumtek.net · Mã nguồn: https://github.com/lumtekvn/lumreels · Giấy phép: MIT (xem `LICENSE`).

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
| `LUMREELS_HF_SLOTS` | số HyperFrames chạy song song trên máy (mặc định 3) |
| `VIDEOAI_FONTCHECK=0` | tắt kiểm font lúc preview/render |

Hướng dẫn nối agent (có hình): [docs/HUONG-DAN-KET-NOI-AGENT.md](docs/HUONG-DAN-KET-NOI-AGENT.md).

## Luồng
```
job {templateId, content, durationS=8, aspect=9:16, mode, runAt?}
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

## Cổng cho agent
**MCP** (stdio): `node mcp/server.mjs` — tool `list_templates`, `get_template`, `create_video`, `submit_scene`, `preview_job` (trả ảnh), `render_job`, `get_job`, `list_jobs`. Thử: `node scripts/mcp-smoke.mjs`.

**CLI**
```
node cli.mjs templates
node cli.mjs make --template 009 --content nd.txt [--duration 8] [--mode manual|agent|claude|api|auto] [--at 2026-11-28T07:00] [--json]
node cli.mjs render <jobId> [--quality draft|looks|delivery] [--audio voice.mp3]
node cli.mjs run-due                     # cho Windows Task Scheduler
node cli.mjs list | show <jobId>

node engine/preview.mjs <sceneDir> [-o preview.jpg] [--frame 3.5]   # lưới 16 khung, hoặc 1 khung 1080×1920
node engine/render.mjs  <sceneDir> -o out.mp4 [--audio file]
node engine/fontcheck.mjs <sceneDir> [--readonly]                  # FONT_FALLBACK / OUTSIDE / WEIGHT / DIGITS / SMALL / DONG
```
**REST** (127.0.0.1:4400): `GET /api/templates`, `GET|POST /api/jobs`, `GET /api/jobs/:id`, `POST /api/jobs/:id/scene` `{html, brief}`, `POST /api/jobs/:id/preview`, `POST /api/jobs/:id/render`, `GET /api/config`. Chỉ nhận Host `127.0.0.1`/`localhost`.

## Cây thư mục
```
engine/      AUTHORING.md (contract viết cảnh), preview.mjs, render.mjs, fontcheck.mjs, lib.mjs, setup.mjs
             runtime/scene.js (VideoScene + cầu nối seek HyperFrames + __fontReport), vendor/ & fonts/ (sinh)
generator/   jobs.mjs (lõi dùng chung), prompt.mjs, api.mjs, claude.mjs, config.mjs
mcp/         server.mjs (MCP stdio)
server/      server.mjs, public/ (UI 1 trang, không framework)
scripts/     sync-catalog.mjs, mcp-smoke.mjs, font-audit.mjs, scan-guidance-fonts.mjs, docs-shots.mjs
docs/        HUONG-DAN-KET-NOI-AGENT.md, img/
templates/   catalog.json (danh mục mẫu), GUIDANCE-SPEC.md, guidance/<id>.md
             ref/<id>/, private/ (video tham chiếu riêng của mày — không commit)
site/        build.mjs + src/ (trang giới thiệu), dist/media (video demo, dùng làm ảnh/video mẫu trong UI nếu có)
tools/       fetch_refs.py, batch-lumfin.mjs
jobs/<id>/   job.json, PROMPT.md, brief.json, scene/index.html, preview.jpg, out.mp4, log.txt (không commit)
cli.mjs
```

## Thư viện mẫu
`templates/catalog.json` liệt kê 104 mẫu phong cách (id, tên, nhóm faceless/ads/multi-style, thể loại, kỹ thuật, độ khó, có lời đọc hay không). Mỗi mẫu có 1 file `templates/guidance/<id>.md` mô tả **phong cách bằng chữ**: bảng màu, font, chất liệu, bố cục theo % khung, dòng thời gian theo giây, cách dựng bằng code, âm thanh, câu Tự kiểm. AI dựng cảnh chỉ đọc chữ này, không cần xem video nào.

Repo **không kèm video tham chiếu**. Ví dụ trong guidance (tên quán, khẩu hiệu, giá…) là ví dụ trung tính chỉ để hiểu định dạng ô nội dung; mọi chữ trên video lấy từ nội dung của mày. Ảnh và video trong lưới mẫu của UI là video demo do chính LumReels dựng (`site/dist/media`, có sau khi chạy `node site/build.mjs`); mẫu chưa có demo thì UI hiện poster tự sinh.

## Thêm mẫu mới
1. Chọn video tham chiếu của chính mày: tự quay, tự dựng, hoặc video mày có quyền dùng. Ghi vào `templates/private/refs.json` (thư mục riêng, không commit): `[{"id": "106", "file": "D:/quay/mau.mp4"}]` (hoặc `"url"`).
2. `python tools/fetch_refs.py 106` (hoặc `python tools/fetch_refs.py --file D:/quay/mau.mp4 106`) → `templates/ref/106/` có video.mp4, frames/f_01..16.jpg, sheet.jpg.
3. Viết `templates/guidance/106.md` đúng khuôn `templates/GUIDANCE-SPEC.md`: tả phong cách bằng số đo, ví dụ ô nội dung trung tính, chỉ dùng font trong AUTHORING §4 (`node scripts/scan-guidance-fonts.mjs`) và kỹ thuật chạy được với engine (AUTHORING §10).
4. `node scripts/sync-catalog.mjs` → thêm mẫu vào `templates/catalog.json` (tên lấy từ `title` của guidance; tự viết thêm `blurb` 1 câu). Mẫu tự hiện trong UI.
5. Dựng thử 1 job `agent`, so `preview.jpg` với `ref/106/sheet.jpg`, sửa guidance chỗ AI hiểu sai.

## Âm thanh
Cảnh kèm `scene/audio.json` (AUTHORING §9): engine tự tổng hợp nhạc nền + tiếng động (DSP thuần JS), đọc lời tiếng Việt (VieNeu, dự phòng edge-tts), trộn −14 LUFS rồi ghép vào MP4 lúc render. Đã render rồi: `node cli.mjs audio <jobId>`. Ghép file có sẵn: `render.mjs --audio file`.
## Engine
HyperFrames (npm `hyperframes`, Apache-2.0) chạy bằng CLI cục bộ, tắt telemetry/kiểm cập nhật. Khoá render toàn máy của HyperFrames được tắt và thay bằng hàng chờ riêng (`LUMREELS_HF_SLOTS`). Runtime `scene.js` đăng ký `window.__timelines.main` cho HyperFrames và xuất `window.__scene.seek(t)` để có thể đổi bộ chụp nếu cần.
