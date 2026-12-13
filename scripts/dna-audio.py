"""Private, offline Music DNA preprocessing. The source audio is read only."""
from pathlib import Path
import struct
import json
import re
import tempfile
import sys
import numpy as np
import soundfile as sf
import soxr

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "dataset"
CACHE = ROOT / ".music-dna"
RATE = 44100


def decode(name, directory=DATA):
    path = directory / name
    if path.parent != directory or path.is_symlink() or path.stat().st_size > 96 * 1024**2:
        raise ValueError("Invalid source")
    with sf.SoundFile(path) as f:
        if f.channels not in (1, 2) or not 3 <= f.frames / f.samplerate <= 600:
            raise ValueError("Expected 3 seconds to 10 minutes of mono or stereo audio")
        x = f.read(dtype="float32", always_2d=True)
        if f.samplerate != RATE:
            x = soxr.resample(x, f.samplerate, RATE)
    return x


if __name__ == "__main__" and sys.argv[1:2] in (["decode"], ["decode-public"]):
    if sys.argv[1] == "decode-public":
        if not re.fullmatch(r"[0-9]+[.]mp3", sys.argv[2]):
            raise ValueError("Expected a numeric public track filename")
        audio = decode(sys.argv[2], ROOT / "public" / "audio")
    else:
        audio = decode(sys.argv[2])
    sys.stdout.buffer.write(struct.pack("<I", audio.shape[1]))
    sys.stdout.buffer.write(audio.T.astype("<f4", copy=False).tobytes())


