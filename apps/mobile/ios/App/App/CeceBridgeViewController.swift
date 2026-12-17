import UIKit
import Capacitor

/// The app's web view controller. It registers the app's own plugins, which live in this target
/// rather than in npm packages: CeceDevice (system-browser sign-in) and CeceCalls (calls from Cece).
class CeceBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(CeceDevicePlugin())
        bridge?.registerPluginInstance(CeceCallsPlugin())
    }
}
