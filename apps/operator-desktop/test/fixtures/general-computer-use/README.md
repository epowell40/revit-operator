# General computer-use qualification cases

`cases.json` contains ordinary tasks and independent acceptance criteria. Run
each through Operator's normal UI on disposable inputs with a unique empty
output directory. Record the actual application and version: a compatible-file
test in Writer or Calc does not qualify Microsoft Word or Excel.

`verify_outputs.py` reads saved files for cases 02–08. It does not invoke an
application or write task output. Use Python with `pypdf` and `Pillow` installed;
the unit tests additionally use `python-docx`. No dependency installation is
performed by these scripts.

```text
python verify_outputs.py --case 05-pdf-highlight-save-reopen --baseline BASELINE --inputs ATTEMPT_INPUTS --output ATTEMPT_OUTPUTS
python -m unittest -v test_verify_outputs.py
```

Exit 0 means only `content_matches`. Exit 2 means mismatch, unavailable evidence,
or required visual review. Even exit 0 cannot qualify GUI execution, current-run
save provenance, normal reopen or canonical completion. An old correctly edited
file can have matching content; the run's initially absent destination and
actual action/reopen evidence must independently exclude that false positive.
Keep the baseline fixture manifest immutable and verify its hashes separately.

Image export/drawing checks deliberately retain `review_required`: dimensions
and pixel bands cannot establish complete page content or a correctly drawn
rectangle. The Calculator/browser cases and actual cross-application clipboard
use also require direct observation. No fabricated activity log, application
substitution or coordinator edit should fill those gaps.

Keep each failure and its cost. Reconcile uncertain effects before another
attempt. Protect existing windows and files, and distinguish setup from
Operator actions and independent verification.

See `VARIANTS.md` for explicitly labeled format and gesture alternatives. Select
a variant before submission; do not change a failed case's acceptance criteria
after seeing the output. Record resumed tasks separately from uninterrupted
tasks. A successful single run is functional coverage, not a measured completion
rate across unfamiliar applications.
