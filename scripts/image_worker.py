"""Local CPU image worker for VenomX."""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import logging
import os
import random
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings(
    "ignore", message=r".*(unauthenticated requests|local_dir_use_symlinks).*"
)

os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("HF_HOME", str(Path(__file__).resolve().parent / ".imgcache"))
os.environ.setdefault("DIFFUSERS_VERBOSITY", "error")
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")

logging.getLogger("huggingface_hub").setLevel(logging.ERROR)

import torch
from diffusers import (
    AutoPipelineForImage2Image,
    AutoPipelineForText2Image,
    DPMSolverMultistepScheduler,
)
from diffusers.utils import logging as diffusers_logging
from PIL import Image, ImageFilter
from transformers.utils import logging as transformers_logging

diffusers_logging.set_verbosity_error()
transformers_logging.set_verbosity_error()
logging.getLogger("diffusers").setLevel(logging.ERROR)
logging.getLogger("transformers").setLevel(logging.ERROR)
logging.getLogger("huggingface_hub").setLevel(logging.ERROR)

NEGATIVE = (
    "child, minor, teenage, nsfw, explicit, nudity, low quality, worst quality, "
    "blurry, bad anatomy, malformed hands, bad hands, missing fingers, extra "
    "fingers, fused fingers, mutated hands, deformed fingers, poorly drawn "
    "hands, extra limbs, disconnected limbs, poorly drawn face, jpeg artifacts, "
    "watermark, signature, garbled text, misspelled text, extra text"
)

_EVENTS = None
RATIOS = {
    "1:1": (1, 1), "16:9": (16, 9), "9:16": (9, 16),
    "4:3": (4, 3), "3:4": (3, 4), "3:2": (3, 2),
    "2:3": (2, 3), "4:1": (4, 1), "21:9": (21, 9),
}


def ratio_dims(ratio: str, long_side: int, short_side: int) -> tuple[int, int]:
    a, b = RATIOS.get(ratio, (1, 1))
    if a >= b:
        width, height = long_side, max(short_side, round(long_side * b / a))
    else:
        height, width = long_side, max(short_side, round(long_side * a / b))
    return (max(256, round(width / 16) * 16), max(256, round(height / 16) * 16))


def emit(payload: dict) -> None:
    line = json.dumps(payload) + "\n"
    if _EVENTS is None:
        print(line, end="", flush=True)
        return
    _EVENTS.write(line)
    _EVENTS.flush()


def _load_pipeline(model: str, local_only: bool):
    options = {"dtype": torch.float32, "use_safetensors": True}
    if local_only:
        options["local_files_only"] = True
    try:
        return AutoPipelineForText2Image.from_pretrained(
            model,
            safety_checker=None,
            requires_safety_checker=False,
            **options,
        )
    except Exception:
        return AutoPipelineForText2Image.from_pretrained(model, **options)


def load_pipeline(model: str):
    try:
        return _load_pipeline(model, local_only=True)
    except Exception:
        emit({"stage": "loading", "percent": 5, "detail": "Downloading model once"})
        return _load_pipeline(model, local_only=False)


