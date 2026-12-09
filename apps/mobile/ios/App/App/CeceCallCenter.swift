import CallKit
import Foundation
import PushKit
import UIKit
import WebKit

/// One ring from Cece, as the server's VoIP push describes it (packages/domain/src/cece-calls.ts).
struct CeceIncomingCall {
    let uuid: UUID
    let callId: String
    let tenant: String
    let caller: String
    let line: String
    let ringUntil: Date

    init?(payload: [AnyHashable: Any]) {
        guard payload["type"] as? String == "cece_call",
              let callId = payload["callId"] as? String, callId.count == 36,
              let tenant = payload["tenant"] as? String, !tenant.isEmpty, tenant.count <= 64,
              let ringUntilText = payload["ringUntil"] as? String else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let ringUntil = iso.date(from: ringUntilText) else { return nil }
        self.uuid = UUID()
        self.callId = callId
        self.tenant = tenant
        self.caller = String((payload["caller"] as? String ?? "Cece").prefix(40))
        self.line = String((payload["line"] as? String ?? "").prefix(90))
        self.ringUntil = ringUntil
    }
}

/// Calls from Cece on iPhone. A PushKit VoIP push rings the phone through CallKit, even when the
/// app is closed. iOS requires every VoIP push to be reported as a call at once, so even a stale
/// or malformed push is reported and ended immediately.
///
/// CallKit only rings here. The conversation runs in the app's web page, and a web view cannot
/// use the microphone while a CallKit call holds the audio session, so once the user has answered
/// and the app is on screen, the CallKit call is closed and the page starts talking.
final class CeceCallCenter: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
    static let shared = CeceCallCenter()

    private let provider: CXProvider
    private let callController = CXCallController()
    private var registry: PKPushRegistry?
    private var ringing: [UUID: CeceIncomingCall] = [:]
    private var answeredCallKitCall: UUID?

    private(set) var voipToken: String?
    /// An answer the page has not picked up yet.
    private var pendingAnswer: CeceIncomingCall?
    weak var plugin: CeceCallsPlugin?

    private override init() {
        let config = CXProviderConfiguration()
        config.supportsVideo = false
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(appBecameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    /// Called at launch: a VoIP push that arrives while the app is closed launches it in the
    /// background, and is only delivered if the registry is set up again at once.
    func start() {
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.registry = registry
    }

    var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    func takePendingAnswer() -> CeceIncomingCall? {
        defer { pendingAnswer = nil }
        return pendingAnswer
    }

    // MARK: PushKit

    func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        voipToken = credentials.token.map { String(format: "%02x", $0) }.joined()
        plugin?.tokenChanged()
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        voipToken = nil
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        let call = CeceIncomingCall(payload: payload.dictionaryPayload)
        let uuid = call?.uuid ?? UUID()
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: call?.caller ?? "Cece")
        update.localizedCallerName = call?.caller ?? "Cece"
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
            defer { completion() }
            guard let self = self else { return }
            guard error == nil, let call = call, call.ringUntil > Date() else {
                // Reported, as iOS requires, and ended at once: it was not a call that can still ring.
                self.provider.reportCall(with: uuid, endedAt: nil, reason: .failed)
                return
            }
            self.ringing[uuid] = call
            DispatchQueue.main.asyncAfter(deadline: .now() + call.ringUntil.timeIntervalSinceNow) { [weak self] in
                guard let self = self, self.ringing.removeValue(forKey: uuid) != nil else { return }
                self.provider.reportCall(with: uuid, endedAt: nil, reason: .unanswered)
            }
        }
    }

    // MARK: CallKit

    func providerDidReset(_ provider: CXProvider) {
        ringing.removeAll()
        answeredCallKitCall = nil
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard let call = ringing.removeValue(forKey: action.callUUID) else {
            action.fail()
            return
        }
        action.fulfill()
        answeredCallKitCall = action.callUUID
        if plugin?.deliverAnswered(call) != true { pendingAnswer = call }
        if UIApplication.shared.applicationState == .active { handOverToPage() }
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        action.fulfill()
        if answeredCallKitCall == action.callUUID {
            answeredCallKitCall = nil
            // With the app on screen this is the hand-over to the page. Otherwise the user hung up
            // in the CallKit screen before opening the app, so the answer is dropped.
            if UIApplication.shared.applicationState != .active, let call = pendingAnswer {
                pendingAnswer = nil
                CeceServerReport.callAction(call, action: "end")
            }
            return
        }
        if let call = ringing.removeValue(forKey: action.callUUID) {
            CeceServerReport.callAction(call, action: "decline")
        }
    }

    /// On a locked phone the user answers in the CallKit screen and then taps the app's button,
    /// which opens the app; the CallKit call is closed then so the page can use the microphone.
    @objc private func appBecameActive() {
        handOverToPage()
    }

    private func handOverToPage() {
        guard let uuid = answeredCallKitCall else { return }
        callController.request(CXTransaction(action: CXEndCallAction(call: uuid))) { _ in }
    }
}

/// Tells the server about a decline made in the CallKit screen, as the signed-in user, with the
/// web view's own cookies for the app's site.
enum CeceServerReport {
    static func callAction(_ call: CeceIncomingCall, action: String) {
        guard let serverUrl = Bundle.main.url(forResource: "capacitor.config", withExtension: "json")
            .flatMap({ try? Data(contentsOf: $0) })
            .flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })
            .flatMap({ ($0["server"] as? [String: Any])?["url"] as? String })
            .flatMap(URL.init(string:)),
            let scheme = serverUrl.scheme, let host = serverUrl.host else { return }
        let origin = serverUrl.port.map { "\(scheme)://\(host):\($0)" } ?? "\(scheme)://\(host)"
        guard let endpoint = URL(string: "\(origin)/api/calls/\(call.callId)") else { return }
        DispatchQueue.main.async {
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                let header = HTTPCookie.requestHeaderFields(with: cookies.filter { host.hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))) })
                var request = URLRequest(url: endpoint, timeoutInterval: 8)
                request.httpMethod = "POST"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.setValue(origin, forHTTPHeaderField: "Origin")
                header.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
                request.httpBody = try? JSONSerialization.data(withJSONObject: ["tenantId": call.tenant, "action": action])
                URLSession.shared.dataTask(with: request).resume()
            }
        }
    }
}
