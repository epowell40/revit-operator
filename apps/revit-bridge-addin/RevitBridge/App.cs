using System;
using System.IO;
using System.Reflection;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;
using RevitBridge.Common;
using RevitBridge.Operator;
using RevitBridge.Server;
using RevitBridge.Services;

namespace RevitBridge
{
    public class App : IExternalApplication
    {
        public static App Instance { get; private set; }
        private static string _assemblyPath = Assembly.GetExecutingAssembly().Location;
        
        private RevitHttpServer _server;
        private RevitEventService _eventService;
        private OperatorRevitCourierWorker? _revitCourierWorker;
        private OperatorJsonlLogger? _revitCourierLogger;
        internal OperatorDialogComputerUse? DialogComputerUse { get; private set; }

        public Result OnStartup(UIControlledApplication application)
        {
            Instance = this;
            WriteStartupLog("OnStartup begin.");
            OperatorDesktopLauncher.ConfigureHostVersion(application.ControlledApplication.VersionNumber);
            if (!OperatorDesktopLauncher.SupportsEmbeddedBrowser)
                WriteStartupLog(OperatorBrowserCompatibility.DesktopExplanation);

            application.ControlledApplication.DocumentOpened += OnDocumentOpened;
            application.ControlledApplication.DocumentCreated += OnDocumentCreated;
            application.ControlledApplication.DocumentClosing += OnDocumentClosing;
            application.ControlledApplication.DocumentOpening += OnDocumentOpening;
            application.ControlledApplication.DocumentClosed += OnDocumentClosed;
            application.ControlledApplication.DocumentChanged += OnDocumentChanged;
            application.ControlledApplication.DocumentSaved += OnDocumentSaved;
            application.ControlledApplication.DocumentSavedAs += OnDocumentSavedAs;
            application.ViewActivated += OnViewActivated;
            application.ViewActivating += OnViewActivating;
            application.SelectionChanged += OnSelectionChanged;
            application.Idling += OnIdling;

            try
            {
                WriteStartupLog("Native mutation transaction checkpoint registration begin.");
                OperatorNativeMutationFailureRegistry.Register(application);
                WriteStartupLog("Native mutation transaction checkpoint registration complete.");
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Native mutation transaction checkpoint registration failed: {ex.GetType().FullName}: {ex.Message}");
            }
            
            // Construct the fixed backend authorizer before exposing any native
            // HTTP listener. Every certified /revit request fails closed through
            // this dependency; no server constructor exists without it.
            var backendAuth = new OperatorAuthSession();
            var backend = new OperatorBackendClient(OperatorBackendConfig.GetBaseUri(), backendAuth);

            // Init Service & Server
            _eventService = new RevitEventService(WriteStartupLog);
            _server = new RevitHttpServer(_eventService, backend);
            _server.Start();
            WriteStartupLog("HTTP server start requested.");

            // Ensure Operator backend is up (separate process)
            OperatorBackendAutoStart.TryStartInBackground();

            // The hosted Codex harness publishes Revit calls through a durable
            // courier. Keep its workstation claimant alive for the lifetime of
            // the add-in; the Sidecar-only UI no longer constructs the legacy pane.
            try
            {
                _revitCourierLogger = new OperatorJsonlLogger(
                    "courier-" + OperatorRevitCourierWorker.ExecutorIdForCurrentProcess());
                _revitCourierWorker = new OperatorRevitCourierWorker(
                    backend,
                    new OperatorActionRunner(_eventService),
                    getApprovalMode: GetCourierApprovalMode,
                    ensureWriteGrant: OperatorWriteGrant.ReadStatus,
                    getLogger: () => _revitCourierLogger, getNativeUrl: () => _server.ActiveUrl);
                _revitCourierWorker.Start();
                WriteStartupLog("Application-lifetime Revit courier worker started; context-free bootstrap dispatch is available on Revit Home.");
            }
            catch (Exception ex)
            {
                try { _revitCourierLogger?.Dispose(); } catch { }
                _revitCourierLogger = null;
                WriteStartupLog($"Application-lifetime Revit courier worker failed to start: {ex.GetType().FullName}: {ex.Message}");
            }

            if (IsDialogComputerUseEnabled())
            {
                try
                {
                    WriteStartupLog("Dialog computer-use registration begin.");
                    DialogComputerUse = new OperatorDialogComputerUse(application);
                    WriteStartupLog("Dialog computer-use registration complete.");
                }
                catch (Exception ex)
                {
                    WriteStartupLog($"Dialog computer-use registration failed: {ex.GetType().FullName}: {ex.Message}");
                }
            }
            else
            {
                WriteStartupLog("Dialog computer-use registration skipped by local setting.");
            }

            // The modern docked host is an explicit workstation qualification mode.
            // Both modes reuse the registered pane ID, but only legacy runs its old UI.
            if (OperatorDesktopLauncher.UseEmbeddedPane() || OperatorDesktopLauncher.UseLegacyPane())
            {
                try
                {
                    application.RegisterDockablePane(
                        OperatorPaneIds.PaneId,
                        OperatorPaneIds.PaneTitle,
                        new OperatorDockablePaneProvider(_eventService));
                    WriteStartupLog(OperatorDesktopLauncher.UseEmbeddedPane() ? "Modern Operator dockable pane registered." : "Legacy Operator dockable pane registered.");
                }
                catch (Exception ex)
                {
                    WriteStartupLog($"Operator dockable pane registration failed: {ex.GetType().FullName}: {ex.Message}");
                }
            }
            else
            {
                WriteStartupLog("Legacy Operator dockable pane registration skipped; Operator Desktop is primary.");
            }

            // Create Ribbon (don't hard-fail if tab already exists)
            string tabName = "RevitOperator";
            try { application.CreateRibbonTab(tabName); } catch { }
            RibbonPanel panel = application.CreateRibbonPanel(tabName, "Control");

            try
            {
                PushButtonData btnData = new PushButtonData(
                    "cmdRevitOperator",
                    "Status",
                    _assemblyPath,
                    "RevitBridge.Command"
                );

                btnData.ToolTip = "Check connection status";
                panel.AddItem(btnData);
            }
            catch { }

            try
            {
                PushButtonData operatorBtnData = new PushButtonData(
                    "cmdRevitOperatorPane",
                    "Operator",
                    _assemblyPath,
                    "RevitBridge.Operator.ShowOperatorPaneCommand"
                );
                operatorBtnData.ToolTip = !OperatorDesktopLauncher.SupportsEmbeddedBrowser
                    ? OperatorBrowserCompatibility.DesktopExplanation
                    : OperatorDesktopLauncher.UseEmbeddedPane()
                    ? "Open Operator beside your model."
                    : "Open Operator Desktop.";
                operatorBtnData.LargeImage = OperatorRibbonIcon.Create(32);
                operatorBtnData.Image = OperatorRibbonIcon.Create(16);
                panel.AddItem(operatorBtnData);
            }
            catch { }

            return Result.Succeeded;
        }

