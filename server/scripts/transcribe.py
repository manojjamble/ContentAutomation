#!/usr/bin/env python3
"""Word-level transcription with faster-whisper. Usage: transcribe.py AUDIO MODEL [LANG]
Prints JSON: {"language": "...", "words": [{"text", "start", "end"}]}
Install: pip install faster-whisper  (models download from Hugging Face on first use)."""
import json
import sys

from faster_whisper import WhisperModel

audio, model_name = sys.argv[1], sys.argv[2]
lang = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
model = WhisperModel(model_name, device="auto", compute_type="default")
segments, info = model.transcribe(audio, language=lang, word_timestamps=True)
words = [
    {"text": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
    for s in segments
    for w in (s.words or [])
    if w.word.strip()
]
print(json.dumps({"language": info.language, "words": words}, ensure_ascii=False))
