# Pair a physical temperature transmitter with a terminal

Use a real model family for the sensor, then point the existing TT equipment tag at the **terminal**. Revit reads the terminal's current shared designation for the tag. A linked discipline can see the sensor geometry without displaying the annotation view. Check category visibility, the actual 3D solids and the host reference in a receiving model.

## What to store

* On the terminal, identify the **instance** text parameter driving the TT tag by GUID. Verify what the family actually reads with a temporary rename and an independent readback.
* On the physical sensor, store the serving terminal's `UniqueId` in a dedicated instance text field. Use a second instance text field for the human-readable value shown in schedules. Index the identity within one document only. A mark, proximity or an integer element ID cannot safely recover a lost relationship across documents.
* Keep serving equipment, sensor and tag identity in a reviewed scope. Check the TT tag's target and head location independently. A moved annotation does not move the electrical rough-in. A zone can also have multiple terminals or sensors.

## Optional in-session example

[ControlMonitor.cs](ControlMonitor.cs) is source only. It has no installer, startup registration or automatic effect when a file is opened. To experiment, compile against the matching Revit API from a trusted local add-in. Invoke from a supported Revit API context on an isolated, editable project. Do not embed the updater in a dynamic study program.

1. Confirm the exact non-grouped mechanical equipment and mechanical control device IDs to include. Resolve and synchronize existing UID links and display text in an approved transaction. Check for missing, ambiguous and duplicated labels.
2. Between transactions, construct one `ControlMonitor` for the document, the designation GUID, link field name, display field name and the two allowlists. It requires existing links into the supplied equipment set. Keep a reference for the session and call `Dispose` in a valid API context before closing the document. Handle registration failures.
3. When changing service, update **both** the sensor link and the native tag target in the same transaction. Validate the label and tag on regeneration. The example listens for designation edits, selected equipment deletions and changes to selected sensor links. It never retargets a tag or moves geometry. An invalidated source writes `VERIFY LINK` when possible and preserves the stored UID for review.
4. Check `Problems`, then independently read every affected identity, display value and tag target after commit. A skipped or rejected write needs attention. Check unmodified controls too. Treat a failed validation as an unresolved edit. Test undo, redo, copying, worksharing and reopening in the destination deployment before adoption.

The native tag continues to follow a terminal rename with the example absent. The copied display may then go stale. Validate on open or before issuing a schedule, including manually changed displays and new or deleted instances. A tool without a resident updater can perform the same comparison on request and show a small, scoped list of proposed repairs. Never propagate a guessed replacement.

The preliminary sensor geometry is a coordination aid. Select an approved family and confirm installation, clearances, backing, heat sources and service assignment before using it in a design.
