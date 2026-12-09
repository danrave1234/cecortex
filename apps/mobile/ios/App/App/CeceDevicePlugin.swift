import AuthenticationServices
import Capacitor
import UIKit

/// `Capacitor.Plugins.CeceDevice` on iOS. Google and Facebook refuse to sign in inside an app's web
/// view, so openAuth runs the sign-in in ASWebAuthenticationSession and returns the address the
/// server sent it back to (com.cecortex.app://oauth/<provider>?…, apps/web lib/connections/appReturn.ts).
@objc(CeceDevicePlugin)
public class CeceDevicePlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "CeceDevicePlugin"
    public let jsName = "CeceDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openAuth", returnType: CAPPluginReturnPromise)
    ]

    private var session: ASWebAuthenticationSession?

    @objc func openAuth(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https" else {
            call.reject("Only https sign-in pages can be opened.")
            return
        }
        let scheme = call.getString("callbackScheme") ?? "com.cecortex.app"
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] returned, _ in
                self?.session = nil
                // No address back means the user closed the sheet or the sign-in failed before returning.
                if let returned = returned {
                    call.resolve(["url": returned.absoluteString])
                } else {
                    call.resolve(["cancelled": true])
                }
            }
            session.presentationContextProvider = self
            // Shares the Safari sign-in, so people already signed in to Google do not sign in again.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("The sign-in could not be opened.")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
