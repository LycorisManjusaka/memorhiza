import argparse
import asyncio
import websockets
import time
import re
from pathlib import Path

import nexus_identity

# Shared filter (single source: hallucinations.json beside this file).
# Falls back to the legacy 5-word set if the module cannot be imported, so a
# damaged deployment never kills the ear — it just degrades to yesterday's filter.
try:
    from transcript_filter import TranscriptFilter
except Exception:  # pragma: no cover - exercised by pointing sys.path away
    TranscriptFilter = None

# ==========================================
# 設定・定数クラス
# ==========================================
class Config:
    PORT = 13001
    # See voice_changer.py's Config for the program/data split rationale.
    PROGRAM_DIR = Path(__file__).resolve().parent
    DATA_DIR = PROGRAM_DIR.parents[2] / "local_data" / "voicechanger"
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    LOG_FILE = DATA_DIR / "ear_log.txt"
    DROP_LOG = DATA_DIR / "ear_dropped_phrases.log"


class EarService:
    """Outside-voice logger ([人] by default): websocket :13001 -> ear_log.txt.

    2027-01-02: replaced the 5-word hard-coded set with TranscriptFilter, the
    single reader of hallucinations.json. Until now this channel let through
    "ご視聴 ご視聴" (rain), "ごちそう ご視聴" (clock ticks) and "Thanks for
    watching! Thanks for watching!" (silence), all measured in a VRChat session.
    The legacy 5 words are all in hallucinations.json's 'ja'.exact, so they
    remain dropped when --lang ja (the default).
    """

    def __init__(self, lang="ja", boilerplate_filter=True, log_path=None, drop_log_path=None, port=Config.PORT):
        self.lang = lang or "ja"
        self.port = int(port)
        self.log_file = Path(log_path) if log_path else Config.LOG_FILE
        self.drop_log_file = Path(drop_log_path) if drop_log_path else Config.DROP_LOG
        self.boilerplate_filter_enabled = bool(boilerplate_filter)
        self.legacy_noise = {"ごめん", "ありがとうございました", "ご視野", "ご視野の", "ん"}
        # include_lang_regex=False on purpose: [人] hears REAL PEOPLE around us.
        # Language regexes target channel-outro lines ('ご視聴ありがとうございました',
        # 'チャンネル登録お願いします') which VRChat users frequently joke out loud.
        # Short fragments that are never conversational ('ご視聴' bare, 'Thanks
        # for watching') live in boilerplate_common and DO apply.
        self.filter = (
            TranscriptFilter(
                lang=self.lang,
                use_common_boilerplate=self.boilerplate_filter_enabled,
                include_lang_regex=False,
            )
            if TranscriptFilter is not None else None
        )
        self.dropped = 0
        self.kept = 0

    def process_text(self, text):
        text = (text or "").strip()
        if not text:
            return None

        if self.filter is not None:
            kept_text, reason = self.filter.check(text)
            if kept_text is None:
                self.dropped += 1
                self.log_drop(text, reason or "filtered")
                print(f"   [DROP {self.dropped}] {reason}  <- {text}", flush=True)
                return None
            return kept_text

        # Fallback only when transcript_filter.py is unavailable.
        clean_text = re.sub(r'[。！？\s]+$', '', text)
        if clean_text in self.legacy_noise:
            self.dropped += 1
            self.log_drop(text, "legacy exact")
            return None
        return text

    def log_drop(self, text, reason):
        try:
            self.drop_log_file.parent.mkdir(parents=True, exist_ok=True)
            ts = time.strftime('%Y-%m-%d %H:%M:%S')
            clean = text.replace("\t", " ").replace("\n", " ")
            with open(self.drop_log_file, 'a', encoding='utf-8') as f:
                f.write(f"[{ts}] ({reason}) {clean}\n")
        except Exception as e:
            print(f"   [Drop Log Error] {e}", flush=True)

    async def handle_websocket(self, websocket):
        print(f"[Ear Service] 接続確立: {websocket.remote_address} (外部の音チャネルとリンクしました)", flush=True)
        try:
            async for message in websocket:
                processed_msg = self.process_text(message)
                if processed_msg:
                    self.kept += 1
                    timestamp = time.strftime('%H:%M:%S')
                    label = nexus_identity.load_map_meta().get('humanLabel', '人')
                    log_line = f"[{timestamp}] ({label}) {processed_msg}\n"
                    self.log_file.parent.mkdir(parents=True, exist_ok=True)
                    with open(self.log_file, 'a', encoding='utf-8') as f:
                        f.write(log_line)
                    print(f"   [Ear Log] {log_line.strip()}", flush=True)

        except websockets.exceptions.ConnectionClosed:
            print(f"[Ear Service] 切断: {websocket.remote_address}", flush=True)
        except Exception as e:
            print(f"[Ear Service] エラー発生: {e}", flush=True)

    async def start(self):
        print("=========================================")
        print("  Ear Service (外部の音・聴覚ロガー)")
        print(f"  Port: {self.port}")
        print(f"  Log File: {self.log_file.absolute()}")
        if self.filter is not None:
            print(f"  Filter: {self.lang} + common boilerplate ({len(self.filter.exact)} exact, {len(self.filter.patterns)} patterns)")
            for err in self.filter.load_errors:
                print(f"  !! filter load: {err}")
        else:
            print("  Filter: legacy 5-word fallback (transcript_filter.py not found)")
        print("=========================================")
        print(f"耳 (ear_engine.py) または認識器の送信先を ws://127.0.0.1:{self.port} に設定してください。")

        async with websockets.serve(self.handle_websocket, "127.0.0.1", self.port):
            await asyncio.Future()


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Outside-voice ([人]) websocket logger with shared hallucination filter.")
    p.add_argument("--port", type=int, default=Config.PORT)
    p.add_argument("--lang", default="ja",
                   help="which hallucination block in hallucinations.json to load for this outside channel (default ja)")
    p.add_argument("--no-boilerplate-filter", action="store_true",
                   help="turn OFF the cross-language subtitle boilerplate block (OFF really is OFF)")
    p.add_argument("--log-file", default="", help="override ear_log.txt path (used by tests)")
    return p.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    service = EarService(
        lang=args.lang,
        boilerplate_filter=not args.no_boilerplate_filter,
        log_path=(args.log_file or None),
        port=args.port,
    )
    try:
        asyncio.run(service.start())
    except KeyboardInterrupt:
        print(f"\n[Ear Service] 監視を停止しました。 kept={service.kept} dropped={service.dropped}")
