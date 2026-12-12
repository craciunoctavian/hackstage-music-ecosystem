"""Offline DSP checks. Run with the Python environment used by dna:prepare."""
from pathlib import Path
import runpy
import unittest

import numpy as np


api = runpy.run_path(str(Path(__file__).parents[1] / "scripts" / "dna-audio.py"))
sr = api["RATE"]


class AudioChecks(unittest.TestCase):
    def test_silence_and_insufficient_vocal_energy(self):
        mix = np.ones((sr * 4, 2), dtype="float32")
        self.assertIsNone(api["voice_features"](mix, mix * 0, 5))
        self.assertIsNone(api["voice_features"](mix, mix * 0.001, 5))

    def test_voiced_tone_pitch_and_level(self):
        t = np.arange(sr * 4) / sr
        x = np.repeat((0.2 * np.sin(2 * np.pi * 160 * t))[:, None], 2, axis=1).astype("float32")
        result = api["voice_features"](x * 1.5, x, 12)
        self.assertAlmostEqual(result["hz"], 160, delta=3)
        self.assertAlmostEqual(result["level"], 6.02, delta=0.1)
        self.assertEqual((result["start"], result["end"]), (12, 16))
        self.assertGreaterEqual(result["upperAt"], 12)
        self.assertLess(result["upperAt"], 16)

    def test_curve_keeps_last_partial_second(self):
        track = np.ones((2 * sr + 1, 2), dtype="float32")
        track[sr:2 * sr] = 0.5
        self.assertEqual(api["stem_envelope"](track), [0, -6, 0])

    def test_foreground_estimate_preserves_time_and_left_right_alignment(self):
        x = np.zeros((sr * 4 + 1, 2), dtype="float32")
        x[20000:21000] = 0.2
        y = api["repeating_background"](x)
        self.assertEqual(x.shape, y.shape)
        self.assertTrue(np.all(np.isfinite(y)))
        np.testing.assert_array_equal(y[:, 0], y[:, 1])

if __name__ == "__main__":
    unittest.main()
