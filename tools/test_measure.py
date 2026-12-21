# SPDX-License-Identifier: MIT
"""Bounded process-tree measurements using only synthetic local data."""
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent / 'studio'))
import measure


class ProcessMetrics(unittest.TestCase):
    def test_descendants_exclude_siblings_and_orphans(self):
        parents = {100: 1, 101: 100, 102: 101, 103: 100, 104: 1}
        self.assertEqual(measure.tree(100, parents), {100, 101, 102, 103})
        del parents[100]
        self.assertEqual(measure.tree(100, parents), set())

    def test_peak_sums_at_a_single_instant(self):
        readings = iter([2**20, 5 * 2**19, 2**20, 0])
        with patch.object(measure.time, 'sleep'):
            result = measure.measure(30, lambda pid, remaining: next(readings))
        self.assertEqual(result, {'peakMiB': 2.5, 'samples': 3})

    def test_deadline(self):
        with patch.object(measure.time, 'monotonic', side_effect=[0, 299.9, 299.99, 300]), \
                patch.object(measure.time, 'sleep') as sleep:
            result = measure.measure(30, lambda pid, remaining: 2**20)
        self.assertEqual(result, {'peakMiB': 1, 'samples': 1})
        self.assertLess(sleep.call_args.args[0], 0.02)

    def test_live_child_counted(self):
        read = measure.windows_reader() if os.name == 'nt' else measure.posix_rss
        before = read(os.getpid(), 3)
        self.assertGreater(before, 0)
        command = "import sys; data=b'x'*(32*1024*1024); print(1,flush=True); sys.stdin.read(1)"
        with subprocess.Popen([sys.executable, '-IB', '-c', command],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            try:
                self.assertEqual(child.stdout.readline().strip(), b'1')
                self.assertGreater(read(os.getpid(), 3), before + 24*1024*1024)
            finally:
                child.communicate(b'x', timeout=5)


if __name__ == '__main__':
    unittest.main()
