# astral-mobile-core

El núcleo compartido que llaman la app nativa de iOS (Swift) y la de Android
(Kotlin). Una sola implementación en Rust, dos interfaces nativas.

> Documentación en español, código en inglés — convención del repositorio.

## Qué hay aquí y qué no

| Módulo | Qué decide |
|--------|-----------|
| `layout` | El contrato responsive: constantes publicadas + `plan_layout(viewport)` |
| `refract` | Prism cruzando la frontera, con la marca de procedencia inseparable |
| `core` | `AstralCore`: manifiestos, acciones UADP, leer una página, secretos |
| `transport` | La política (SSRF, redirecciones, topes) — el transporte lo pone la plataforma |
| `vault` | El contrato del almacén de secretos — la implementación la pone la plataforma |
| `error` | `CoreError`: enum cerrado, no `String` |

No hay runtime async, no hay stack TLS, no hay keychain, no hay bucle del
agente. Las razones están en los doc comments de cada módulo y en el informe
que acompaña a esta rama.

## Decisiones que no son negociables desde la plataforma

1. **La clase de dispositivo es una salida.** `plan_layout` recibe una medida
   de la *ventana* (no de la pantalla) y devuelve la decisión. No existe un
   parámetro de dispositivo. Una tablet en split view **es** una ventana de
   ancho de teléfono, y el mismo plegable es un teléfono cerrado, una tablet
   abierto plano y dos paneles medio abierto.
2. **Una bisagra es una restricción física.** `Plan.regions` trae dos regiones
   cuando la bisagra separa la ventana; `Plan.forbidden` trae la banda donde no
   se puede poner contenido cuando además oculta píxeles.
3. **`RefractedObject` es un handle opaco, no un record.** No tiene
   constructor en Swift ni en Kotlin, y su único accesor de campos —`json()`—
   escribe siempre el bloque `derived`. No hay forma de tener el contenido sin
   la procedencia.
4. **El transporte no sigue redirecciones.** El core las sigue a mano,
   revalidando cada salto. `HttpResponse.final_url` es obligatorio: es la
   prueba de que no se siguió ninguna por detrás.
5. **No hay lectura de secretos en `AstralCore`.** `set`, `delete`, `has`. El
   bearer se lee dentro de Rust al construir la petición.

## Generar las bindings

```bash
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
# Si `xcode-select -p` dice CommandLineTools pero Xcode.app está instalado:
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer

./generate-bindings.sh host      # solo las bindings (rápido)
./generate-bindings.sh android   # + las tres ABIs → bindings/android/jniLibs/
./generate-bindings.sh ios       # + XCFramework   → bindings/ios/
./generate-bindings.sh all
```

Las bindings generadas (`bindings/swift/astral_core.swift`,
`bindings/kotlin/.../astral_core.kt`) **están comiteadas a propósito**. Son el
contrato del que van a depender dos binarios en dos tiendas de aplicaciones: que
un cambio de superficie aparezca como diff en Swift y en Kotlin es exactamente
la revisión que ese cambio necesita. Las librerías compiladas, no — están en
`.gitignore`.

## Integración

**iOS** — arrastra `bindings/ios/AstralCoreFFI.xcframework` al target y añade
`bindings/swift/astral_core.swift` al mismo target. El header y el modulemap
viajan dentro del XCFramework.

**Android** — copia `bindings/android/jniLibs/` a
`app/src/main/jniLibs/` y `bindings/kotlin/uniffi/` a `app/src/main/java/`.
Dependencias: `net.java.dev.jna:jna:5.17.0@aar` y
`org.jetbrains.kotlinx:kotlinx-coroutines-core`.

## La superficie, en Swift

