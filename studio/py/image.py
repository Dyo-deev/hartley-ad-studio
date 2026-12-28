"""Image generation: Realistic Vision V5.1 (SD 1.5, CreativeML OpenRAIL-M) + LCM-LoRA for 4-6 step CPU sampling,
IP-Adapter-Plus-Face (Apache-2.0) for character identity."""
import os
import time

from common import Cancelled, check_cancel, model_path, threads, release_memory

_pipe = None
_ip_loaded = False

REALISM = "RAW photo, natural skin texture, soft natural light, 35mm film, shallow depth of field, high detail"
NEGATIVE = ("cartoon, anime, 3d render, cgi, illustration, painting, sketch, text, watermark, logo, cropped face, out of frame, "
            "worst quality, low quality, blurry, jpeg artifacts, deformed, disfigured, bad anatomy, extra fingers, mutated hands, "
            "fused fingers, extra limbs, long neck, cloned face, plastic skin, uncanny")


def _load():
    global _pipe, _ip_loaded
    if _pipe is not None:
        return _pipe
    import torch
    from diffusers import AutoencoderKL, LCMScheduler, StableDiffusionPipeline
    torch.set_num_threads(threads())
    vae = AutoencoderKL.from_pretrained(model_path("sd-vae-ft-mse"))
    ckpt = os.path.join(model_path("realistic-vision-v5.1"), "Realistic_Vision_V5.1_fp16-no-ema.safetensors")
    pipe = StableDiffusionPipeline.from_single_file(ckpt, vae=vae, safety_checker=None, config=model_path("sd15-config"), local_files_only=True,
                                                    torch_dtype=torch.float32)
    pipe.scheduler = LCMScheduler.from_config(pipe.scheduler.config)
    pipe.load_lora_weights(model_path("lcm-lora-sd15"), weight_name="pytorch_lora_weights.safetensors")
    pipe.fuse_lora()
    pipe.unload_lora_weights()
    pipe.load_ip_adapter(model_path("ip-adapter-plus-face-sd15"), subfolder="models", weight_name="ip-adapter-plus-face_sd15.safetensors",
                         image_encoder_folder=None)
    pipe.vae.enable_tiling()
    pipe.vae.enable_slicing()
    pipe.set_progress_bar_config(disable=True)
    _pipe = pipe
    return pipe


def fit_prompt(tokenizer, parts, limit=75):
    """Join prompt parts (most important first) until the CLIP 77-token window is full."""
    used = []
    for part in parts:
        part = (part or "").strip().strip(",")
        if not part:
            continue
        trial = ", ".join(used + [part])
        if len(tokenizer(trial).input_ids) - 2 > limit:
            if not used:  # a single over-long part: cut words
                words = part.split()
                while words and len(tokenizer(", ".join(words)).input_ids) - 2 > limit:
                    words.pop()
                used.append(" ".join(words))
            continue
        used.append(part)
    return ", ".join(used)


def _embeds(paths, cfg):
    import torch
    pos, neg = [], []
    for p in paths:
        d = torch.load(p, weights_only=True)
        pos.append(d["pos"])
        neg.append(d["neg"])
    pos = torch.stack(pos).mean(0)  # average several references of the same person
    neg = torch.stack(neg).mean(0)
    pos, neg = pos[None, None, ...], neg[None, None, ...]  # [1 image, 1 adapter, tokens, dim] as diffusers expects
    return torch.cat([neg, pos], 0) if cfg else pos


def generate(p, progress):
    """params: parts[] (prompt pieces, priority order) or prompt, negative, width, height, steps, guidance, seed, out,
    refs[] (embedding files from embed_reference), ipScale."""
    import torch
    pipe = _load()
    t0 = time.time()
    W, H = int(p.get("width", 512)), int(p.get("height", 896))
    steps = int(p.get("steps", 5))
    guidance = float(p.get("guidance", 1.5))
    cfg = guidance > 1.0
    prompt = fit_prompt(pipe.tokenizer, p.get("parts") or [p["prompt"]])
    negative = p.get("negative") or NEGATIVE
    refs = [r for r in (p.get("refs") or []) if os.path.exists(r)]
    kwargs = {}
    if refs:
        pipe.set_ip_adapter_scale(float(p.get("ipScale", 0.62)))
        kwargs["ip_adapter_image_embeds"] = [_embeds(refs, cfg)]
    else:
        pipe.set_ip_adapter_scale(0.0)
        zeros = torch.zeros(1, 1, 257, 1280)
        kwargs["ip_adapter_image_embeds"] = [torch.cat([zeros, zeros], 0) if cfg else zeros]

    def on_step(pp, i, t, cb):
        check_cancel()
        progress(5 + 80 * (i + 1) / steps, f"Sampling step {i + 1}/{steps}")
        return cb

    progress(2, "Model ready, sampling")
    gen = torch.Generator().manual_seed(int(p.get("seed", 1)))
    out = pipe(prompt=prompt, negative_prompt=negative if cfg else None, width=W, height=H, num_inference_steps=steps, guidance_scale=guidance,
               generator=gen, callback_on_step_end=on_step, output_type="latent", **kwargs)
    progress(88, "Decoding image")
    check_cancel()
    latents = out.images
    with torch.inference_mode():
        img = pipe.vae.decode(latents / pipe.vae.config.scaling_factor, return_dict=False)[0]
    img = pipe.image_processor.postprocess(img, output_type="pil")[0]
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    img.save(p["out"])
    return {"path": p["out"], "prompt": prompt, "seed": int(p.get("seed", 1)), "width": W, "height": H, "steps": steps, "seconds": round(time.time() - t0, 1),
            "identityRefs": len(refs)}


def embed_reference(p, progress):
    """params: image, out. Face-crops the image and stores CLIP-ViT-H features for the IP-Adapter."""
    global _pipe
    import torch
    from PIL import Image
    from transformers import CLIPImageProcessor, CLIPVisionModelWithProjection
    import faces
    _pipe = None  # the encoder is large; free the sampler first
    release_memory()
    src = p["image"]
    crop = p["out"] + ".face.png"
    r = faces.crop_face({"path": src, "out": crop, "margin": float(p.get("margin", 0.5))})
    use = crop if r.get("found") else src
    progress(10, "Loading image encoder")
    torch.set_num_threads(threads())
    base = model_path("clip-vit-h-image-encoder", "models", "image_encoder")
    enc = CLIPVisionModelWithProjection.from_pretrained(base, torch_dtype=torch.float32).eval()
    proc = CLIPImageProcessor()
    px = proc(Image.open(use).convert("RGB"), return_tensors="pt").pixel_values
    with torch.inference_mode():
        pos = enc(px, output_hidden_states=True).hidden_states[-2]
        neg = enc(torch.zeros_like(px), output_hidden_states=True).hidden_states[-2]
    os.makedirs(os.path.dirname(p["out"]), exist_ok=True)
    torch.save({"pos": pos[0].clone(), "neg": neg[0].clone()}, p["out"])
    del enc
    release_memory()
    return {"path": p["out"], "faceFound": bool(r.get("found")), "cropPath": crop if r.get("found") else None}


def unload():
    global _pipe
    _pipe = None
    release_memory()
