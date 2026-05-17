"""启动自检：快速校验依赖完整性，按需执行完整推理。"""

from __future__ import annotations

import tempfile
import threading
import time
import os
from pathlib import Path
from typing import Any

from src.common import logger


def _make_silent_wav(path: Path, duration: float = 1.0, sr: int = 16000) -> None:
    import numpy as np
    import soundfile as sf
    samples = np.zeros(int(sr * duration), dtype=np.float32)
    sf.write(str(path), samples, sr)


def _make_black_video(path: Path, frames: int = 8, fps: int = 24) -> None:
    from src.engines.ffmpeg_tool import FfmpegTool
    FfmpegTool.run([
        "-f", "lavfi", "-i", f"color=black:size=64x64:rate={fps}:duration={frames/fps}",
        "-c:v", "libx264", "-t", str(frames / fps), str(path),
    ])


def _check_ffmpeg_binary() -> None:
    from src.engines.ffmpeg_tool import FfmpegTool

    FfmpegTool.run(["-version"], show_progress=False)


def _check_spacy_models() -> None:
    from src.engines.split_predictor import preload_models
    preload_models()


def _make_white_image(path: Path, width: int = 64, height: int = 64) -> None:
    from PIL import Image
    Image.new("RGB", (width, height), color=(255, 255, 255)).save(str(path))


def _run_checks(mode: str = "quick") -> None:
    from src.engines.demucs_engine import DemucsEngine
    from src.engines.speaker_engine import SpeakerEngine
    from src.engines.whisperx_engine import WhisperXEngine
    from src.engines.rife_engine import RifeEngine
    from src.engines.indextts_engine import IndexTTSEngine
    from src.engines.llm_general_engine import LLMGeneralEngine
    from src.engines.paddleocr_engine import PaddleOCREngine
    from src.engines.flux_kontext_engine import FluxKontextEngine

    mode_norm = str(mode or "quick").strip().lower()
    if mode_norm not in {"quick", "full"}:
        mode_norm = "quick"

    started = time.perf_counter()
    passed = 0
    failed = 0

    with tempfile.TemporaryDirectory(prefix="gcp_check_") as tmp:
        t = Path(tmp)
        wav = t / "dummy.wav"
        vid_in = t / "dummy_in.mp4"
        vid_out = t / "dummy_out.mp4"
        img = t / "dummy.jpg"
        _make_silent_wav(wav)
        _make_black_video(vid_in)
        _make_white_image(img)

        quick_checks: list[tuple[str, Any]] = [
            ("FFmpeg", _check_ffmpeg_binary),
            ("SpaCyModels", _check_spacy_models),
            ("DemucsEngine", lambda: _load_only(DemucsEngine)),
            ("SpeakerEngine", lambda: _load_only(SpeakerEngine)),
            ("WhisperXEngine", lambda: _load_only(WhisperXEngine)),
            ("IndexTTSEngine", lambda: _load_only(IndexTTSEngine)),
            ("RifeEngine", lambda: _load_only(RifeEngine)),
            ("LLMGeneralEngine", lambda: _load_only(LLMGeneralEngine)),
            ("PaddleOCREngine", lambda: _load_only(PaddleOCREngine)),
            ("FluxKontextEngine", lambda: _load_only(FluxKontextEngine)),
        ]
        full_checks: list[tuple[str, Any]] = [
            ("DemucsEngine", lambda: _run_once(DemucsEngine, lambda e: e.infer(wav, output_dir=t))),
            ("SpeakerEngine", lambda: _run_once(SpeakerEngine, lambda e: e.infer(wav, num_speakers=1))),
            ("WhisperXEngine", lambda: _run_once(WhisperXEngine, lambda e: e.infer(wav, language="en"))),
            ("IndexTTSEngine", lambda: _run_once(IndexTTSEngine, lambda e: e.infer("你好", reference_audio=wav, output_dir=t))),
            ("RifeEngine", lambda: _run_once(RifeEngine, lambda e: e.infer(vid_in, vid_out, speed_ratio=1.0))),
            ("LLMGeneralEngine", lambda: _run_once(LLMGeneralEngine, lambda e: e.infer("hello"))),
            # PaddleOCR: 空白图返回 0 个区域，但 infer 流程完整走通
            ("PaddleOCREngine", lambda: _run_once(PaddleOCREngine, lambda e: e.infer(img))),
            # FluxKontext: 推理耗时 ~10 分钟，full 模式仅验证加载
            ("FluxKontextEngine", lambda: _load_only(FluxKontextEngine)),
        ]
        checks = quick_checks if mode_norm == "quick" else full_checks

        for name, fn in checks:
            try:
                fn()
                passed += 1
                # logger.info("自检通过 item=%s mode=%s", name, mode_norm, layer="ENGINE", component="StartupCheck")
            except Exception as exc:
                failed += 1
                logger.warning("自检失败 item=%s mode=%s err=%s", name, mode_norm, exc, layer="ENGINE", component="StartupCheck")

    elapsed = round(time.perf_counter() - started, 2)
    logger.info(
        "自检结束 mode=%s passed=%s failed=%s elapsed=%.2fs",
        mode_norm,
        passed,
        failed,
        elapsed,
        layer="ENGINE",
        component="StartupCheck",
    )


def _load_only(engine_cls: type) -> None:
    """仅加载并立即释放：快速验证依赖、模型可用性与基础初始化。"""
    with engine_cls():
        return


def _run_once(engine_cls: type, infer_fn: Any) -> None:
    """完整模式：加载后执行一次最小推理。"""
    with engine_cls() as engine:
        infer_fn(engine)


def run_startup_check_async(*, enabled: bool = True, mode: str = "quick") -> None:
    """在后台线程执行自检，不阻塞服务启动。"""
    logger.info(f"启动自检 mode={mode} enabled={enabled}", layer="ENGINE", component="StartupCheck")
    if not enabled:
        logger.info("启动自检已禁用", layer="ENGINE", component="StartupCheck")
        return
    t = threading.Thread(target=_run_checks, kwargs={"mode": mode}, name="startup-check", daemon=True)
    t.start()
