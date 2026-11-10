# Astral — Ubuntu Development Setup

Guía completa para configurar el entorno de desarrollo de Astral en Ubuntu 22.04 / 24.04 LTS.

Soporte de Linux: verificado en X11; Wayland no verificado.

---

## Requisitos del sistema

| Componente | Mínimo | Recomendado |
|---|---|---|
| Ubuntu | 22.04 LTS | 24.04 LTS |
| RAM | 8 GB | 16 GB |
| Disco libre | 20 GB | 40 GB |
| CPU | x86_64, 4 núcleos | x86_64, 8 núcleos |

---

## 1. Dependencias del sistema

Ejecuta esto primero. Copia el bloque completo y pégalo en la terminal:

```bash
sudo apt update && sudo apt upgrade -y

sudo apt install -y \
  build-essential \
  curl \
  wget \
  git \
  file \
  unzip \
  pkg-config \
  libssl-dev \
  libgtk-3-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libxdo-dev \
  libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  libwebkit2gtk-4.1-dev \
  libfido2-dev \
  libudev-dev \
  libasound2-dev \
  cmake \
  clang \
  python3 \
  python3-pip
```

> **`libwebkit2gtk-4.1-dev`** es la dependencia más importante — es el webview que Tauri usa en Linux. Sin esto nada funciona.

---

## 2. Rust

Instala Rust via `rustup`. **Nunca uses `apt install rust`** — la versión del repo de Ubuntu está muy desactualizada.

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Cuando pregunte, elige opción **1 (default installation)**.

Luego recarga el shell:

```bash
source "$HOME/.cargo/env"
```

Agrega al final de tu `~/.bashrc` o `~/.zshrc` para que persista:

```bash
echo 'source "$HOME/.cargo/env"' >> ~/.bashrc
source ~/.bashrc
```

Verifica:

```bash
rustc --version     # rustc 1.77+ 
cargo --version     # cargo 1.77+
```

Agrega el target de Linux (ya incluido por defecto, pero por si acaso):

```bash
rustup target add x86_64-unknown-linux-gnu
rustup component add rust-analyzer  # LSP para tu editor
rustup component add clippy          # linter
rustup component add rustfmt         # formatter
```

---

## 3. Node.js via nvm

**No uses `apt install nodejs`** — también está desactualizado.

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash

# Recarga el shell
source ~/.bashrc   # o source ~/.zshrc si usas zsh

# Instala Node 22 LTS
nvm install 22
nvm use 22
nvm alias default 22
```

Verifica:

```bash
node --version   # v22.x.x
npm --version    # 10.x.x
```

---

## 4. pnpm

pnpm es el gestor de paquetes del monorepo. Es más rápido que npm y maneja workspaces correctamente.

```bash
npm install -g pnpm
```

Verifica:

```bash
pnpm --version   # 9.x.x
```

---

## 5. Tauri CLI

```bash
cargo install tauri-cli --version '^2.0'
```

Este paso tarda ~5 minutos la primera vez (compila desde código fuente).

Verifica:

```bash
cargo tauri --version   # tauri-cli 2.x.x
```

---

## 6. Android SDK (para builds móviles)

> **Opcional para empezar.** Puedes saltarte esto si solo quieres desarrollar la versión desktop primero. Vuelve aquí cuando vayas a trabajar en mobile.

### 6a. Java (requerido por Android SDK)

```bash
sudo apt install -y openjdk-17-jdk
java -version   # openjdk 17
```

Agrega a `~/.bashrc`:

```bash
echo 'export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64' >> ~/.bashrc
source ~/.bashrc
```

### 6b. Android Command Line Tools

```bash
mkdir -p ~/Android/Sdk/cmdline-tools
cd ~/Android/Sdk/cmdline-tools

# Descarga las command line tools (actualiza la URL si hay versión más nueva)
wget https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip commandlinetools-linux-11076708_latest.zip
mv cmdline-tools latest
rm commandlinetools-linux-11076708_latest.zip
```

Agrega a `~/.bashrc`:

```bash
cat >> ~/.bashrc << 'EOF'
export ANDROID_HOME=$HOME/Android/Sdk
export PATH=$PATH:$ANDROID_HOME/cmdline-tools/latest/bin
export PATH=$PATH:$ANDROID_HOME/platform-tools
export PATH=$PATH:$ANDROID_HOME/emulator
EOF
source ~/.bashrc
```

### 6c. Instala SDK components

```bash
sdkmanager --install "platform-tools" "platforms;android-34" "build-tools;34.0.0" "ndk;25.2.9519653"
sdkmanager --licenses   # acepta todas las licencias (escribe 'y' varias veces)
```

Agrega el NDK a `~/.bashrc`:

```bash
echo 'export NDK_HOME=$ANDROID_HOME/ndk/25.2.9519653' >> ~/.bashrc
source ~/.bashrc
```

### 6d. Targets de Rust para Android

```bash
rustup target add aarch64-linux-android
rustup target add armv7-linux-androideabi
rustup target add i686-linux-android
rustup target add x86_64-linux-android

