# Free infrastructure: what is really available, and what this studio uses

Zero cost is the first rule of this project: no paid API keys, credits, subscriptions, paid GPUs or commercial video APIs,
and no payment method as a hidden dependency. This page records what was **verified from the providers' own documentation**
(fetched 2026-12-28) and what the studio therefore does.

## Decision

**The studio runs locally on hardware you already have.** Everything it needs is open source and downloaded once from public
URLs without an account. No free cloud service listed below offers an unattended, no-account GPU that this kind of pipeline can
legitimately use, so none is wired in. GitHub is used for what it is good at: hosting the code and running tests and builds.

## What each free service actually offers

| Service | Verified facts | Fit for this studio |
|---|---|---|
| **GitHub Actions** (docs.github.com, billing for Actions) | Standard GitHub-hosted runners are **free in public repositories**. Free plan private repositories get a $12 monthly compute allowance (about 2,000 Linux minutes at $0.006/min: our arithmetic) and 500 MB artifact storage. **Larger runners, including any GPU runner, are billed even in public repositories and need a payment method.** Standard runners are CPU-only. | Used for tests, typecheck, build, dependency/licence verification and Pages deployment. **Cannot run AI video generation**: there is no free GPU, and using Actions as a render farm would be an abuse of the service. |
| **Google Colab** (research.google.com/colaboratory/faq) | Free GPUs are "heavily restricted"; resources are "not guaranteed and not unlimited"; limits are not published; free sessions last at most 12 hours and time out when idle. Free-tier runtimes may be terminated for remote control (SSH/desktops) or for working mainly through a web UI. Banned everywhere: serving media/web services, proxies, using multiple accounts to get around limits, and **deepfakes**. | **Not integrated.** It cannot be driven unattended without breaking its terms, needs a Google account, and photorealistic people are a deepfake-policy risk. Fine for a person running a notebook by hand. |
| **Hugging Face Spaces / ZeroGPU** (huggingface.co/docs/hub) | Static Spaces are free. Gradio and Docker Spaces that run compute need a paid plan to create; free personal accounts in good standing can host up to 2 ZeroGPU Gradio Spaces. ZeroGPU daily quota: 2 min unauthenticated, **5 min free account**, 40 min PRO; default call limit 60 s; Gradio SDK only. CPU Basic is 2 vCPU / 16 GB. | Not integrated: 5 GPU-minutes a day is too small for a video, it requires an account, and the studio's rule is no mandatory accounts. |
| **Kaggle Notebooks** | The documentation pages could not be read by the fetch tool (they returned only a title), so **no figure is stated here**. | Not integrated, not verified. |
| **Hugging Face Hub model downloads** | Public, ungated model files download without an account; some repositories (for example FLUX.1) are gated and need a free login. | Used for downloads, only from ungated repositories, with SHA-256 verification. |
| **Oracle / AWS / GCP / Azure free tiers** | Not researched here. They require a credit card, which breaks the rule that no payment method may be a dependency. | Excluded by rule. |

## What the studio does instead

- **CPU-first.** The image stack (Realistic Vision + LCM-LoRA), the identity adapter, depth, speech, recognition, the local
  language model and FFmpeg all run on a CPU with 8 GB of RAM. Measured on 4 vCPUs with no GPU: about 2 minutes per
  512x896 image, a few seconds per camera-move clip, speech faster than real time, about 9 words per second for the
  script writer.
- **A resource manager.** It detects CPU, RAM (including container limits), disk and any NVIDIA GPU, keeps a measured memory
  budget, runs heavy jobs one at a time, unloads idle models to fit the next one, and refuses a job that can never fit
  instead of crashing the machine.
- **GPU is automatic if you have one.** Nothing is faster than detecting a CUDA GPU and using it, but the code paths for
  GPU-only models (Wan, CogVideoX, LTX-Video) are deliberately **not** shipped because they could not be tested here.

## What would be needed for more

Generative video (real subject motion) needs a CUDA GPU or well over 8 GB of RAM. The honest zero-cost routes are: run the
studio on a machine you own that has a GPU, or run the model notebooks by hand on a free notebook service within its terms.
The studio does not automate free-tier cloud services.
