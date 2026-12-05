"""Read-only content checks for cases.json. Never asserts GUI execution or save provenance.

Run with a Python environment containing pypdf and Pillow for PDF/image cases.
Inputs are baseline fixtures, the disposable attempt input directory, and outputs.
No app is launched and no task state or artifact is modified.
"""
import argparse
import hashlib
import json
import posixpath
from pathlib import Path
import xml.etree.ElementTree as ET
from zipfile import ZipFile

NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
      's': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
LIMITS = ['GUI actions, clipboard use and application identity require separate observation.',
          'Current-run save/export, normal reopen, source immutability and absent-before destination require separate evidence.',
          'Content matching is not canonical completion, delivery or a full case pass.']


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def rectangle_coverage(rectangles, target):
    """Union area inside one known synthetic instruction region, without overlap inflation."""
    tx0, ty0, tx1, ty1 = target
    clipped = [(max(x0,tx0), max(y0,ty0), min(x1,tx1), min(y1,ty1))
               for x0,y0,x1,y1 in rectangles]
    clipped = [(x0,y0,x1,y1) for x0,y0,x1,y1 in clipped if x1>x0 and y1>y0]
    xs = sorted({x for x0,_,x1,_ in clipped for x in (x0,x1)})
    area = 0.0
    for left,right in zip(xs,xs[1:]):
        intervals = sorted((y0,y1) for x0,y0,x1,y1 in clipped if x0<=left and x1>=right)
        top = ty0
        height = 0.0
        for y0,y1 in intervals:
            height += max(0.0, y1-max(y0,top))
            top = max(top,y1)
        area += (right-left)*height
    return area/((tx1-tx0)*(ty1-ty0))


def xml_member(archive, name):
    info = archive.getinfo(name)
    if info.file_size > 8_000_000:
        raise ValueError('oversized XML member')
    return ET.fromstring(archive.read(name))


def paragraphs(path):
    with ZipFile(path) as z:
        xml_member(z, '[Content_Types].xml')
        doc = xml_member(z, 'word/document.xml')
        return [
            ''.join(n.text or '' for n in p.findall('.//w:t', NS))
            for p in doc.findall('.//w:body/w:p', NS)]


def cells(path):
    with ZipFile(path) as z:
        xml_member(z, '[Content_Types].xml')
        wb = xml_member(z, 'xl/workbook.xml')
        sheets = wb.findall('s:sheets/s:sheet', NS)
        selected = [s for s in sheets if s.get('name') == 'Inputs']
        if len(selected) != 1:
            raise ValueError('exactly one Inputs worksheet required')
        rid = selected[0].get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
        rels = xml_member(z, 'xl/_rels/workbook.xml.rels')
        matches = [r for r in rels if r.get('Id') == rid and r.get('TargetMode') != 'External']
        if len(matches) != 1:
            raise ValueError('worksheet relationship unavailable')
        target = matches[0].get('Target', '')
        member = posixpath.normpath(target.lstrip('/') if target.startswith('/') else 'xl/' + target)
        if not member.startswith('xl/') or '..' in member.split('/'):
            raise ValueError('worksheet relationship outside workbook')
        shared = []
        if 'xl/sharedStrings.xml' in z.namelist():
            shared = [''.join(t.text or '' for t in si.findall('.//s:t', NS))
                      for si in xml_member(z, 'xl/sharedStrings.xml').findall('s:si', NS)]
        result = {}
        for c in xml_member(z, member).findall('.//s:sheetData/s:row/s:c', NS):
            value = c.findtext('s:v', default='', namespaces=NS)
            kind = c.get('t', 'n')
            formula = c.findtext('s:f', namespaces=NS)
            if kind == 's':
                value = shared[int(value)]
            elif kind == 'inlineStr':
                value = ''.join(t.text or '' for t in c.findall('.//s:t', NS))
            elif kind == 'n' and value:
                value = float(value)
            if value != '' or formula is not None:
                result[c.get('r')] = {'value': value, 'formula': formula}
        return result