cargo install cargo-ndk
```

---

## 7. Editor — VS Code (recomendado)

```bash
# Via snap (más fácil)
sudo snap install code --classic

# O via apt (repositorio oficial de Microsoft)
wget -qO- https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor > packages.microsoft.gpg
sudo install -D -o root -g root -m 644 packages.microsoft.gpg /etc/apt/keyrings/packages.microsoft.gpg
echo "deb [arch=amd64,arm64,armhf signed-by=/etc/apt/keyrings/packages.microsoft.gpg] https://packages.microsoft.com/repos/code stable main" | sudo tee /etc/apt/sources.list.d/vscode.list
sudo apt update && sudo apt install -y code
```

### Extensiones recomendadas

Pega esto en la terminal para instalarlas todas:

```bash
code --install-extension rust-lang.rust-analyzer
code --install-extension tauri-apps.tauri-vscode
code --install-extension dbaeumer.vscode-eslint
code --install-extension esbenp.prettier-vscode
code --install-extension bradlc.vscode-tailwindcss
code --install-extension biomejs.biome
code --install-extension ms-vscode.vscode-typescript-next
code --install-extension usernamehw.errorlens
code --install-extension streetsidesoftware.code-spell-checker
```

---

## 8. Git config

Si aún no lo tienes configurado:

```bash
git config --global user.name "Tu Nombre"
git config --global user.email "tu@email.com"
git config --global core.editor "code --wait"
git config --global init.defaultBranch main

# SSH key para GitHub (si no tienes)
ssh-keygen -t ed25519 -C "tu@email.com"
cat ~/.ssh/id_ed25519.pub   # copia esto y agrégalo en GitHub → Settings → SSH Keys
```

---

## 9. Clonar y correr Astral

```bash
# Clona el repo
git clone git@github.com:tu-org/astral.git
cd astral

# Instala dependencias JS/TS (monorepo completo)
pnpm install

# Primera compilación Rust (tarda ~5-8 minutos la primera vez)
cargo build

# Corre la app desktop en modo desarrollo
cd apps/desktop
cargo tauri dev
```

La ventana de Astral debería abrirse. Hot reload activo:
- Cambios en TypeScript/Solid → recarga instantánea (Vite HMR)
- Cambios en Rust → recompila automáticamente (~15-30 segundos)

---

## 10. Verificación completa

Corre esto para verificar que todo está bien antes de empezar a desarrollar:

```bash
echo "=== Verificando entorno Astral ===" && \
echo -n "Rust: " && rustc --version && \
echo -n "Cargo: " && cargo --version && \
echo -n "Node: " && node --version && \
echo -n "pnpm: " && pnpm --version && \
echo -n "Tauri CLI: " && cargo tauri --version && \
echo -n "WebKit: " && pkg-config --modversion webkit2gtk-4.1 && \
echo -n "libfido2: " && pkg-config --modversion libfido2 && \
echo "=== Todo listo ==="
```

Si alguna línea falla, vuelve a la sección correspondiente.

---

## Problemas comunes

### `error: linker 'cc' not found`
```bash
sudo apt install -y build-essential
```

### `webkit2gtk-4.1 not found` al compilar Tauri
```bash
sudo apt install -y libwebkit2gtk-4.1-dev
```

### `libfido2 not found` (passkeys no compilan)
```bash
sudo apt install -y libfido2-dev libudev-dev
```

### `cargo tauri dev` abre pero la ventana está en blanco
El proceso de Vite aún no arrancó. Espera 10-15 segundos y recarga con `Ctrl+R` dentro de la ventana.

### pnpm install falla con `EACCES`
```bash
# Nunca uses sudo con pnpm. En su lugar:
mkdir -p ~/.local/share/pnpm
pnpm config set store-dir ~/.local/share/pnpm
```

### Android build falla: `NDK not found`
Verifica que `NDK_HOME` apunta a la versión correcta:
```bash
ls $ANDROID_HOME/ndk/   # muestra las versiones instaladas
export NDK_HOME=$ANDROID_HOME/ndk/TU_VERSION
```

---

## Estructura de carpetas post-setup

Después de instalar todo, tu home debería tener:

```
~/
├── .cargo/          # Rust toolchain y binarios compilados
├── .nvm/            # Node version manager
├── Android/Sdk/     # Android SDK (si instalaste mobile)
└── astral/          # El repo (donde lo clonaste)
```

---

## Próximos pasos

Con el entorno listo, lee los documentos en `docs/` en este orden:

1. `UADP_Architecture_v0.1.docx` — protocolo base
2. `UADP_Schema_Registry_v0.1.docx` — tipos y acciones
3. `UADP_Flexibility_v0.1.docx` — modelo de extensiones y ai_hints
4. `Astral_Repo_Guide_v0.1.docx` — estructura del repo y stack
5. `Astral_RenderLayer_v0.1.docx` — arquitectura del render engine

Luego abre el tablero de tareas en `TASKS.md` para ver los milestones.

---

*Última actualización: Marzo 2026 — Ubuntu 22.04 / 24.04 LTS*
