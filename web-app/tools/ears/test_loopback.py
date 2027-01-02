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