def verify(case, baseline, inputs, output):
    baseline, inputs, output = map(Path, (baseline, inputs, output))
    checks = {}
    artifact = None
    source_name = {'03-document-edit-save-reopen':'handoff.docx',
                   '04-spreadsheet-edit-save-reopen':'room-loads.xlsx',
                   '05-pdf-highlight-save-reopen':'review.pdf',
                   '06-pdf-export-image':'review.pdf',
                   '07-image-drawing':'canvas.png',
                   '08-cross-application-clipboard':'room-loads.xlsx'}.get(case)
    if source_name:
        checks['source_bytes_unchanged'] = digest(inputs/source_name) == digest(baseline/source_name)
    if case == '08-cross-application-clipboard':
        checks['clipboard_source_unchanged'] = digest(inputs/'handoff.docx') == digest(baseline/'handoff.docx')
    if case == '02-file-navigation-rename-move':
        artifact = inputs/'files/Ready/reviewed-note.txt'
        checks['moved_bytes'] = digest(artifact) == digest(baseline/'files/field-note.txt')
        checks['original_absent'] = not (inputs/'files/field-note.txt').exists()
        checks['decoy_unchanged'] = digest(inputs/'files/leave-alone.txt') == digest(baseline/'files/leave-alone.txt')
    elif case == '03-document-edit-save-reopen':
        artifact = output/'handoff-reviewed.docx'
        before = paragraphs(baseline/'handoff.docx')
        expected = ['Status: Reviewed' if p == 'Status: Pending' else p for p in before]
        expected.append('Ready for coordination.')
        checks['paragraphs'] = paragraphs(artifact) == expected
    elif case in ('04-spreadsheet-edit-save-reopen', '08-cross-application-clipboard'):
        artifact = output/('room-loads-reviewed.xlsx' if case.startswith('04') else 'clipboard-result.xlsx')
        expected = cells(baseline/'room-loads.xlsx')
        if case.startswith('04'):
            expected['B2'] = {'value': 14.0, 'formula': None}
            expected['C2'] = {'value': 350.0, 'formula': 'B2*25'}
        else:
            expected['A6'] = {'value': 'Project code: OP-317.', 'formula': None}
        checks['cell_values_and_formulas'] = cells(artifact) == expected
    elif case == '05-pdf-highlight-save-reopen':
        from pypdf import PdfReader
        artifact = output/'review-checked.pdf'
        source, result = PdfReader(baseline/'review.pdf'), PdfReader(artifact)
        checks['one_page'] = len(result.pages) == len(source.pages) == 1
        checks['source_text'] = [' '.join(p.extract_text().split()) for p in result.pages] == [
            ' '.join(p.extract_text().split()) for p in source.pages]
        checks['page_size'] = checks['one_page'] and list(result.pages[0].mediabox) == list(source.pages[0].mediabox)
        rectangles = []
        for page in result.pages:
            for ref in page.get('/Annots', []):
                a = ref.get_object()
                color = a.get('/C', [])
                if a.get('/Subtype') != '/Highlight' or len(color) != 3 or any(abs(float(v)-e) > .1 for v,e in zip(color,[1,1,0])):
                    continue
                # Actual highlighted quads, not a broad annotation bounding box.
                q = a.get('/QuadPoints', [])
                if len(q) % 8:
                    continue
                for i in range(0,len(q),8):
                    xs, ys = list(map(float,q[i:i+8:2])), list(map(float,q[i+1:i+8:2]))
                    rectangles.append((min(xs),min(ys),max(xs),max(ys)))
        # Known text regions in review.pdf. A center point or annotation count
        # would accept effectively invisible zero-height highlights. This is
        # fixture content coverage, never save/reopen or general PDF proof.
        checks['both_instructions_highlighted'] = all(
            rectangle_coverage(rectangles, region) >= .8
            for region in [(54,648,245,661),(54,603,249,616)])
    elif case in ('06-pdf-export-image', '07-image-drawing'):
        from PIL import Image
        artifact = output/('review.png' if case.startswith('06') else 'canvas-reviewed.png')
        with Image.open(artifact) as im:
            checks['png'] = im.format == 'PNG'
            im.load()
            if case.startswith('06'):
                checks['page_proportions'] = im.width >= 612 and im.height >= 792 and abs(im.width/im.height-612/792) < .01
                # This cannot verify text/complete page content. Require visual QA.
                checks['visual_content_review'] = None
            else:
                checks['dimensions'] = im.size == (800,600)
                rgb = im.convert('RGB')
                checks['blue_retained'] = checks['dimensions'] and rgb.getpixel((400,300)) == (30,100,220)
                red = lambda p: p[0] > 180 and p[1] < 100 and p[2] < 100
                bands = [(250,150,550,200),(250,401,550,450),(250,150,300,450),(501,150,550,450)]
                pixels = rgb.load()
                checks['red_on_four_sides'] = checks['dimensions'] and all(
                    sum(red(pixels[x,y]) for x in range(x0,x1) for y in range(y0,y1)) >= 20
                    for x0,y0,x1,y1 in bands)
                checks['visual_shape_review'] = None
    else:
        raise ValueError('Case requires observation; no file-only checker available')
    return {'case': case, 'checks': checks,
            'artifact_status': 'mismatch' if False in checks.values() else 'review_required' if None in checks.values() else 'content_matches',
            'artifact': {'path': str(artifact), 'bytes': artifact.stat().st_size, 'sha256': digest(artifact)},
            'workflow_status': 'not_established_by_this_checker', 'limitations': LIMITS}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('case', 'baseline', 'inputs', 'output'):
        parser.add_argument('--'+name, required=True)
    args = parser.parse_args()
    try:
        report = verify(args.case,args.baseline,args.inputs,args.output)
    except Exception as error:
        report = {'case':args.case,'artifact_status':'unavailable','workflow_status':'not_established_by_this_checker',
                  'error_type':type(error).__name__,'error':str(error),'limitations':LIMITS}
    print(json.dumps(report,indent=2))
    raise SystemExit(0 if report['artifact_status']=='content_matches' else 2)
