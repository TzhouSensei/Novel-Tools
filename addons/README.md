# Plugins Documentation

This directory contains the plugin system for the application. Plugins extend the application's functionality and can be installed, managed, and configured through this system.

## Table of Contents

1. [Plugin System Overview](#plugin-system-overview)
2. [Plugin Architecture](#plugin-architecture)
3. [Core Components](#core-components)
4. [Plugin Installation](#plugin-installation)
5. [Plugin Structure](#plugin-structure)
6. [Override System](#override-system)
7. [Internationalization (i18n)](#internationalization-i18n)
8. [Plugin Lifecycle](#plugin-lifecycle)
9. [Testing](#testing)
10. [Troubleshooting](#troubleshooting)

## Plugin System Overview

The plugin system allows developers to extend the application's capabilities through ZIP-based plugins. Each plugin is identified by a unique `id` (or the legacy `id_plugin`) and can declare permissions, dependencies, and a runtime environment.

Plugins are stored in two locations:

- **Built-in plugins**: Under `addons/` directory (this folder)
- **Installed plugins**: Under the application's user data directory (`app.getPath("userData")/addons`)

## Plugin Architecture

### Plugin Modes

- **Plugin Mode**: Can be disabled by creating an empty `addons/lock.json` file
- **Installed Plugins**: ZIP archives that are validated, staged, and left disabled until the user enables them
- **Built-in Plugins**: Directly loaded from the `addons/` directory

### Plugin Discovery

The installer discovers application module folders under `app/` at install time. A matching top-level ZIP folder maps to `addons/<module>/<plugin-id>/`.
### Plugin Discovery

The installer discovers application module folders under `app/` at install time. A matching top-level ZIP folder maps to `addons/<module>/<plugin-id>/`. 

The plugin manager discovers manually placed plugins only in `addons/custom/<plugin-id>/`. Put a valid `META.json` or `manifest.json` in that directory. Metadata may use plugin-relative paths such as `./app.js` and `./index.html`; optional route and locale assets live in `addons/routes/<plugin-id>/route.js` and `addons/i18n/<plugin-id>/locale/`.

Manual discovery does not extract, move, or overwrite plugin files. It creates the plugin's normal metadata record, marks it as manually placed, and leaves it disabled until the user explicitly enables it and grants requested permissions. Electron scans the application addon folder and its user data addon folder. In browsers, first choose the actual `addons` directory with **Choose Plugin Folder**; discovery scans only that explicitly authorized directory. On Android, the system folder picker chooses the parent location; the first selection creates the standard `addons/` directory tree there and seeds the two override scripts plus the Hello World sample, including its route and locale files. The manager generates fresh sample metadata from `META.json`; the sample stays disabled until the user approves its permissions, after which it can be enabled and loaded. Plugin data is stored in that same tree. After a successful ZIP installation on Android 10+, the extracted plugin files and metadata are also copied into `Downloads/addons/`, preserving the same relative structure as the application's `addons/` tree. This requires the Android wrapper's `PluginDirectory.getAndroidSdkInt` bridge method. Android versions below 10 keep the installed copy but cannot create the public Downloads folder tree through FileSharer.

A copied folder is not considered valid until its metadata, entry point, paths, file types, and size limits pass validation.

The plugin manager discovers manually placed plugins only in `addons/custom/<plugin-id>/`. Put a valid `META.json` or `manifest.json` in that directory. Metadata may use plugin-relative paths such as `./app.js` and `./index.html`; optional route and locale assets live in `addons/routes/<plugin-id>/route.js` and `addons/i18n/<plugin-id>/locale/`.

Manual discovery does not extract, move, or overwrite plugin files. It creates the plugin's normal metadata record, marks it as manually placed, and leaves it disabled until the user explicitly enables it and grants requested permissions. Electron scans the application addon folder and its user data addon folder. In browsers, first choose the actual `addons` directory with **Choose Plugin Folder**; discovery scans only that explicitly authorized directory. On Android, the system folder picker chooses the parent location and plugin data is stored in its `addons/` subfolder. A copied folder is not considered valid until its metadata, entry point, paths, file types, and size limits pass validation.

## Core Components

### 1. Override System (`override/`)

The override engine allows functions to be overridden at runtime with preserved arguments, `this`, and return values.

**Key Features:**

- `.override(implementation, options)` - Replace function implementation
- `.restore()` - Remove all overrides
- `.original` - Read-only reference to original function
- Supports synchronous and asynchronous functions
- Can explicitly call original with `{ withOriginal: true }`

**Usage Example:**

```js
import { createOverrideable } from "./override/override.js";

const showIntro = createOverrideable(function showIntro() {
    // Original implementation
});

showIntro.override(() => {
    // Complete replacement
});

showIntro.restore();
```

### 2. Internationalization (`i18n/`)

Plugin i18n system supports language overriding and deep merging of translations.

**Key Functions:**

- `normalize(payload)` - Normalize locale payload to metadata and translations
- `deepMerge(base, overlay)` - Deep merge two objects
- `resolveLanguage(originalPayload, pluginPayload, selectedLang)` - Resolve language selection
- `applyOverride(originalPayload, pluginPayload, selectedLang)` - Apply plugin overrides

**Plugin Locale Format (`META.json`):**

```json
{
    "name": "Sample Plugin",
    "id_plugin": "sample_plugin",
    "desc": "An example plugin",
    "version": "1.0.0",
    "runtime": "sandbox-worker-v1",
    "entry": "addons/custom-feature/sample_plugin/app.js",
    "dependencies": {
        "base_plugin": "^1.0.0"
    },
    "permissions": ["ui", "storage", "routes", "i18n"]
}
```

### 3. Plugin Bridge (`pluginBridge`)

Enables communication between plugin worker and application.

**Usage:**

```js
import { createPluginBridge } from "./plugin-core.js";
const bridge = createPluginBridge();
bridge.connect(moduleUrl); // Connect to a module
```

### 4. Plugin Directories

| Directory        | Description                                    |
| ---------------- | ---------------------------------------------- |
| `configuration/` | Plugin for creation_tools/Configuration        |
| `converter/`     | Plugin for Converter                           |
| `creator/`       | Plugin for Creator(The Novel Creation Manager) |
---
  
## Plugin-to-App Mapping

The plugin directory structure maps directly to the application's module apps under `app/`. This ensures consistent discovery and loading of plugin functionality.

| Plugin Directory | Corresponding App Module | Description |
|------------------|------------------------|-------------|
| `configuration/` | `app/infoeditor/` | Plugin for Configuration/Info Editor metadata editing |
| `converter/` | `app/converter/` | Plugin for Converter - format conversion between layouts |
| `creator/` | `app/creator/` | Plugin for Creator - The Novel Creation Manager workspace |
| `custom/` | N/A | Custom plugins (new mini-app or global app) |
| `ereader/` | `app/ereader/` | E-book reader plugins and reading UI |
| `i18n/` | `libs/i18n/locale/` | Internationalization files for all plugins |
| `info/` | `app/infoeditor/` | Plugin metadata and info (alternative path) |
| `mdt/` | `app/mdt/` | Plugin for MDT (Máy Đọc Truyện) - core reading/editing engine |
| `override/` | N/A | Function override bridge (internal system) |
| `parser/` | `app/mdt/` | Document parsing plugins (used by MDT engine) |
| `routes/` | `libs/spa/spa.js` | Route definitions for SPA navigation |

### Discovery Flow

At install time, the plugin installer discovers application module folders under `app/`. A matching top-level ZIP folder maps to `addons/<module>/<plugin-id>/`. The plugin manager then discovers manually placed plugins only in `addons/custom/<plugin-id>/`. Valid metadata (`META.json` or `manifest.json`) is required for manual discovery.

### Built-in Plugin Layout

Built-in plugins follow this standard layout:
```
addons/
├── custom/<plugin-id>/             # META.json, app.js, index.html
├── info/<plugin-id>.json
├── routes/<plugin-id>/route.js     # optional route module
├── i18n/<plugin-id>/locale/        # optional locale directories
│   ├── en.json
│   └── vi.json
└── override/                       # Function override bridge modules
```

### i18n Localization

Plugin i18n system supports language overriding and deep merging of translations. Each plugin can provide locale files in `i18n/<plugin-id>/locale/`. The system prioritizes:
1. Plugin's `plugin_lang_code_overrided` if override mode is active
2. Original language from application locale
3. Fallback to selected language

Missing keys fall back to the original language through deep merge.

---
| `custom/`        | Custom plugins (new mini-app or global app)    |
| `ereader/`       | E-book reader plugins                          |
| `i18n/`          | Internationalization files                     |
| `info/`          | Plugin metadata and info                       |
| `mdt/`           | Plugin for MDT(Máy Đọc Truyện)                 |
| `override/`      | Function override bridge                       |
| `parser/`        | Document parsing plugins                       |
| `routes/`        | Route definitions                              |

## Plugin Installation

### Adding a Plugin

1. Use **Add Plugin** to select a ZIP file
2. The installer validates the archive and metadata
3. Files are staged under `addons/<module>/<plugin-id>/`
4. Each plugin is left disabled until the user enables it

### Plugin Metadata (`META.json`)

Required fields:

- `name` - Plugin display name
- `id` or `id_plugin` - Unique plugin identifier
- `version` - Plugin version (semver)

Optional fields:

- `entry` - JavaScript entry point; plugin-relative paths such as `./app.js` are supported
- `ui` - Optional HTML page path, such as `./index.html`
- `route` - Optional route module path, such as `../../routes/<plugin-id>/route.js`
- `i18n` - Optional locale directory path, such as `../../i18n/<plugin-id>/locale/`
- `desc` - Plugin description
- `runtime` - Target runtime (e.g., `sandbox-worker-v1`)
- `dependencies` - semver range dependencies
- `optionalDependencies` - optional semver ranges
- `permissions` - Required permissions array

### Plugin Entry Point

For `sandbox-worker-v1` runtime, the entry must be a classic JavaScript file that assigns `self.activate`:

```js
self.activate = async function (api) {
    await api.on("home-render", () => api.toast("Plugin is active"));
};
```

## Plugin Structure

### ZIP Package Formats

```
plugin-flat.zip
├── META.json
├── app.js
└── index.html
```

Flat archives are installed under `addons/custom/<plugin-id>/`. Distributed archives can provide the same files in their runtime locations:

```
plugin-distributed.zip
├── custom/<plugin-id>/
│   ├── META.json
│   ├── app.js
│   └── index.html
├── info/<plugin-id>.json
├── routes/<plugin-id>/route.js
└── i18n/<plugin-id>/locale/
    ├── en.json
    └── vi.json
```

### Built-in Plugin Layout

```
addons/
├── custom/<plugin-id>/             # META.json, app.js, index.html
├── info/<plugin-id>.json
├── routes/<plugin-id>/route.js     # optional
├── i18n/<plugin-id>/locale/        # optional
└── override/                       # Override bridge modules
```

## Override System

### Creating Overrideable Functions

```js
import { createOverrideable } from "./override/override.js";

const myFunction = createOverrideable(function myFunction(param) {
    // Original implementation
});
```

### Override Methods

| Method                               | Description                               |
| ------------------------------------ | ----------------------------------------- |
| `.override(implementation, options)` | Replace with new implementation           |
| `.restore()`                         | Remove all overrides and restore original |
| `.original`                          | Access the original function              |

### Override Options

- `withOriginal: true` - Pass original as first argument to override

**Example withOriginal:**

```js
showIntro.override(
    function (original, ...args) {
        console.log("Before");
        const result = original.apply(this, args);
        console.log("After");
        return result;
    },
    { withOriginal: true },
);
```

## Internationalization (i18n)

### Language Resolution

The i18n system resolves languages with these priorities:

1. Plugin's `plugin_lang_code_overrided` if override mode is active and matches selected language
2. Original language from application locale
3. Fallback to selected language

### Deep Merge

Plugin translations are deep-merged with original translations, ensuring missing keys fall back to the original language.

## Plugin Lifecycle

1. **Discovery** - Plugin ZIP is validated and metadata extracted
2. **Staging** - Files are placed in `addons/<module>/<plugin-id>/`
3. **Activation** - User enables the plugin via UI
4. **Loading** - Plugin's `self.activate(api)` is called
5. **Deactivation** - Plugin is disabled, state preserved
6. **Uninstallation** - Plugin files removed, metadata cleaned up

## Testing

Run the focused plugin tests:

```sh
node --test libs/plugins/plugin-core.test.cjs libs/plugins/plugin-permission-manager.test.cjs libs/plugins/plugin-runtime.test.cjs libs/plugins/plugin-sandbox.test.cjs libs/plugins/plugin-capability-bridge.test.cjs libs/plugins/plugin-store-sandbox.test.cjs libs/plugins/plugin-loader-compatibility.test.cjs
```

## Troubleshooting

### Common Issues

1. **Plugin Mode disabled**: Check if `addons/lock.json` exists and remove it to enable
2. **Plugin not loading**: Verify `META.json` has valid format and required fields
3. **Runtime mismatch**: Ensure plugin's `runtime` matches the supported runtime (`sandbox-worker-v1`)
4. **Permission denied**: Check that required permissions are declared in `META.json`
5. **Override conflicts**: Ensure override functions are created before overrides are applied

### Lock File Management

- **Create** `addons/lock.json` (empty file) to disable Plugin Mode
- **Remove** `addons/lock.json` to enable Plugin Mode
- This is useful for Capacitor builds and browser environments
