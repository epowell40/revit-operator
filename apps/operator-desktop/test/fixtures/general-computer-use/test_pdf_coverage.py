"""Actual verifier branch with controlled PDF parser output; no OS/input or parser claim."""
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from verify_outputs import verify


class Page(dict):
    mediabox = [0, 0, 612, 792]
    def extract_text(self): return 'Synthetic instructions'


class Annotation(dict):
    def get_object(self): return self


class Coverage(unittest.TestCase):
    def check_marks(self, rectangles):
        with tempfile.TemporaryDirectory() as folder:
            base, inputs, output = [Path(folder)/p for p in ('base', 'inputs', 'output')]
            for p in (base, inputs, output): p.mkdir()
            (base/'review.pdf').write_bytes(b'unchanged source')
            (inputs/'review.pdf').write_bytes(b'unchanged source')
            (output/'review-checked.pdf').write_bytes(b'controlled parser fixture')
            annotations = [Annotation({'/Subtype':'/Highlight', '/C':[1,1,0],
                '/QuadPoints':[x0,y1,x1,y1,x0,y0,x1,y0]}) for x0,y0,x1,y1 in rectangles]
            def reader(path):
                return SimpleNamespace(pages=[Page({'/Annots': annotations if path.parent == output else []})])
            with patch.dict(sys.modules, {'pypdf': SimpleNamespace(PdfReader=reader)}):
                return verify('05-pdf-highlight-save-reopen', base, inputs, output)

    def test_subpixel_center_crossing_is_not_visible_coverage(self):
        self.assertEqual(self.check_marks([(54,654.995,280,655.005),(54,609.995,280,610.005)])['artifact_status'], 'mismatch')

    def test_one_word_is_not_full_instruction_coverage(self):
        self.assertEqual(self.check_marks([(145,647,155,663),(145,602,155,618)])['artifact_status'], 'mismatch')

    def test_complete_rectangles_pass_content_only(self):
        report = self.check_marks([(50,644,245,668),(50,599,249,623)])
        self.assertEqual(report['artifact_status'], 'content_matches')
        self.assertEqual(report['workflow_status'], 'not_established_by_this_checker')

    def test_adjacent_quads_can_jointly_cover_instruction(self):
        rectangles = [(54,647,150,663),(150,647,245,663),(54,602,150,618),(150,602,249,618)]
        self.assertEqual(self.check_marks(rectangles)['artifact_status'], 'content_matches')

    def test_duplicate_small_quads_do_not_inflate_coverage(self):
        self.assertEqual(self.check_marks([(145,647,155,663),(145,602,155,618)]*100)['artifact_status'], 'mismatch')


if __name__ == '__main__': unittest.main()
