# Astral Android keeps no reflection-driven code of its own yet. When the
# generated bindings for the shared Rust core land they will need keep rules for
# the JNI entry points -- UniFFI/JNI symbols are looked up by name and R8 will
# otherwise rename them. Add them next to the binding dependency, not here.
-keepattributes SourceFile,LineNumberTable
