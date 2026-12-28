"""Write Praat's pitch and formants for each WAV to <clip>.praat.json (development only; Praat is GPL).

uv run --no-project --with praat-parselmouth python -I tools/praat_reference.py test/fixtures
"""

import json
import math
import sys
from pathlib import Path

import parselmouth


# Praat's formant ceiling has to suit the voice, by the folder the clip is in: its usual 5000 Hz for the
# low voices and 5500 Hz for the high ones.
CEILING_HZ = {"bdl": 5000, "rms": 5000, "slt": 5500, "clb": 5500}


def reference(path: Path) -> list[dict[str, object]]:
    sound = parselmouth.Sound(str(path))
    pitch = sound.to_pitch(time_step=0.025, pitch_floor=60, pitch_ceiling=500)
    # Fine formant step, so reading at the pitch times needs almost no interpolation.
    formant = sound.to_formant_burg(
        time_step=0.005,
        max_number_of_formants=5,
        maximum_formant=CEILING_HZ[path.parent.name],
        window_length=0.025,
        pre_emphasis_from=50,
    )
    frames = []
    for t in pitch.xs():
        f0 = pitch.get_value_at_time(t)
        values = [formant.get_value_at_time(n, t) for n in (1, 2, 3, 4)]
        frames.append(
            {
                "t": round(float(t), 6),
                "f0": None if math.isnan(f0) else round(f0, 2),
                "formants": [None if math.isnan(v) else round(v, 2) for v in values],
            }
        )
    return frames


if __name__ == "__main__":
    for wav in sorted(Path(sys.argv[1]).rglob("*.wav")):
        wav.with_suffix(".praat.json").write_text(json.dumps(reference(wav), separators=(",", ":")) + "\n")