def run_zimage(args: argparse.Namespace) -> None:
    """Official Z-Image-Turbo pipeline; keep its flow-matching scheduler."""
    from diffusers import ZImagePipeline

    started = time.perf_counter()
    model_dir = os.environ.get("ZIMAGE_MODEL_DIR")
    model = model_dir or args.model
    # BF16 is faster only on a CPU with native BF16 instructions. Other CPUs
    # use FP32 instead of slow software emulation. Always keep CPU placement.
    try:
        flags = Path("/proc/cpuinfo").read_text().lower()
    except OSError:
        flags = ""
    native_bf16 = "avx512_bf16" in flags or "amx_bf16" in flags
    dtype = torch.bfloat16 if native_bf16 else torch.float32
    try:
        os.nice(10)  # interactive VC remains more responsive under load
    except OSError:
        pass
    emit({"stage": "loading", "percent": 3, "detail": "Loading local Z-Image Turbo"})
    pipe = ZImagePipeline.from_pretrained(
        model, dtype=dtype, local_files_only=bool(model_dir),
        use_safetensors=True,
    )
    pipe.to("cpu")
    pipe.set_progress_bar_config(disable=True)
    width, height = ratio_dims(args.ratio, max(512, min(1024, int(args.size) // 16 * 16)), 256)
    steps = 9

    def on_step(_pipe, index, _timestep, kwargs):
        emit({"stage": "base", "percent": min(90, 8 + int((index + 1) * 82 / steps)),
              "detail": f"Refining image {index + 1}/{steps}"})
        return kwargs

    emit({"stage": "base", "percent": 8, "detail": f"Generating {width}×{height} composition"})
    with torch.inference_mode():
        image = pipe(
            prompt=args.prompt, height=height, width=width, num_inference_steps=steps,
            guidance_scale=0.0, generator=torch.Generator(device="cpu").manual_seed(args.seed),
            callback_on_step_end=on_step,
        ).images[0]
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    image.save(output, optimize=True)
    emit({"done": True, "stage": "done", "percent": 100, "detail": "Ready",
          "path": str(output), "seed": args.seed, "resolution": f"{image.width}x{image.height}",
          "seconds": round(time.perf_counter() - started, 2)})


def run(args: argparse.Namespace) -> None:
    started = time.perf_counter()
    threads = int(os.getenv("IMAGE_THREADS", "32"))
    torch.set_num_threads(max(1, threads))
    torch.set_num_interop_threads(max(1, min(4, threads)))

    if args.model.lower() == "tongyi-mai/z-image-turbo":
        return run_zimage(args)

    emit({"stage": "loading", "percent": 3, "detail": "Tailoring the scene"})

    with contextlib.redirect_stderr(io.StringIO()):
        pipe = load_pipeline(args.model)

    is_sdxl = "StableDiffusionXL" in type(pipe).__name__
    is_turbo = is_sdxl and any(
        tag in args.model.lower() for tag in ("turbo", "lightning")
    )
    steps = args.steps
    guidance = 7.5
    base_long = max(512, min(768, int(args.size))) if is_sdxl else 512
    upscale_long = max(base_long, min(1536, int(args.upscale)))
    width, height = ratio_dims(args.ratio, base_long, 256)
    up_width, up_height = ratio_dims(args.ratio, upscale_long, 256)
    if is_sdxl:
        if is_turbo:
            steps = max(4, min(8, args.steps))
            guidance = 2.0
        else:
            steps = max(args.steps, 20)

    pipe.scheduler = DPMSolverMultistepScheduler.from_config(
        pipe.scheduler.config, final_sigmas_type="sigma_min"
    )
    pipe.set_progress_bar_config(disable=True)
    pipe.to("cpu")

    use_hires = not args.no_hires and not is_sdxl and (up_width > width or up_height > height)
    emit({"stage": "base", "percent": 8, "detail": f"Sketching {width}×{height} composition"})

    base_end = 70 if use_hires else 85

    def on_step(_pipe, step: int, _timestep, callback_kwargs):
        fraction = (step + 1) / max(1, steps)
        percent = 8 + int(fraction * (base_end - 8))
        emit({
            "stage": "base",
            "percent": min(base_end, percent),
            "detail": f"Refining details {step + 1}/{steps}",
        })
        return callback_kwargs

    negative = NEGATIVE
    if args.negative:
        negative = f"{negative}, {args.negative}"

    generator = torch.Generator(device="cpu").manual_seed(args.seed)
    with torch.inference_mode():
        image = pipe(
            args.prompt,
            negative_prompt=negative,
            height=height,
            width=width,
            num_inference_steps=steps,
            guidance_scale=guidance,
            generator=generator,
            callback_on_step_end=on_step,
        ).images[0]

    if use_hires:
        hires_steps = max(12, min(24, steps))
        emit({"stage": "hires", "percent": 74, "detail": "Adding fine details"})

        def on_hires_step(_pipe, step: int, _timestep, callback_kwargs):
            fraction = (step + 1) / max(1, hires_steps)
            percent = 74 + int(fraction * 18)
            emit({
                "stage": "hires",
                "percent": min(92, percent),
                "detail": f"Adding fine details {step + 1}/{hires_steps}",
            })
            return callback_kwargs

        with contextlib.redirect_stderr(io.StringIO()):
            img2img = AutoPipelineForImage2Image.from_pipe(pipe)
        img2img.scheduler = pipe.scheduler
        img2img.set_progress_bar_config(disable=True)
        img2img.to("cpu")
        with torch.inference_mode():
            image = img2img(
                args.prompt,
                image=image.resize((up_width, up_height), Image.Resampling.LANCZOS),
                negative_prompt=negative,
                strength=args.hires_strength,
                num_inference_steps=hires_steps,
                guidance_scale=guidance,
                generator=torch.Generator(device="cpu").manual_seed(args.seed),
                callback_on_step_end=on_hires_step,
            ).images[0]

    emit({"stage": "finishing", "percent": 95, "detail": "Polishing the final image"})

    if (up_width, up_height) != image.size:
        image = image.resize((up_width, up_height), Image.Resampling.LANCZOS)
    if up_width > width or up_height > height:
        image = image.filter(ImageFilter.UnsharpMask(radius=1.0, percent=65, threshold=2))

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    image.save(output, optimize=True)

    emit({
        "done": True,
        "stage": "done",
        "percent": 100,
        "detail": "Ready",
        "path": str(output),
        "seed": args.seed,
        "resolution": f"{image.width}x{image.height}",
        "seconds": round(time.perf_counter() - started, 2),
    })


def main() -> None:
    global _EVENTS

    parser = argparse.ArgumentParser()
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--events")
    parser.add_argument("--model", default="stablediffusionapi/anything-v5")
    parser.add_argument("--ratio", default="1:1", choices=sorted(RATIOS))
    parser.add_argument("--seed", type=int, default=random.randint(1, 2_147_483_647))
    parser.add_argument("--steps", type=int, default=30)
    parser.add_argument("--size", type=int, default=512)
    parser.add_argument("--upscale", type=int, default=1024)
    parser.add_argument("--negative", default="")
    parser.add_argument("--hires-strength", type=float, default=0.38)
    parser.add_argument("--no-hires", action="store_true")
    args = parser.parse_args()

    if args.events:
        _EVENTS = open(args.events, "w", encoding="utf-8")
    try:
        run(args)
    finally:
        if _EVENTS is not None:
            _EVENTS.close()
            _EVENTS = None


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit({"error": f"{type(exc).__name__}: {exc}"})
        raise
