import Capacitor
import UIKit

/// `Capacitor.Plugins.CeceCalls` on iOS, for the web page (apps/web/src/lib/calls/client.ts).
/// It reports this iPhone's VoIP push token and passes answered calls to the page.
@objc(CeceCallsPlugin)
public class CeceCallsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CeceCallsPlugin"
    public let jsName = "CeceCalls"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openFullScreenSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeAnsweredCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callStarted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callEnded", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        CeceCallCenter.shared.plugin = self
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        let center = CeceCallCenter.shared
        var status: [String: Any] = [
            "supported": true,
            "kind": "apns_voip",
            // A token arrives only when the app was signed with the push entitlement.
            "pushConfigured": center.voipToken != nil,
            "apnsEnvironment": center.apnsEnvironment,
            // VoIP calls ring through CallKit, which needs no notification permission and always fills the screen.
            "notifications": "granted",
            "fullScreen": true,
            "appVersion": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
            "deviceName": UIDevice.current.model,
        ]
        if let token = center.voipToken { status["token"] = token }
        call.resolve(status)
    }

    @objc func requestNotifications(_ call: CAPPluginCall) {
        call.resolve(["notifications": "granted"])
    }

    @objc func openFullScreenSettings(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func takeAnsweredCall(_ call: CAPPluginCall) {
        guard let answered = CeceCallCenter.shared.takePendingAnswer() else {
            call.resolve([:])
            return
        }
        call.resolve(["callId": answered.callId, "tenant": answered.tenant])
    }

    @objc func callStarted(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func callEnded(_ call: CAPPluginCall) {
        call.resolve()
    }

    /// True when the page is listening and took the answer.
    func deliverAnswered(_ answered: CeceIncomingCall) -> Bool {
        guard hasListeners("callAnswered") else { return false }
        notifyListeners("callAnswered", data: ["callId": answered.callId, "tenant": answered.tenant])
        return true
    }

    func tokenChanged() {
        notifyListeners("tokenChanged", data: [:])
    }
}
