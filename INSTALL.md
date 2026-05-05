# Installing Astral

## Download Astral

Go to the [latest release](https://github.com/<org>/<repo>/releases/latest) and download the file for your OS:

| OS | File |
|----|------|
| macOS Apple Silicon | `Astral_0.1.0_aarch64.dmg` |
| macOS Intel | `Astral_0.1.0_x64.dmg` |
| Windows | `Astral_0.1.0_x64_en-US.msi` |
| Linux AppImage | `Astral_0.1.0_amd64.AppImage` |
| Linux Debian/Ubuntu | `astral_0.1.0_amd64.deb` |

Filenames change with version bumps — always grab the newest from the Releases page.

---

## macOS — first-run

Astral is not yet code-signed with Apple. macOS will show **"Astral can't be opened because it is from an unidentified developer"** or **"Astral is damaged"** the first time. To bypass:

1. Drag `Astral.app` to `/Applications`.
2. In Finder, open `Applications`, **right-click** `Astral` → **Open**.
3. Confirm the warning dialog.
4. If still blocked, open Terminal and run:
   ```
   xattr -cr /Applications/Astral.app
   ```
   Then repeat step 2.

After the first successful open, macOS remembers the exception. Double-click to open normally from then on.

---

## Windows — first-run

SmartScreen will show **"Windows protected your PC"** because the installer is not yet code-signed. To bypass:

1. Click **More info**.
2. Click **Run anyway**.
3. Proceed through the installer.

Astral appears in the Start Menu after installation.

---

## Linux — AppImage

```
chmod +x Astral_0.1.0_amd64.AppImage
./Astral_0.1.0_amd64.AppImage
```

No signing warnings on Linux.

---

## Linux — Debian/Ubuntu (.deb)

```
sudo dpkg -i astral_0.1.0_amd64.deb
sudo apt-get install -f
```

Launch from your application menu or run `astral` in a terminal.

---

## Why no code signing yet?

Apple Developer Program costs $99/year. Windows EV certificates cost $300–700/year. Astral is shipping as a pre-alpha with zero gatekeeping so anyone can try it. Code signing will follow once we have enough user feedback to validate the investment. The OS warnings do not mean Astral is unsafe — they mean we have not paid the cert fees yet.

---

## Updating

Astral checks for updates automatically and prompts you when a new version is available. You can also download the latest installer from the Releases page and reinstall over the existing version.

---

## Reporting issues

Please open an issue at [https://github.com/<org>/<repo>/issues](https://github.com/<org>/<repo>/issues).
