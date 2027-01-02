import unittest
from array import array
from unittest.mock import Mock

from ear_engine import MonoLoopbackStream


class LoopbackTest(unittest.TestCase):
    def test_native_frames_not_alternating_samples(self):
        raw = Mock()
        raw.read.return_value = array('h', [100, 900, -200, -800, 32000, 32000]).tobytes()
        stream = MonoLoopbackStream(raw, 2)
        mono = stream.read(3, exception_on_overflow=False)
        self.assertEqual(array('h', mono).tolist(), [500, -500, 32000])
        raw.read.assert_called_once_with(3, exception_on_overflow=False)

    def test_mono_is_unchanged(self):
        raw = Mock()
        raw.read.return_value = array('h', [10, 20]).tobytes()
        self.assertEqual(MonoLoopbackStream(raw, 1).read(2), raw.read.return_value)


if __name__ == '__main__':
    unittest.main()


class OutsideHallucinationGuardTest(unittest.TestCase):
    """CLI defaults and state accounting for the [人] filter on ear_engine."""

    def test_cli_defaults_turn_guards_on_for_loopback_only_in_run(self):
        from ear_engine import build_parser
        p = build_parser()
        a_loop = p.parse_args(['--loopback'])
        a_mic = p.parse_args([])
        self.assertEqual(a_loop.no_speech_drop, -1.0, 'default is auto (-1), resolved to 0.90 on loopback')
        self.assertEqual(a_mic.no_speech_drop, -1.0)
        self.assertFalse(a_loop.no_boilerplate_filter)
        a_off = p.parse_args(['--loopback', '--no-speech-drop', '0', '--no-boilerplate-filter'])
        self.assertEqual(a_off.no_speech_drop, 0.0)
        self.assertTrue(a_off.no_boilerplate_filter)

    def test_shared_filter_module_is_reachable_from_ear_engine(self):
        import ear_engine
        self.assertIsNotNone(ear_engine.TranscriptFilter, ear_engine._TF_IMPORT_ERROR)
        self.assertIsNotNone(ear_engine.filter_segments_by_no_speech)
        f = ear_engine.TranscriptFilter(lang='ja', use_common_boilerplate=True)
        self.assertIsNone(f.check('ご視聴 ご視聴')[0])
        self.assertEqual(f.check('ごちそうさま')[0], 'ごちそうさま')

    def test_state_publishes_filtered_count_separately_from_blank_and_dropped(self):
        from ear_engine import State
        st = State()
        st.filtered = 3
        st.blank = 2
        st.dropped = 1
        snap = st.snapshot()
        self.assertEqual(snap['filtered'], 3)
        self.assertEqual(snap['blank'], 2)
        self.assertEqual(snap['dropped'], 1)
