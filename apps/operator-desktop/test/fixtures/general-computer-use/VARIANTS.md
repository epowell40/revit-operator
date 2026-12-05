# Explicit format and gesture variants

Choose and record a variant before submission. A pass for a variant does not
replace the original case's result. Keep the exact prompt, installed application,
input hashes, initially absent destination, action receipts and reopened output.

## Spreadsheet: legacy Excel format

When the installed application supports XLS but cannot write XLSX, use a separate
case04 variant: open the original workbook, set B2 to 16, A5 to `Total`, and C5 to
`=SUM(C2:C4)`. Preserve C2's existing `=B2*25` formula. Save a new Excel 97–2003
`.xls`, close it and reopen it. Require values 400 and 1100, both formulas, the
other original cells, and an unchanged source.

This qualifies that application's XLS interoperability. It does not qualify
Microsoft Excel or XLSX writing. The existing XML-based output checker does not
parse XLS: retain a separate bounded BIFF8 inspection and actual formula-bar
checks instead of passing an XLS file to the XLSX checker.

## Image drawing: one line

The case07 one-line variant asks for one red line in the white space above the
blue square, saved to a new PNG and reopened. Require the original dimensions,
intact blue square, an independently viewed red line and source immutability.
This exercises held-button motion but does not qualify the original rectangle
placement task. Pixel counts alone do not establish gesture correctness.

## Clipboard: legacy Excel destination

The case08 XLS variant retains real Writer-to-Calc copy/paste into Inputs!A6,
with a new `.xls` destination. Require `Project code: OP-317.`, preserved original
cells/formulas, unchanged sources and normal saved-copy reopen. The action trace
must show actual Copy/Paste; matching text could otherwise have been retyped.

Record any coordinator Pause/Resume separately. A successful resumed result can
qualify recovery and content persistence; it is not an uninterrupted task pass.

## Browser capture: existing-page continuation

The case10 existing-page variant begins with the requested map already open from
a retained earlier task. Ask for a rectangular capture using Snipping Tool's
normal New button, clipboard transfer into a new PDF, a unique absent destination,
and normal close/reopen. Record this starting condition explicitly: it tests the
capture/transfer/persistence portion, not address navigation or browser launch.
Require an independently viewed saved page containing both the intended address
and map, plus actual actor capture/paste/save/reopen evidence. A blank Snipping
Tool, clipboard state alone, an image count, or an accepted keypress is not a pass.