        public Result OnShutdown(UIControlledApplication application)
        {
            WriteStartupLog("OnShutdown begin.");
            OperatorEmbeddedPaneControl.Shutdown();
            _eventService?.StopBackgroundWake();
            application.ControlledApplication.DocumentOpened -= OnDocumentOpened;
            application.ControlledApplication.DocumentCreated -= OnDocumentCreated;
            application.ControlledApplication.DocumentClosing -= OnDocumentClosing;
            application.ControlledApplication.DocumentOpening -= OnDocumentOpening;
            application.ControlledApplication.DocumentClosed -= OnDocumentClosed;
            application.ControlledApplication.DocumentChanged -= OnDocumentChanged;
            application.ControlledApplication.DocumentSaved -= OnDocumentSaved;
            application.ControlledApplication.DocumentSavedAs -= OnDocumentSavedAs;
            application.ViewActivated -= OnViewActivated;
            application.ViewActivating -= OnViewActivating;
            application.SelectionChanged -= OnSelectionChanged;
            RevitUiContextSnapshot.Shutdown();
            application.Idling -= OnIdling;
            try
            {
                WriteStartupLog("Operator Desktop launch notification shutdown begin.");
                ShowOperatorPaneCommand.ShutdownDesktopFailureNotifications();
                WriteStartupLog("Operator Desktop launch notification shutdown complete.");
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Operator Desktop launch notification shutdown failed: {ex.GetType().FullName}: {ex.Message}");
            }
            try
            {
                WriteStartupLog("Application-lifetime Revit courier worker dispose begin.");
                _revitCourierWorker?.Dispose();
                _revitCourierWorker = null;
                _revitCourierLogger?.Dispose();
                _revitCourierLogger = null;
                WriteStartupLog("Application-lifetime Revit courier worker dispose complete.");
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Application-lifetime Revit courier worker dispose failed: {ex.GetType().FullName}: {ex.Message}");
            }
            try
            {
                WriteStartupLog("Dialog computer-use dispose begin.");
                DialogComputerUse?.Dispose();
                WriteStartupLog("Dialog computer-use dispose complete.");
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Dialog computer-use dispose failed: {ex.GetType().FullName}: {ex.Message}");
            }
            try
            {
                WriteStartupLog("HTTP server stop begin.");
                _server?.Stop();
                WriteStartupLog("HTTP server stop complete.");
            }
            catch (Exception ex)
            {
                WriteStartupLog($"HTTP server stop failed: {ex.GetType().FullName}: {ex.Message}");
            }
            WriteStartupLog("OnShutdown complete.");
            return Result.Succeeded;
        }

