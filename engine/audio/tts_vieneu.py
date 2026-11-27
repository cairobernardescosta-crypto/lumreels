"""Đọc danh sách câu bằng VieNeu-TTS (chạy trên máy), nạp mô hình 1 lần.

  python engine/audio/tts_vieneu.py <jobs.json>
  jobs.json: [{"text": "...", "out": "đường/dẫn.wav", "voice": "Hải Đăng"}, ...]
In 1 dòng JSON mỗi câu xong: {"out": ..., "ok": true} hoặc {"out": ..., "ok": false, "error": ...}.
"""
import json
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        jobs = json.load(f)
    from vieneu import Vieneu

    tts = Vieneu()
    for j in jobs:
        err = None
        for _ in range(3):  # VieNeu thỉnh thoảng lỗi, thử lại
            try:
                tts.save(tts.infer(j["text"], voice=j.get("voice") or None), j["out"])
                err = None
                break
            except Exception as e:  # noqa: BLE001
                err = str(e)
        print(json.dumps({"out": j["out"], "ok": err is None, "error": err}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