```swift
// ── Layout: puro, sincrónico ──────────────────────────────────────────────
public func layoutConstants() -> Constants
public func planLayout(viewport: Viewport) -> Plan

public struct Viewport { var widthDp: Double; var heightDp: Double
                         var insets: Insets; var fold: Fold? }
public struct Insets   { var top, bottom, leading, trailing: Double }
public struct Fold     { var orientation: FoldOrientation; var startDp: Double
                         var thicknessDp: Double; var posture: FoldPosture
                         var occludes: Bool }
public enum FoldOrientation { case vertical, horizontal }
public enum FoldPosture     { case flat, halfOpened }

public struct Plan   { var regions: [Region]; var forbidden: [Rect]
                       var separated: Bool; var windowClass: WindowClass }
public struct Region { var rect: Rect; var columns: UInt32
                       var columnWidthDp: Double; var tileWidthDp: Double
                       var rowsVisible: UInt32; var rowHeightDp: Double
                       var cramped: Bool; var windowClass: WindowClass }
public struct Rect   { var x, y, width, height: Double }
public enum WindowClass { case compact, medium, expanded }
public struct Constants { var gapDp, edgeDp, minColumnWidthDp, minRowHeightDp: Double
                          var maxColumns: UInt32
                          var preferredTileWidthDp, mediumWidthDp, expandedWidthDp: Double }

// ── Prism: sincrónico y CPU-bound. Llamar desde Task.detached ─────────────
public func refract(url: String, html: String, retrievedTs: Int64) throws -> RefractedObject

open class RefractedObject {          // sin init: solo lo produce el core
    func uadpType() -> String
    func isTyped() -> Bool            // false = el suelo, uadp:web_page
    func id() -> String
    func ts() -> Int64
    func label() -> String
    func lang() -> String?
    func mark() -> ProvenanceMark
    func json() -> String             // único accesor de campos; siempre con `derived`
}
public struct ProvenanceMark { var from: String; var method: DerivationMethod
                               var engine: String; var signals: [String]
                               var retrievedTs: Int64; var synthesized: [String] }
public enum DerivationMethod { case declared, structure, model }

// ── El core: async, lo conduce tu Task ───────────────────────────────────
open class AstralCore {
    public convenience init(transport: HttpTransport, vault: SecretVault, language: String?)
    func serviceInfo(service: String) async throws -> ServiceInfo
    func fetchUadp(service: String, action: String, paramsJson: String) async throws -> UadpAnswer
    func readPage(url: String) async throws -> RefractedObject
    func setSecret(scope: String, key: String, value: String) throws
    func deleteSecret(scope: String, key: String) throws
    func hasSecret(scope: String, key: String) throws -> Bool
}
public struct ServiceInfo { var serviceName, domain, uadpVersion: String
                            var nativeUadp: Bool; var actions: [ActionInfo]
                            var contentLanguages: [String]; var defaultLanguage: String? }
public struct ActionInfo  { var name, method: String; var scopes: [String]
                            var description: String? }
public struct UadpAnswer  { var uadpType: String; var itemsJson: [String]
                            var nextCursor: String?; var servedLanguage: String? }

// ── Lo que implementas tú ────────────────────────────────────────────────
public protocol HttpTransport: AnyObject, Sendable {
    func send(request: HttpRequest) async throws -> HttpResponse
}
public protocol SecretVault: AnyObject, Sendable {
    func set(scope: String, key: String, value: String) throws
    func get(scope: String, key: String) throws -> String?
    func delete(scope: String, key: String) throws
}
public struct HttpRequest  { var method, url: String; var headers: [HttpHeader]
                             var body: Data?; var timeoutMs: UInt32
                             var maxResponseBytes: UInt64 }
public struct HttpResponse { var status: UInt16; var headers: [HttpHeader]
                             var body: Data; var finalUrl: String }
public struct HttpHeader   { var name, value: String }

public enum CoreError: Swift.Error {
    case InvalidInput(reason: String)   // bug de la app
    case Refused(reason: String)        // una política dijo no; reintentar no sirve
    case Transport(reason: String)      // la red se movió; ofrece reintentar
    case Protocol(reason: String)       // el servicio contestó algo inservible
    case Vault(reason: String)          // el keychain falló (p. ej. device locked)
}

public func coreVersion() -> String
```

## La superficie, en Kotlin

Lo mismo, con los nombres que genera UniFFI:

```kotlin
package uniffi.astral_core

fun layoutConstants(): Constants
fun planLayout(viewport: Viewport): Plan
fun refract(url: String, html: String, retrievedTs: Long): RefractedObject
fun coreVersion(): String

data class Viewport(var widthDp: Double, var heightDp: Double,
                    var insets: Insets, var fold: Fold? = null)
enum class FoldOrientation { VERTICAL, HORIZONTAL }
enum class FoldPosture { FLAT, HALF_OPENED }
enum class WindowClass { COMPACT, MEDIUM, EXPANDED }
enum class DerivationMethod { DECLARED, STRUCTURE, MODEL }

open class RefractedObject : AutoCloseable {   // sin constructor público
    fun uadpType(): String
    fun isTyped(): Boolean
    fun label(): String
    fun mark(): ProvenanceMark
    fun json(): String
}

open class AstralCore : AutoCloseable {
    constructor(transport: HttpTransport, vault: SecretVault, language: String?)
    suspend fun serviceInfo(service: String): ServiceInfo
    suspend fun fetchUadp(service: String, action: String, paramsJson: String): UadpAnswer
    suspend fun readPage(url: String): RefractedObject
    fun setSecret(scope: String, key: String, value: String)
    fun deleteSecret(scope: String, key: String)
    fun hasSecret(scope: String, key: String): Boolean
}

interface HttpTransport { suspend fun send(request: HttpRequest): HttpResponse }
interface SecretVault {
    fun set(scope: String, key: String, value: String)
    fun get(scope: String, key: String): String?
    fun delete(scope: String, key: String)
}

sealed class CoreException : Exception() {
    class InvalidInput(val reason: String) : CoreException()
    class Refused(val reason: String) : CoreException()
    class Transport(val reason: String) : CoreException()
    class Protocol(val reason: String) : CoreException()
    class Vault(val reason: String) : CoreException()
}
```

`RefractedObject` y `AstralCore` son `AutoCloseable` en Kotlin: usa `use { }` o
mantén la referencia viva mientras la necesites.

## Lo que el layout decide, con números

| Ventana | Columnas | Ancho col. | `cramped` | `windowClass` | Regiones |
|---------|---------|-----------|-----------|---------------|----------|
| 360×780 teléfono | 1 | 340 | sí | compact | 1 |
| 412×915 teléfono | 1 | 392 | no | compact | 1 |
| 600×960 phablet | 1 | 580 | no | medium | 1 |
| 840×1120 tablet | 2 | 402 | no | expanded | 1 |
| 320×1180 split view | 1 | 300 | sí | compact | 1 |
| 370×840 Fold cerrado | 1 | 350 | sí | compact | 1 |
| 670×840 Fold abierto plano, sin hueco | 1 | 650 (tile 620) | no | medium | **1** |
| 670×840 medio abierto, bisagra vertical | 1 por panel | 315 | sí | medium / **compact por panel** | **2** |
| 670×840 plano con bisagra que oculta 24dp | 1 por panel | 303 | sí | medium | **2** + `forbidden` |
| 670×840 tabletop, bisagra horizontal | 1 | 650 | no | medium | **2** apilados |

Cada fila de esta tabla es un test en `src/layout_tests.rs`.