        private static void OnDocumentCreated(object sender, DocumentCreatedEventArgs args)
        {
            // Revit raises the completion event on cancellation and failure too.
            // Never read Document or stamp a new session for those outcomes.
            try
            {
                if (args.Status != RevitAPIEventStatus.Succeeded) return;
                RevitUiContextSnapshot.Invalidate("document_created");
                var document = args.Document;
                if (document == null || !document.IsValidObject || document.IsLinked) return;
                OperatorNativeDocumentSessionAuthority.RegisterCreatedDocument(document);
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Document creation session unavailable: {ex.GetType().FullName}");
            }
        }

        private static void OnDocumentOpened(object sender, DocumentOpenedEventArgs args)
        {
            RevitUiContextSnapshot.Invalidate("document_opened");
            try
            {
                if (args.Status != RevitAPIEventStatus.Succeeded) return;
                var document = args.Document;
                if (document == null || !document.IsValidObject || document.IsLinked) return;
                OperatorNativeDocumentSessionAuthority.RegisterOpenedDocument(document);
            }
            catch (Exception ex)
            {
                WriteStartupLog($"Document opening session unavailable: {ex.GetType().FullName}");
            }
        }

        private static void OnIdling(object sender, IdlingEventArgs args)
        {
            var instance = Instance;
            // DocumentOpened can fire while Revit is still loading/rendering the model.
            // The first actual Idling callback is the authoritative signal that the UI
            // thread can execute a newly raised ExternalEvent.
            if (instance != null)
            {
                instance._eventService?.RecordIdleEntry(sender is UIApplication);
                try
                {
                    if (sender is UIApplication uiApplication)
                    {
                        RevitUiContextSnapshot.Capture(uiApplication);
                        // ActiveUIDocument is the authoritative host state on the Revit API
                        // thread. A global open/close counter is unsafe here: EditFamily and
                        // other transient documents can emit asymmetric lifecycle events and
                        // make a still-open project look like Revit Home, which starves every
                        // document-bound courier job while Revit is in the background.
                        if (uiApplication.ActiveUIDocument?.Document != null)
                            instance._revitCourierWorker?.SetHostDocumentAvailable();
                        else
                            instance._revitCourierWorker?.SetHostDocumentUnavailable();
                        // Keep the supported idle session open across short agent reasoning gaps.
                        // Only an actual API callback renews the bounded lease; idle ticks do not.
                        // No model work runs outside ExternalEvent/Idling, and normal idle resumes
                        // after the lease expires or the service shuts down.
                        if (instance._eventService?.HasPendingWork == true || instance._eventService?.HasActiveIdleLease == true)
                            args.SetRaiseWithoutDelay();
                        instance._eventService?.ExecutePendingOnIdling(uiApplication);
                    }
                }
                finally { instance._eventService?.RecordIdleExit(); }
            }
        }