def voice_features(mix, voice, offset):
    """Describe voiced frames in the estimated stem. Return nothing on weak evidence."""
    def power(x):
        return float(np.mean(x ** 2))
    if power(voice) < max(1e-8, power(mix) * .001):
        return None
    mono = voice.mean(axis=1)
    pitch_rate = 8000
    audio = soxr.resample(mono, RATE, pitch_rate)
    frames = np.lib.stride_tricks.sliding_window_view(audio, 400)[::160]
    centered = frames - frames.mean(1, keepdims=True)
    energy = np.mean(centered ** 2, axis=1)
    active = energy > max(1e-7, float(np.percentile(energy, 95)) * .012)
    # Normalized autocorrelation at 20 ms hops, restricted to 75–400 Hz.
    lags = np.arange(20, 107)
    pitches = []
    for pos in range(0, len(frames), 1000):
        batch = centered[pos:pos + 1000]
        ac = np.fft.irfft(np.abs(np.fft.rfft(batch, 1024))**2, 1024)[:, :110]
        cumul = np.column_stack((np.zeros(len(batch)), np.cumsum(batch**2, axis=1)))
        norm = cumul[:, 400-lags] + cumul[:, -1:] - cumul[:, lags]
        periodicity = 2 * ac[:, lags] / np.maximum(norm, 1e-9)
        peaks = (ac[:, lags] >= ac[:, lags-1]) & (ac[:, lags] > ac[:, lags+1])
        strong = peaks & (periodicity >= np.maximum(.60, .92 * np.max(periodicity*peaks, axis=1)[:,None]))
        valid = strong.any(1) & active[pos:pos+len(batch)]
        pitches.extend(pitch_rate / lags[strong.argmax(1)[valid]])
    if len(pitches) < max(30, .04 * len(frames)):
        return None
    # Count distinct envelope attacks. No words or syllables are inferred.
    env = np.convolve(np.sqrt(energy), [0.2,0.6,0.2], mode="same")
    attack = env[3:] - env[:-3]
    peaks = np.flatnonzero((attack[1:-1] > .16*np.percentile(env,95)) &
                           (attack[1:-1] >= attack[:-2]) & (attack[1:-1] > attack[2:])) + 1
    events, last = [], -10
    for t in peaks:
        if t - last >= 5:
            events.append(t)
            last = t
    # Compare upper energy with the speech band in active half-second windows.
    n = len(mono) // 22050
    blocks = mono[:n*22050].reshape(n, 22050)
    bins = np.abs(np.fft.rfft(blocks * np.hanning(22050)))**2
    body = bins[:, 75:5000].sum(1)
    hiss = bins[:, 2500:5000].sum(1)
    usable = body > .06 * np.percentile(body, 95)
    at = int(np.argmax(np.where(usable, hiss/np.maximum(body, 1e-10), 0)))
    low, center, high = np.percentile(pitches, [10, 50, 90])
    backing = mix - voice
    # Compare half-second spectra only where the stem has significant energy.
    if not usable.any() or not active.any():
        return None
    timbre = bins[usable, 75:5000].sum(axis=0)
    timbre /= max(float(timbre.sum()), 1e-10)
    db = 10 * np.log10(np.maximum(energy[active], 1e-10))
    # Keep absolute timestamps even on a short reference excerpt.
    times = np.asarray(events) / 50
    windows = []
    for second in range(0, len(mono) // RATE, 5):
        end = min(second+5, len(mono)/RATE)
        if end - second < 1:
            break
        segment = slice(second*50, round(end*50))
        density = np.count_nonzero((times >= second) & (times < end)) / (end-second)
        windows.append(dict(start=offset+second, end=round(offset+end, 3),
                            attacks=round(float(density), 2),
                            activity=round(float(active[segment].mean()), 3)))
    detail = dict(centroid=round(float(timbre @ (np.arange(75, 5000)*2))),
                  presence=round(float(timbre[925:2425].sum()), 4),
                  dynamics=round(float(np.percentile(db, 90)-np.percentile(db, 10)), 1),
                  windows=windows)
    return dict(detail=detail, start=offset, end=round(offset + len(mix) / RATE, 3),
                hz=round(float(center)), low=round(float(low)), high=round(float(high)),
                span=round(float(12 * np.log2(high/low)), 1),
                attacks=round(len(events)/(len(mix)/RATE), 2),
                activity=round(float(np.mean(active)), 3),
                level=round(10*np.log10(power(voice)/max(1e-10,power(backing))),1),
                upper=round(float(hiss[at]/max(body[at], 1e-10)),3), upperAt=offset+at/2)


def separator():
    import hashlib
    import urllib.request
    import onnxruntime as ort
    from demucs_onnx.inference import _chunked_separate_single, SOURCES
    model = CACHE / "models/htdemucs_fp16weights.onnx"
    digest = "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"
    if not model.exists():
        model.parent.mkdir(exist_ok=True, parents=True)
        tmp = model.with_suffix(".download")
        url = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/" + model.name
        print("Downloading HTDemucs weights. Audio stays on this computer.", flush=True)
        urllib.request.urlretrieve(url, tmp)
        if hashlib.sha256(tmp.read_bytes()).hexdigest() != digest:
            raise ValueError("Invalid model download")
        tmp.replace(model)
    if hashlib.sha256(model.read_bytes()).hexdigest() != digest:
        raise ValueError("Invalid HTDemucs model")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), sess_options=opts, providers=["CPUExecutionProvider"])

    def separate(mix):
        result = _chunked_separate_single(session, SOURCES, mix.T.copy(), wanted=["vocals"], progress=False)
        return result["vocals"].T
    return separate


