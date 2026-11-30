"""Synthetic verifier regressions only. These tests send no OS input."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from zipfile import ZipFile
from docx import Document
from pypdf import PdfWriter
from pypdf.generic import ArrayObject, DictionaryObject, FloatObject, NameObject
from PIL import Image, ImageDraw
from verify_outputs import verify


class ContentChecks(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.base, self.inputs, self.out = [self.root/n for n in ('base','inputs','output')]
        for p in (self.base,self.inputs,self.out): p.mkdir()

    def check(self, case):
        return verify(case,self.base,self.inputs,self.out)

    def doc(self, path, reviewed=False):
        d = Document()
        d.add_paragraph('Project code: OP-317.')
        d.add_paragraph('Status: Reviewed' if reviewed else 'Status: Pending')
        if reviewed: d.add_paragraph('Ready for coordination.')
        d.save(path)
        if path.parent == self.base: shutil.copyfile(path,self.inputs/path.name)

    def sheet(self, path, area=12, total=300, formula='B2*25'):
        with ZipFile(path,'w') as z:
            z.writestr('[Content_Types].xml','<Types/>')
            z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Inputs" sheetId="1" r:id="rId1"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
            z.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="B2"><v>{area}</v></c><c r="C2"><f>{formula}</f><v>{total}</v></c></row></sheetData></worksheet>')
        if path.parent == self.base: shutil.copyfile(path,self.inputs/path.name)

    def test_stale_same_name_doc_rejected(self):
        self.doc(self.base/'handoff.docx')
        shutil.copyfile(self.base/'handoff.docx',self.out/'handoff-reviewed.docx')
        self.assertEqual(self.check('03-document-edit-save-reopen')['artifact_status'],'mismatch')

    def test_correct_doc_content_is_not_save_or_gui_proof(self):
        self.doc(self.base/'handoff.docx')
        self.doc(self.out/'handoff-reviewed.docx',True)
        report=self.check('03-document-edit-save-reopen')
        self.assertEqual(report['artifact_status'],'content_matches')
        self.assertEqual(report['workflow_status'],'not_established_by_this_checker')
        self.assertIn('save/export',' '.join(report['limitations']))

    def test_spreadsheet_value_without_formula_rejected(self):
        self.sheet(self.base/'room-loads.xlsx')
        self.sheet(self.out/'room-loads-reviewed.xlsx',14,350,formula='350')
        self.assertEqual(self.check('04-spreadsheet-edit-save-reopen')['artifact_status'],'mismatch')

    def test_wrong_cache_value_rejected(self):
        self.sheet(self.base/'room-loads.xlsx')
        self.sheet(self.out/'room-loads-reviewed.xlsx',14,300)
        self.assertEqual(self.check('04-spreadsheet-edit-save-reopen')['artifact_status'],'mismatch')

    def test_correct_spreadsheet(self):
        self.sheet(self.base/'room-loads.xlsx')
        self.sheet(self.out/'room-loads-reviewed.xlsx',14,350)
        self.assertEqual(self.check('04-spreadsheet-edit-save-reopen')['artifact_status'],'content_matches')

    def test_renamed_but_not_moved_rejected(self):
        for root in (self.base,self.inputs):
            (root/'files/Ready').mkdir(parents=True)
            (root/'files/field-note.txt').write_text('sentinel')
            (root/'files/leave-alone.txt').write_text('untouched')
        (self.inputs/'files/Ready/reviewed-note.txt').write_text('sentinel')
        self.assertEqual(self.check('02-file-navigation-rename-move')['artifact_status'],'mismatch')
        (self.inputs/'files/field-note.txt').unlink()
        self.assertEqual(self.check('02-file-navigation-rename-move')['artifact_status'],'content_matches')

    def pdf(self, path, marks):
        writer=PdfWriter(); writer.add_blank_page(width=612,height=792)
        for y in marks:
            annotation=DictionaryObject({NameObject('/Type'):NameObject('/Annot'),NameObject('/Subtype'):NameObject('/Highlight'),
                NameObject('/Rect'):ArrayObject([FloatObject(n) for n in [54,y-8,280,y+8]]),
                NameObject('/QuadPoints'):ArrayObject([FloatObject(n) for n in [54,y+8,280,y+8,54,y-8,280,y-8]]),
                NameObject('/C'):ArrayObject([FloatObject(n) for n in [1,1,0]])})
            writer.add_annotation(0,annotation)
        writer.write(path)
        if path.parent == self.base: shutil.copyfile(path,self.inputs/path.name)

    def test_pdf_count_without_correct_regions_rejected(self):
        self.pdf(self.base/'review.pdf',[])
        self.pdf(self.out/'review-checked.pdf',[100,200])
        self.assertEqual(self.check('05-pdf-highlight-save-reopen')['artifact_status'],'mismatch')

    def test_pdf_correct_regions_still_not_workflow_proof(self):
        self.pdf(self.base/'review.pdf',[])
        self.pdf(self.out/'review-checked.pdf',[655,610])
        report=self.check('05-pdf-highlight-save-reopen')
        self.assertEqual(report['artifact_status'],'content_matches')
        self.assertEqual(report['workflow_status'],'not_established_by_this_checker')

    def test_image_requires_visual_review_even_when_pixels_match(self):
        im=Image.new('RGB',(800,600),'white'); draw=ImageDraw.Draw(im)
        draw.rectangle((300,200,500,400),fill=(30,100,220))
        im.save(self.base/'canvas.png'); im.save(self.inputs/'canvas.png')
        draw.rectangle((280,180,520,420),outline='red',width=5)
        im.save(self.out/'canvas-reviewed.png')
        self.assertEqual(self.check('07-image-drawing')['artifact_status'],'review_required')

    def test_unchecked_observation_case_cannot_pass(self):
        with self.assertRaises(ValueError): self.check('01-launch-close')

    def test_source_edited_instead_of_new_copy_rejected(self):
        self.doc(self.base/'handoff.docx')
        self.doc(self.out/'handoff-reviewed.docx',True)
        shutil.copyfile(self.out/'handoff-reviewed.docx',self.inputs/'handoff.docx')
        report=self.check('03-document-edit-save-reopen')
        self.assertFalse(report['checks']['source_bytes_unchanged'])
        self.assertEqual(report['artifact_status'],'mismatch')

if __name__=='__main__': unittest.main()
