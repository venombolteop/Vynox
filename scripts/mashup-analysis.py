"""Estimate tempo, first beat phase and major/minor key from bounded local PCM."""
import json
import sys
import wave
import numpy as np

MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

def analyze(file):
    with wave.open(file, "rb") as reader:
        rate = reader.getframerate()
        if rate != 22050 or reader.getnchannels() != 1 or reader.getsampwidth() != 2:
            raise ValueError("Expected mono 22050-Hz 16-bit PCM")
        samples = np.frombuffer(reader.readframes(min(reader.getnframes(), rate*120)), dtype="<i2").astype(np.float64)/32768
    size, hop = 4096, 512
    window = np.hanning(size)
    freqs = np.fft.rfftfreq(size, 1/rate)
    mask = (freqs >= 65) & (freqs <= 3000)
    pitches = np.mod(np.rint(69 + 12*np.log2(freqs[mask]/440)).astype(int),12)
    chroma = np.zeros(12)
    previous = None
    flux = []
    for start in range(0, len(samples)-size+1, hop):
        magnitude = np.abs(np.fft.rfft(samples[start:start+size]*window))
        compressed = np.log1p(magnitude)
        flux.append(float(np.maximum(compressed-previous,0).sum()) if previous is not None else 0)
        previous = compressed
        # Weight local spectral peaks over broad-band bins.
        spectrum = magnitude[mask]
        chroma += np.bincount(pitches, weights=spectrum, minlength=12)
    bpm = phase = tempo_confidence = key_confidence = 0.0
    key = None
    mode = None
    if len(flux) > 200 and np.std(flux) > 1e-4:
        env = np.asarray(flux)
        centered = env - env.mean()
        denom = np.dot(centered,centered)
        candidates = [(float(np.dot(centered[k:],centered[:-k])/denom),k)
                      for k in range(max(1,round(rate/hop*60/190)),round(rate/hop*60/55)+1)]
        score, lag = max(candidates)
        if score > .08:
            bpm = 60*rate/hop/lag
            tempo_confidence = min(1.,max(0.,score))
            phase = float(np.argmax([env[i::lag].sum() for i in range(lag)])*hop/rate)
    if np.std(chroma) > 1e-4:
        normalized = (chroma-chroma.mean())/max(np.linalg.norm(chroma-chroma.mean()),1e-9)
        ranks = []
        for name, profile in (("major",MAJOR),("minor",MINOR)):
            for root in range(12):
                template = np.roll(profile,root)
                centered = template-template.mean()
                ranks.append((float(np.dot(centered/np.linalg.norm(centered),normalized)),root,name))
        ranks.sort(reverse=True)
        score, key, mode = ranks[0]
        key_confidence = min(1.,max(0.,(score-ranks[1][0])*4))
        if score < .5 or key_confidence < .05:
            key,mode = None,None
    return dict(bpm=round(bpm,3),phase=round(phase,3),tempoConfidence=round(tempo_confidence,3),
                key=key,mode=mode,keyConfidence=round(key_confidence,3))

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Specify exactly one WAV file")
    print(json.dumps(analyze(sys.argv[1]), allow_nan=False))