def repeating_background(mix):
    """Estimate a foreground from non-local repetition and stereo position.

    Compare log-spectrum frames outside a 1.5 s exclusion zone, estimate the
    repeating bed with a median, then attenuate off-center and sub-bass bins.
    The foreground also contains non-repeating instruments.
    """
    sr, width, hop = 22050, 1024, 256
    audio = soxr.resample(mix, RATE, sr)
    win = np.hanning(width).astype("float32")
    center = audio.mean(1)
    side = (audio[:, 0] - audio[:, 1]) * .5

    def frames(x):
        return np.lib.stride_tricks.sliding_window_view(
            np.pad(x, (width//2, width)), width)[::hop]

    mids, sides = frames(center), frames(side)
    # Hold the spectral envelopes only. The complex spectra are consumed in blocks.
    mag = np.empty((len(mids), width//2+1), dtype="float32")
    for start in range(0, len(mids), 512):
        sl = slice(start, start+512)
        mag[sl] = np.abs(np.fft.rfft(mids[sl] * win))
    features = np.sqrt(mag[:, 1:].reshape(len(mids), 64, 8).sum(2))
    features /= np.maximum(1e-8, np.linalg.norm(features, axis=1, keepdims=True))
    anchors = np.arange(0, len(mids), max(1, len(mids)//1700))
    hz = np.fft.rfftfreq(width, 1/sr)
    band = np.minimum(1, (hz/140)**4) * np.minimum(1, (9200/np.maximum(hz,1))**4)
    output = np.zeros(len(center)+width*2, dtype="float32")
    weights = np.zeros_like(output)
    for start in range(0, len(mids), 256):
        sl = slice(start, start+256)
        similarity = features[sl] @ features[anchors].T
        near = np.abs(np.arange(start,start+len(similarity))[:,None]-anchors[None,:]) < 1.5*sr/hop
        similarity[near] = -1
        neighbors = anchors[np.argpartition(-similarity, 9, axis=1)[:,:9]]
        repeat = np.median(mag[neighbors], axis=1)
        mid = np.fft.rfft(mids[sl]*win)
        wide = np.abs(np.fft.rfft(sides[sl]*win))
        foreground = np.maximum(0, mag[sl] - .8*repeat)
        mask = foreground**2/(foreground**2 + (1.3*repeat)**2 + (1.8*wide)**2 + 1e-10)
        time = np.fft.irfft(mid * mask * band, axis=1)*win
        for i, frame in enumerate(time):
            j = (start+i)*hop
            output[j:j+width] += frame
            weights[j:j+width] += win**2
    region = slice(width//2, width//2+len(center))
    mono = soxr.resample(output[region]/np.maximum(weights[region], 1e-7), sr, RATE)
    return np.repeat(np.pad(mono, (0,max(0,len(mix)-len(mono))))[:len(mix),None],2,axis=1)


def stem_envelope(samples):
    """Return one RMS level per second, with both stems on the same dB scale."""
    n = len(samples) // RATE
    power = np.mean(samples[:n*RATE].reshape(n, -1) ** 2, axis=1)
    if len(samples) > n*RATE:
        power = np.append(power, np.mean(samples[n*RATE:] ** 2))
    return np.round(10*np.log10(np.maximum(1e-10, power)), 1).astype(float).round(1).tolist()


def add_curves(dest):
    profile = dest / "profile.json"
    if not profile.is_file():
        return
    info = json.loads(profile.read_text())
    if not info.get("full") or not info.get("voice") or "curves" in info["voice"]:
        return
    curves = []
    for track in ("vocals.wav", "backing.wav"):
        signal, sr = sf.read(dest / track, dtype="float32", always_2d=True)
        if sr != RATE:
            raise ValueError("Unexpected stem sample rate")
        curves.append(stem_envelope(signal))
    info["voice"]["curves"] = curves
    tmp = dest / "profile.new"
    tmp.write_text(json.dumps(info, allow_nan=False))
    tmp.replace(profile)


if __name__ == "__main__" and sys.argv[1:2] == ["curves"]:
    for folder in (CACHE / "stems").iterdir():
        if folder.is_dir() and not folder.is_symlink():
            add_curves(folder)


def prepare(separate, path, full):
    dest = CACHE / "stems" / path.name
    profile = dest / "profile.json"
    stamp = dict(version=1, method="REPET" if separate == repeating_background else "Demucs", size=path.stat().st_size, modified=path.stat().st_mtime_ns // 1000000)
    if profile.exists():
        old = json.loads(profile.read_text())
        if (old.get("method") == "Demucs" and stamp["method"] == "REPET" and
            old.get("size")==stamp["size"] and old.get("modified")==stamp["modified"]):
            return
        if all(old.get(k)==v for k,v in stamp.items()) and (not full or
            (old.get("full") and all((dest/k).exists() for k in ("vocals.wav", "backing.wav")))):
            if old.get("detailVersion") == 1:
                return
            if old.get("full"):
                # Upgrade cached full-length stems without re-encoding the WAVs.
                vocal, sr = sf.read(dest/"vocals.wav", dtype="float32", always_2d=True)
                bed, other_sr = sf.read(dest/"backing.wav", dtype="float32", always_2d=True)
                if sr == other_sr == RATE and vocal.shape == bed.shape:
                    details = voice_features(vocal+bed, vocal, 0)
                    if details is not None:
                        details["curves"] = [stem_envelope(vocal), stem_envelope(bed)]
                        old.update(voice=details, detailVersion=1)
                        tmp = dest/"profile.new"
                        tmp.write_text(json.dumps(old, allow_nan=False))
                        tmp.replace(profile)
                        print("Upgraded", path.name, flush=True)
                        return
                raise ValueError("Check existing stems before rebuilding")
    mix = decode(path.name)
    if mix.shape[1] == 1:
        mix = np.repeat(mix, 2, axis=1)
    start = 0
    if not full:
        index = CACHE / "index" / (path.name + ".json")
        if index.exists():
            cached = json.loads(index.read_text())
            if cached.get("size")==stamp["size"] and int(cached.get("mtimeMs",0))==stamp["modified"]:
                start = cached["dna"]["preview"]["start"]
        else:
            start = max(0, int(len(mix)/RATE/2)-7)
        start = min(start,max(0,len(mix)//RATE-15))
        mix = mix[start*RATE:(start+15)*RATE]
    print("Separating", path.name, "full mix" if full else "excerpt", flush=True)
    voice = separate(mix)
    if not np.isfinite(voice).all():
        raise ValueError("Invalid separation output")
    info = voice_features(mix, voice, start)
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        if full:
            back = mix - voice
            if info is not None:
                info["curves"] = [stem_envelope(voice), stem_envelope(back)]
            scale = max(1, float(np.max(np.abs(voice))), float(np.max(np.abs(back)))) * 1.01
            for name, samples in (("vocals.wav", voice), ("backing.wav", back)):
                out = Path(tmp)/name
                sf.write(out, samples/scale, RATE, subtype="PCM_16")
                out.replace(dest/name)
        result = dict(**stamp, full=full, voice=info, detailVersion=1)
        temp = Path(tmp)/"profile.json"
        temp.write_text(json.dumps(result, allow_nan=False))
        temp.replace(profile)
    print(path.name, "full" if full else "excerpt", info and info["hz"], flush=True)


if __name__ == "__main__" and sys.argv[1:2] == ["stems"]:
    files = [p for p in DATA.iterdir() if p.is_file() and not p.is_symlink() and
             p.suffix.lower() in (".mp3",".wav",".flac",".ogg") and not re.match("instr[-_ ]",p.name,re.I)]
    def original(p):
        return bool(re.match("my[ _-]?song", p.name, re.I))
    targets = [a for a in sys.argv[2:] if not a.startswith("--")]
    if targets and set(targets).difference(p.name for p in files):
        sys.exit("Specify a non-beat audio filename from dataset/.")
    separate = repeating_background if "--repet" in sys.argv else separator()
    failed = 0
    for path in sorted(files, key=lambda p:(not original(p), p.name.lower())):
        if targets and path.name not in targets:
            continue
        try:
            prepare(separate, path, original(path) or "--full" in sys.argv or bool(targets))
        except Exception as exc:
            print("Could not separate",path.name,exc, file=sys.stderr)
            failed += 1
    sys.exit(1 if failed else 0)
