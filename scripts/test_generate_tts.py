import sys
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import generate_tts  # noqa: E402


class TestGenerateTts(unittest.TestCase):
    def test_segment_hash_stability_and_sensitivity(self) -> None:
        h1 = generate_tts.segment_hash("en-US-ChristopherNeural", "+0%", "Twin turbo power.")
        h2 = generate_tts.segment_hash("en-US-ChristopherNeural", "+0%", "Twin turbo power.")
        self.assertEqual(h1, h2)
        self.assertEqual(len(h1), 64)

        self.assertNotEqual(
            h1, generate_tts.segment_hash("id-ID-ArdiNeural", "+0%", "Twin turbo power.")
        )
        self.assertNotEqual(
            h1, generate_tts.segment_hash("en-US-ChristopherNeural", "+10%", "Twin turbo power.")
        )
        self.assertNotEqual(
            h1, generate_tts.segment_hash("en-US-ChristopherNeural", "+0%", "Twin turbo power!")
        )

    def test_distribute_words_monotonic_and_proportional(self) -> None:
        words = ["a", "horsepower", "ok"]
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

    def test_restore_punctuation(self) -> None:
        words = ["No", "lag", "Just", "boost", "Ready"]
        narration = "No lag! Just boost. Ready?"
        restored = generate_tts.restore_punctuation(words, narration)
        self.assertEqual(restored, ["No", "lag!", "Just", "boost.", "Ready?"])

    def test_build_captions_word_boundary_with_sentence_break(self) -> None:
        events = [
            {"type": "WordBoundary", "offset": 1_000_000, "duration": 2_000_000, "text": "Kamu"},
            {"type": "WordBoundary", "offset": 3_000_000, "duration": 2_000_000, "text": "fokus"},
            {"type": "WordBoundary", "offset": 5_500_000, "duration": 2_000_000, "text": "Lanjut"},
        ]
        captions, source = generate_tts.build_captions(events, "Kamu fokus. Lanjut!", 2000)

        self.assertEqual(source, "WordBoundary")
        self.assertEqual(len(captions), 3)
        self.assertEqual(captions[0]["text"], "Kamu")
        self.assertNotIn("pageBreakAfter", captions[0])
        self.assertEqual(captions[1]["text"], " fokus.")
        self.assertTrue(captions[1].get("pageBreakAfter"))
        self.assertEqual(captions[2]["text"], " Lanjut!")
        self.assertTrue(captions[2].get("pageBreakAfter"))

    def test_build_captions_pause_gap_triggers_page_break(self) -> None:
        events = [
            {"type": "WordBoundary", "offset": 1_000_000, "duration": 2_000_000, "text": "Wait"},
            {"type": "WordBoundary", "offset": 7_000_000, "duration": 2_000_000, "text": "go"},
            {"type": "WordBoundary", "offset": 9_500_000, "duration": 2_000_000, "text": "now"},
        ]
        # Gap between Wait (endMs=300) and go (startMs=700) is 400ms (> 300ms)
        captions, source = generate_tts.build_captions(events, "Wait go now", 2000)
        self.assertEqual(source, "WordBoundary")
        self.assertTrue(captions[0].get("pageBreakAfter"))
        self.assertNotIn("pageBreakAfter", captions[1])

    def test_build_captions_sentence_boundary_fallback(self) -> None:
        events = [
            {
                "type": "SentenceBoundary",
                "offset": 2_000_000,
                "duration": 20_000_000,
                "text": "Full boost right now.",
            }
        ]
        captions, source = generate_tts.build_captions(events, "Full boost right now.", 3000)

        self.assertEqual(source, "fallback")
        self.assertEqual(len(captions), 4)
        self.assertEqual(captions[0]["text"], "Full")
        self.assertEqual(captions[1]["text"], " boost")
        self.assertEqual(captions[0]["startMs"], 200)
        self.assertEqual(captions[-1]["endMs"], 2200)
        self.assertTrue(captions[-1].get("pageBreakAfter"))
        for cap in captions:
            self.assertIsNone(cap["confidence"])
            self.assertEqual(cap["timestampMs"], cap["startMs"])

    def test_build_captions_empty_events_fallback(self) -> None:
        captions, source = generate_tts.build_captions([], "One two three", 1500)

        self.assertEqual(source, "fallback")
        self.assertEqual(len(captions), 3)
        self.assertEqual(captions[0]["text"], "One")
        self.assertEqual(captions[1]["text"], " two")
        self.assertEqual(captions[2]["text"], " three")
        self.assertEqual(captions[0]["startMs"], 0)
        self.assertEqual(captions[-1]["endMs"], 1500)
        for cap in captions:
            self.assertIsNone(cap["confidence"])

    def test_sanitize_tts_text_normalizes_and_strips(self) -> None:
        raw = (
            "“Boost” & power — 20% at 200°F or 90°C, angle 45°; "
            "F = m×a + 1 → *fast* **now** <tag>_`#~ 🔥\u200b‘go’–fast!"
        )
        cleaned = generate_tts.sanitize_tts_text(raw)
        self.assertEqual(
            cleaned,
            '"Boost" and power, 20 percent at 200 degrees Fahrenheit or 90 degrees Celsius, '
            "angle 45 degrees; F equals m times a plus 1 to fast now tag 'go', fast!",
        )
        self.assertNotIn("\u200b", cleaned)
        self.assertNotIn("🔥", cleaned)
        self.assertNotIn("<", cleaned)
        self.assertNotIn(">", cleaned)


if __name__ == "__main__":
    unittest.main()