        private static void OnDocumentClosing(object sender, DocumentClosingEventArgs args)
        {
            RevitUiContextSnapshot.Invalidate("document_closing");
            try { OperatorNativeDocumentSessionAuthority.InvalidateClosingDocument(args.Document); }
            catch (Exception ex) { WriteStartupLog($"Document session invalidation failed closed: {ex.GetType().FullName}: {ex.Message}"); }
        }

        private static void OnDocumentOpening(object sender, DocumentOpeningEventArgs args)
            => RevitUiContextSnapshot.Invalidate("document_opening");
        private static void OnDocumentClosed(object sender, DocumentClosedEventArgs args)
            => RevitUiContextSnapshot.Invalidate("document_closed");
        private static void OnDocumentChanged(object sender, DocumentChangedEventArgs args)
        {
            RevitDocumentChangeObservations.Capture(args);
            RevitUiContextSnapshot.RefreshFromUiEvent();
        }
        private static void OnDocumentSaved(object sender, DocumentSavedEventArgs args)
            => RevitUiContextSnapshot.RefreshFromUiEvent();
        private static void OnDocumentSavedAs(object sender, DocumentSavedAsEventArgs args)
            => RevitUiContextSnapshot.RefreshFromUiEvent();
        private static void OnViewActivated(object sender, ViewActivatedEventArgs args)
        {
            RevitUiContextSnapshot.Invalidate("view_changed");
            try
            {
                var document = args.CurrentActiveView?.Document;
                if (document != null) RevitUiContextSnapshot.Capture(new UIApplication(document.Application));
            }
            catch { RevitUiContextSnapshot.Invalidate("view_context_unavailable"); }
        }
        private static void OnViewActivating(object sender, ViewActivatingEventArgs args)
            => RevitUiContextSnapshot.Invalidate("view_activating");
        private static void OnSelectionChanged(object sender, SelectionChangedEventArgs args)
        {
            try { RevitUiContextSnapshot.Capture(new UIApplication(args.GetDocument().Application)); }
            catch { RevitUiContextSnapshot.Invalidate("selection_context_unavailable"); }
        }

        private static OperatorApprovalMode GetCourierApprovalMode()
        {
            var status = OperatorWriteGrant.ReadStatus();
            if (!status.Active) return OperatorApprovalMode.Safe;
            return string.Equals((status.Mode ?? "").Trim(), "yolo", StringComparison.OrdinalIgnoreCase)
                ? OperatorApprovalMode.Yolo
                : OperatorApprovalMode.AllowWritesThisSession;
        }

        private static bool IsDialogComputerUseEnabled()
        {
            if (IsTruthy(ReadSetting("OPERATOR_ENABLE_DIALOG_COMPUTER_USE"))) return true;
            if (IsTruthy(ReadSetting("OPERATOR_DISABLE_DIALOG_COMPUTER_USE"))) return false;
            if (IsTruthy(ReadSetting("OPERATOR_DIALOG_COMPUTER_USE_DISABLED"))) return false;

            try
            {
                var flagPath = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "RevitOperator",
                    "disable-dialog-computer-use.flag");
                if (File.Exists(flagPath)) return false;
            }
            catch { }

            return true;
        }

        private static string ReadSetting(string name)
        {
            try
            {
                var value = Environment.GetEnvironmentVariable(name);
                if (!string.IsNullOrWhiteSpace(value)) return value;
            }
            catch { }
            try
            {
                var value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User);
                if (!string.IsNullOrWhiteSpace(value)) return value;
            }
            catch { }
            try
            {
                var value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.Machine);
                if (!string.IsNullOrWhiteSpace(value)) return value;
            }
            catch { }
            return "";
        }

        private static bool IsTruthy(string value)
        {
            var normalized = (value ?? "").Trim();
            return string.Equals(normalized, "1", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "true", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "yes", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalized, "on", StringComparison.OrdinalIgnoreCase);
        }

        private static void WriteStartupLog(string message)
        {
            try
            {
                var root = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "RevitOperator",
                    "Logs");
                Directory.CreateDirectory(root);
                File.AppendAllText(
                    Path.Combine(root, "revit-addin-startup.log"),
                    $"[{DateTime.Now:O}] {message}{Environment.NewLine}");
            }
            catch { }
        }
    }
}
