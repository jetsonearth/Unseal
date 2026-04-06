#!/usr/bin/env python3

import argparse
import json
import os
import sys


def positive_int(value):
    parsed = int(value)
    if parsed <= 0:
        raise argparse.ArgumentTypeError("value must be > 0")
    return parsed


def to_ms(value):
    if value is None:
        return None
    try:
        return int(round(float(value) * 1000))
    except (TypeError, ValueError):
        return None


def normalize_segments(rows):
    normalized = []
    for row in rows or []:
        text = str(row.get("text") or "").strip()
        if not text:
            continue
        speaker = row.get("speaker")
        speaker_value = str(speaker).strip() if speaker is not None else None
        normalized.append(
            {
                "startMs": to_ms(row.get("start")),
                "endMs": to_ms(row.get("end")),
                "text": text,
                "speaker": speaker_value or None,
            }
        )
    return normalized


def default_device(torch_mod, requested):
    if requested:
        return requested
    return "cuda" if getattr(torch_mod.cuda, "is_available", lambda: False)() else "cpu"


def default_compute_type(device, requested):
    if requested:
        return requested
    return "float16" if device == "cuda" else "int8"


def default_model(device, requested):
    if requested:
        return requested
    return "large-v2" if device == "cuda" else "small"


def default_batch_size(device, requested):
    if requested is not None:
        return requested
    return 16 if device == "cuda" else 4


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model")
    parser.add_argument("--language")
    parser.add_argument("--device")
    parser.add_argument("--compute-type")
    parser.add_argument("--batch-size", type=positive_int)
    parser.add_argument("--diarize", action="store_true")
    parser.add_argument("--min-speakers", type=positive_int)
    parser.add_argument("--max-speakers", type=positive_int)
    args = parser.parse_args()

    if (
        args.min_speakers is not None
        and args.max_speakers is not None
        and args.min_speakers > args.max_speakers
    ):
        raise SystemExit("--min-speakers cannot be greater than --max-speakers")

    import whisperx
    import torch

    device = default_device(torch, args.device)
    compute_type = default_compute_type(device, args.compute_type)
    model_name = default_model(device, args.model)
    batch_size = default_batch_size(device, args.batch_size)

    audio = whisperx.load_audio(args.audio)
    model = whisperx.load_model(model_name, device, compute_type=compute_type)

    transcribe_kwargs = {"batch_size": batch_size}
    if args.language:
        transcribe_kwargs["language"] = args.language

    try:
        result = model.transcribe(audio, **transcribe_kwargs)
    except TypeError:
        transcribe_kwargs.pop("language", None)
        result = model.transcribe(audio, **transcribe_kwargs)
        if args.language:
            result["language"] = args.language

    aligned = False
    language_code = args.language or result.get("language")
    if language_code:
        try:
            model_align, metadata = whisperx.load_align_model(language_code=language_code, device=device)
            result = whisperx.align(
                result["segments"],
                model_align,
                metadata,
                audio,
                device,
                return_char_alignments=False,
            )
            aligned = True
        except Exception as exc:
            print(f"align failed: {exc}", file=sys.stderr)

    diarized = False
    if args.diarize:
        token = (os.environ.get("HF_TOKEN") or "").strip() or (
            os.environ.get("HUGGINGFACE_HUB_TOKEN") or ""
        ).strip()
        if not token:
            raise SystemExit("WhisperX diarization requires HF_TOKEN or HUGGINGFACE_HUB_TOKEN")

        from whisperx.diarize import DiarizationPipeline

        diarization_pipeline = DiarizationPipeline(token=token, device=device)
        diarize_kwargs = {}
        if args.min_speakers is not None:
            diarize_kwargs["min_speakers"] = args.min_speakers
        if args.max_speakers is not None:
            diarize_kwargs["max_speakers"] = args.max_speakers

        diarize_segments = diarization_pipeline(audio, **diarize_kwargs)
        result = whisperx.assign_word_speakers(diarize_segments, result)
        diarized = True

    payload = {
        "text": str(result.get("text") or "").strip(),
        "language": language_code or result.get("language"),
        "segments": normalize_segments(result.get("segments")),
        "metadata": {
            "model": model_name,
            "device": device,
            "aligned": aligned,
            "diarized": diarized,
        },
    }

    with open(args.output, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
