import Foundation
import MobileCoreBindings

// The two things `crates/mobile-core` requires the platform to provide. The core
// has no async runtime, no TLS stack and no keychain on purpose: policy lives in
// Rust, mechanism lives here.
//
// `AstralCore`, `HttpTransport`, `SecretVault` and friends in this file are the
// UniFFI-generated types from `crates/mobile-core/bindings/swift/astral_core.swift`,
// which is compiled into this same target.

/// `URLSession`, with redirects refused.
///
/// The core follows redirects itself, revalidating every hop against its SSRF
/// policy, and `HttpResponse.finalUrl` is its proof that nothing was followed
/// behind its back. So this transport must **not** follow them: returning a 302
/// as a 302 is the contract. `URLSession` follows redirects by default, which
/// means the obvious three-line implementation of this protocol silently defeats
/// the core's entire network policy — hence the delegate.
final class URLSessionTransport: NSObject, HttpTransport, URLSessionTaskDelegate, @unchecked Sendable {
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    func send(request: HttpRequest) async throws -> HttpResponse {
        guard let url = URL(string: request.url) else {
            throw CoreError.InvalidInput(reason: "not a URL: \(request.url)")
        }
        var req = URLRequest(url: url)
        req.httpMethod = request.method
        req.httpBody = request.body
        req.timeoutInterval = Double(request.timeoutMs) / 1000
        for header in request.headers {
            req.setValue(header.value, forHTTPHeaderField: header.name)
        }

        do {
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse else {
                throw CoreError.Transport(reason: "not an HTTP response")
            }
            if data.count > Int(request.maxResponseBytes) {
                throw CoreError.Refused(reason: "response exceeded \(request.maxResponseBytes) bytes")
            }
            let headers = http.allHeaderFields.compactMap { key, value -> HttpHeader? in
                guard let name = key as? String else { return nil }
                return HttpHeader(name: name, value: "\(value)")
            }
            return HttpResponse(
                status: UInt16(http.statusCode),
                headers: headers,
                body: data,
                // No redirect was followed, so the final URL is the one asked for.
                finalUrl: http.url?.absoluteString ?? request.url
            )
        } catch let error as CoreError {
            throw error
        } catch {
            throw CoreError.Transport(reason: error.localizedDescription)
        }
    }

    /// Refuse every redirect. Completing with `nil` hands the 3xx back as the
    /// response instead of chasing it.
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

/// The iOS keychain, behind the core's `SecretVault`.
///
/// `get` exists on this protocol because Rust reads the bearer when it builds a
/// request — it is deliberately **not** on the core's own public surface, so a
/// secret can cross into Rust and never back into app code. That asymmetry is
/// the whole point and it is why this type is `internal` and constructed in one
/// place.
final class KeychainVault: SecretVault, @unchecked Sendable {
    private let service: String

    init(service: String = "tech.perseusoft.astral") {
        self.service = service
    }

    private func query(_ scope: String, _ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "\(scope).\(key)",
            // Never leaves the device, never restored to a different one, and
            // unavailable while the device is locked.
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
    }

    func set(scope: String, key: String, value: String) throws {
        var q = query(scope, key)
        SecItemDelete(q as CFDictionary)
        q[kSecValueData as String] = Data(value.utf8)
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw CoreError.Vault(reason: "keychain write failed (OSStatus \(status))")
        }
    }

    func get(scope: String, key: String) throws -> String? {
        var q = query(scope, key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else {
            throw CoreError.Vault(reason: "keychain read failed (OSStatus \(status))")
        }
        return String(data: data, encoding: .utf8)
    }

    func delete(scope: String, key: String) throws {
        let status = SecItemDelete(query(scope, key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw CoreError.Vault(reason: "keychain delete failed (OSStatus \(status))")
        }
    }
}
