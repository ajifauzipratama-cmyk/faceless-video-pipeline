import sys
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import generate_tts  # noqa: E402


class TestGenerateTts(unittest.TestCase):
    def test_segment_hash_stability_and_sensitivity(self) -> None:
        h1 = generate_tts.segment_hash("id-ID-ArdiNeural", "+0%", "Halo dunia")
        h2 = generate_tts.segment_hash("id-ID-ArdiNeural", "+0%", "Halo dunia")
        self.assertEqual(h1, h2)
        self.assertEqual(len(h1), 64)

        self.assertNotEqual(
            h1, generate_tts.segment_hash("id-ID-GadisNeural", "+0%", "Halo dunia")
        )
        self.assertNotEqual(
            h1, generate_tts.segment_hash("id-ID-ArdiNeural", "+10%", "Halo dunia")
        )
        self.assertNotEqual(
            h1, generate_tts.segment_hash("id-ID-ArdiNeural", "+0%", "Halo dunia!")
        )

    def test_distribute_words_monotonic_and_proportional(self) -> None:
        words = ["a", "produktif", "ok"]
        result = generate_tts.distribute_words(words, 100, 1300)

        self.assertEqual(len(result), 3)
        self.assertEqual(result[0][1], 100)
        self.assertEqual(result[-1][2], 1300)

        durations = [end - start for _, start, end in result]
        self.assertGreater(durations[1], durations[0])
        self.assertGreater(durations[1], durations[2])

        for idx in range(1, len(result)):
            self.assertGreaterEqual(result[idx][1], result[idx - 1][1])
            self.assertGreaterEqual(result[idx][2], result[idx][1])

        self.assertEqual(generate_tts.distribute_words([], 0, 1000), [])

    def test_build_captions_word_boundary(self) -> None:
        events = [
            {"type": "WordBoundary", "offset": 1_000_000, "duration": 3_000_000, "text": "Kamu"},
            {"type": "WordBoundary", "offset": 4_000_000, "duration": 2_500_000, "text": "fokus"},
        ]
        captions, source = generate_tts.build_captions(events, "Kamu fokus.", 2000)

        self.assertEqual(source, "WordBoundary")
        self.assertEqual(len(captions), 2)
        self.assertEqual(captions[0]["text"], "Kamu")
        self.assertEqual(captions[0]["startMs"], 100)
        self.assertEqual(captions[0]["endMs"], 400)
        self.assertEqual(captions[0]["timestampMs"], 100)
        self.assertEqual(captions[0]["confidence"], 1.0)
        self.assertEqual(captions[1]["text"], " fokus")
        self.assertEqual(captions[1]["startMs"], 400)
        self.assertEqual(captions[1]["endMs"], 650)

    def test_build_captions_sentence_boundary_fallback(self) -> None:
        events = [
            {
                "type": "SentenceBoundary",
                "offset": 2_000_000,
                "duration": 20_000_000,
                "text": "Fokus penuh hari ini.",
            }
        ]
        captions, source = generate_tts.build_captions(events, "Fokus penuh hari ini.", 3000)

        self.assertEqual(source, "fallback")
        self.assertEqual(len(captions), 4)
        self.assertEqual(captions[0]["text"], "Fokus")
        self.assertEqual(captions[1]["text"], " penuh")
        self.assertEqual(captions[0]["startMs"], 200)
        self.assertEqual(captions[-1]["endMs"], 2200)
        for cap in captions:
            self.assertIsNone(cap["confidence"])
            self.assertEqual(cap["timestampMs"], cap["startMs"])

    def test_build_captions_empty_events_fallback(self) -> None:
        captions, source = generate_tts.build_captions([], "Satu dua tiga", 1500)

        self.assertEqual(source, "fallback")
        self.assertEqual(len(captions), 3)
        self.assertEqual(captions[0]["text"], "Satu")
        self.assertEqual(captions[1]["text"], " dua")
        self.assertEqual(captions[2]["text"], " tiga")
        self.assertEqual(captions[0]["startMs"], 0)
        self.assertEqual(captions[-1]["endMs"], 1500)
        for cap in captions:
            self.assertIsNone(cap["confidence"])


if __name__ == "__main__":
    unittest.main()
