// Astral Android is its own Gradle build, deliberately not wired into the
// Cargo workspace or the pnpm workspace. It consumes the shared Rust core as a
// prebuilt artifact (see `AstralCore`), so it must be buildable by someone who
// has an Android SDK and no Rust toolchain at all.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "astral-android"
include(":app")
