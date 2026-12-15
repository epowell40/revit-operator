// Optional, in-session Revit API example. No startup registration or background work.
// The caller owns the exact document, approved devices, transaction and independent readback.
using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;

namespace OperatorSamples.Temperature
{
    public sealed class ControlMonitor : IUpdater, IDisposable
    {
        private readonly Document doc;
        private readonly UpdaterId updater;
        private readonly Guid designation;
        private readonly string linkName;
        private readonly string displayName;
        private readonly Dictionary<string, ElementId> sources = new Dictionary<string, ElementId>();
        private readonly Dictionary<string, ElementId> sensors = new Dictionary<string, ElementId>();
        private readonly List<string> problems = new List<string>();
        private bool registered;

        public int Invocations { get; private set; }
        public int Changes { get; private set; }
        public string[] Problems { get { return problems.ToArray(); } }

        private static Parameter SingleText(FamilyInstance e, string name)
        {
            var matches = e.GetParameters(name);
            if (matches.Count != 1 || matches[0].StorageType != StorageType.String)
                throw new InvalidOperationException("Missing or non-unique text field " + name);
            return matches[0];
        }

        private static FamilyInstance Instance(Document d, ElementId id, BuiltInCategory group)
        {
            var e = d.GetElement(id) as FamilyInstance;
            if (e == null || e.Category == null || !e.Category.Id.Equals(new ElementId(group))
                || e.ViewSpecific || e.GroupId != ElementId.InvalidElementId)
                throw new InvalidOperationException("Unexpected or grouped family instance");
            return e;
        }

        public ControlMonitor(Document document, Guid sourceField, string linkField, string labelField,
            IList<ElementId> equipment, IList<ElementId> controls)
        {
            if (document.IsFamilyDocument || document.IsLinked || document.IsReadOnly || document.IsModifiable)
                throw new InvalidOperationException("Attach between transactions in an editable host project");
            if (equipment.Count == 0 || controls.Count == 0 || equipment.Count > 500 || controls.Count > 500)
                throw new ArgumentOutOfRangeException("Supply a bounded set of terminals and sensors");
            if (string.IsNullOrWhiteSpace(linkField) || string.IsNullOrWhiteSpace(labelField)
                || linkField.Equals(labelField, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Specify distinct link and display fields");
            doc = document;
            designation = sourceField;
            linkName = linkField;
            displayName = labelField;
            updater = new UpdaterId(doc.Application.ActiveAddInId, new Guid("f1913999-dc20-484f-834d-eb690c7317bc"));
            if (UpdaterRegistry.IsUpdaterRegistered(updater))
                throw new InvalidOperationException("Finish the previous monitor first");

            ElementId sourceId = null;
            foreach (var id in equipment)
            {
                var e = Instance(doc, id, BuiltInCategory.OST_MechanicalEquipment);
                var p = e.get_Parameter(designation);
                if (p == null || p.StorageType != StorageType.String || !p.Element.Id.Equals(e.Id)
                    || (sourceId != null && !sourceId.Equals(p.Id)))
                    throw new InvalidOperationException("Expected the same instance designation on every terminal");
                sources.Add(e.UniqueId, id);
                sourceId = p.Id;
            }

            ElementId linkId = null;
            foreach (var id in controls)
            {
                var e = Instance(doc, id, BuiltInCategory.OST_MechanicalControlDevices);
                var link = SingleText(e, linkName);
                var display = SingleText(e, displayName);
                if (display.IsReadOnly || !display.Element.Id.Equals(e.Id) || !link.Element.Id.Equals(e.Id)
                    || link.Id.Equals(display.Id) || (linkId != null && !linkId.Equals(link.Id)))
                    throw new InvalidOperationException("Inconsistent fields or read-only display");
                if (!sources.ContainsKey(link.AsString() ?? ""))
                    throw new InvalidOperationException("The sensor must already point to an approved terminal");
                sensors.Add(e.UniqueId, id);
                linkId = link.Id;
            }

            // Optional and document-scoped, never a project requirement. Copy lists so the caller
            // cannot silently broaden the set of triggers after setup.
            UpdaterRegistry.RegisterUpdater(this, doc, true);
            registered = true;
            try
            {
                UpdaterRegistry.AddTrigger(updater, doc, sources.Values.ToList(), Element.GetChangeTypeParameter(sourceId));
                UpdaterRegistry.AddTrigger(updater, doc, sources.Values.ToList(), Element.GetChangeTypeElementDeletion());
                UpdaterRegistry.AddTrigger(updater, doc, sensors.Values.ToList(), Element.GetChangeTypeParameter(linkId));
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        public void Execute(UpdaterData update)
        {
            if (!registered || !doc.Equals(update.GetDocument())) return;
            Invocations++;
            var ids = new HashSet<ElementId>(update.GetModifiedElementIds());
            ids.UnionWith(update.GetDeletedElementIds());
            foreach (var pair in sensors)
            {
                var element = doc.GetElement(pair.Value);
                if (element == null || element.UniqueId != pair.Key) continue;
                try
                {
                    var sensor = Instance(doc, pair.Value, BuiltInCategory.OST_MechanicalControlDevices);
                    var uid = SingleText(sensor, linkName).AsString() ?? "";
                    ElementId terminalId;
                    bool known = sources.TryGetValue(uid, out terminalId);
                    if (!ids.Contains(pair.Value) && (!known || !ids.Contains(terminalId))) continue;
                    var field = SingleText(sensor, displayName);
                    if (field.IsReadOnly || !field.Element.Id.Equals(sensor.Id)) throw new InvalidOperationException("Read-only display");
                    string value = null;
                    var terminal = known ? doc.GetElement(terminalId) as FamilyInstance : null;
                    if (terminal != null && terminal.UniqueId == uid)
                    {
                        var source = Instance(doc, terminalId, BuiltInCategory.OST_MechanicalEquipment).get_Parameter(designation);
                        if (source != null && source.StorageType == StorageType.String && source.Element.Id.Equals(terminalId))
                            value = source.AsString();
                    }
                    // Keep the persistent source key intact for diagnosis. Never guess by mark or proximity.
                    if (string.IsNullOrWhiteSpace(value)) value = "VERIFY LINK";
                    if (field.AsString() == value) continue;
                    if (!field.Set(value)) throw new InvalidOperationException("Display change rejected");
                    Changes++;
                }
                catch (Exception error)
                {
                    if (problems.Count < 100) problems.Add(pair.Key + " " + error.GetType().Name);
                }
            }
        }

        public UpdaterId GetUpdaterId() { return updater; }
        public string GetUpdaterName() { return "Selected terminal and sensor pairing example"; }
        public ChangePriority GetChangePriority() { return ChangePriority.Annotations; }
        public string GetAdditionalInformation() { return "Mirror a selected terminal designation to a linked temperature sensor."; }

        public void Dispose()
        {
            if (!registered) return;
            UpdaterRegistry.UnregisterUpdater(updater, doc);
            registered = false;
        }
    }
}
