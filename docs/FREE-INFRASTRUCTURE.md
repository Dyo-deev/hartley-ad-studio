# Free infrastructure: what is really available, and what this studio uses

Zero cost is the first rule of this project: no paid API keys, credits, subscriptions, paid GPUs or commercial video APIs,
and no payment method as a hidden dependency. This page records what was **verified from the providers' own documentation**
(fetched 2026-12-28) and what the studio therefore does.

## Decision

**The studio runs on computers you already have.** Everything it needs is open source and downloaded once from public addresses
without an account. None of the free cloud services below offers a graphics card that a program like this may use unattended and
without an account, so none is wired in. GitHub is used for what it is good at: hosting the code and running tests and builds.

If one computer is too slow, **other computers in your own network can help** (see the end of this page). That is the way to add
more free computing power without changing the studio.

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

- **Everything on the processor.** Video, pictures, lip-sync, voices, speech recognition, the script writer and FFmpeg all run
  without a graphics card. The video model normally needs a large card; the studio has its own 8-bit runner that streams it
  through about 3.3 GB of memory (see [ARCHITECTURE.md](ARCHITECTURE.md)). Measured times are in the [README](../README.md).
- **A plan for the memory.** The engine detects processor, memory (including container limits), disk and graphics card, knows
  the measured need of every job, runs heavy jobs one at a time, unloads idle models, and refuses a job that can never fit
  instead of crashing the computer. The complete studio needs a computer with about 12 GB of memory or more. On a smaller one it
  offers what fits and says why the rest does not.
- **No untested promises.** A graphics card is detected, but there is no code path for it yet, because none could be tested. The
  interface says so and does not offer it.

## Add more free computing power

`npm run studio:helper` turns another computer into a helper. It needs the same code and the same models, no account and no
service in between:

1. Open **Settings** in the studio and switch on "Let other computers in my network help". The studio then listens on port 4200
   and shows a command with a secret key.
2. Run this command on the other computer. It checks its models, connects, and takes over video, lip-sync, smoothing and
   sharpening jobs. With one helper, two scenes are made at the same time.
3. If a helper is closed or loses its connection, its job goes back into the queue and the studio finishes it itself.

A helper asks the studio for work, never the other way round, so nothing has to be opened on the helper's side. The same
connection would work for a computer with a graphics card: only the program that runs on the helper would need another model
runner, the studio itself stays as it is. Use it only in a network you trust: the connection is protected by the key but not
encrypted.

The studio does not automate free cloud accounts. If you run a helper by hand on a free notebook service, its terms apply (see
the table) and you must build the connection to your network yourself; this was not tested.
