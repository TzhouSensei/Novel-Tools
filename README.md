# 📦 Novel Tools

A lightweight, cross-platform application developed by a Vietnamese developer for reading, creating, editing, and converting EPUB/TXT novels.

Novel Tools is designed to work completely offline while providing a modern workflow for both readers and editors.

---
---

# 🔌 Plugins

**WARNING:** This tool is newly developed and may contain bugs or unexpected issues. Use it at your own risk. If you encounter any errors or problems, please report them by submitting an issue.

This project employs a plugin architecture where major components are organized as modular plugins under the `plugins/` directory. Each plugin corresponds to a specific application module and can be managed independently.

## Core Plugins

- **Converter** (`plugins/converter/`): Novel format conversion between multiple layouts (MDT Layout, Public Layout). Supports regex-based rendering, delimiter export, and version switching.
- **Creator** (`plugins/creator/`): Offline worldbuilding and novel production workspace using IndexedDB. Generates EPUB/TXT/Kindle files locally without data upload.
- **MDT (Máy Đọc Truyện)** (`plugins/mdt/`): Core reading and editing engine with regex rendering, chapter detection, and modular parser architecture. Supports Version 1 (MDT Core) and Version 2 (Extended Engine).
- **Info Editor** (`plugins/info/`): Editing EPUB metadata including title, author, category, and description.
- **E-Reader** (`plugins/ereader/`): EPUB/TXT reading interface with table of contents, search, highlighting, bookmark system, and progress export/import.

## Plugin Architecture

- **Built-in plugins**: Directly loaded from the `plugins/` directory
- **Installed plugins**: ZIP archives validated and staged under `plugins/<module>/<plugin-id>/`
- **Custom plugins**: Manually placed in `plugins/custom/<plugin-id>/` with valid `META.json` or `manifest.json`

## Plugin Installation

1. Use **Add Plugin** to select a ZIP file
2. The installer validates the archive and metadata
3. Files are staged under `plugins/<module>/<plugin-id>/`
4. Each plugin is left disabled until the user enables it

## Plugin Structure

Built-in plugins follow this layout:
```
plugins/
├── custom/<plugin-id>/           # META.json, app.js, index.html
├── info/<plugin-id>.json
├── routes/<plugin-id>/route.js   # optional
├── i18n/<plugin-id>/locale/      # optional
└── override/                     # Function override bridge
```

For more details on plugin metadata, entry points, and lifecycle, see the [Plugins Documentation](./plugins/readme.md).

---

# ✨ Features

# ✨ Features

## 📖 EReader

- Read EPUB novels directly
- TXT reading support
- Table of Contents (ToC)
- SubToC support
- Search inside books
- Text Highlight
- Bookmark system
- Reading Progress Export / Import
- Book library management
- Book search & filtering
- Single-page & double-page mode
- Basic Text-to-Speech (TTS)(removed)
- Mobile Action Button support
- Theme customization
- Responsive reading interface
- Optimized EPUB rendering

---

## ✍️ MDT Editor

- Edit EPUB/TXT
- Find & Replace
- Regex Find & Replace
- Theme support
- Modern editing interface
- Layout customization
- Shortcut support
- Better rendering performance

---

## 🔄 Converter

Convert novels between multiple layouts.

Supported conversion modes:

- Version 1 (MDT Layout)
- Version 2 (Public Layout)

Converter features:

- Regex-based rendering
- Delimiter export
- Converter version switcher
- Improved parser
- Better chapter rendering
- Better EPUB compatibility

---

## 📚 EPUB Creation

Starting from **v1.1.5**, EPUB exporting has been separated into an independent module.

Features include:

- Dedicated EPUB parser
- Independent configuration
- Better maintainability
- Cleaner architecture

---

## 📝 Info Editor

Added in **v1.1.6**

Allows editing EPUB metadata such as:

- Title
- Author
- Category
- Description

---

## 🧩 Story Creator (Story Studio)

The Story Creator (`app/creator/`) is an offline worldbuilding and novel-production
workspace backed by browser-local IndexedDB. No data is uploaded;
EPUB/TXT/Kindle/`.creator` files are generated locally.

### Library & book workspace

- Dashboard: book grid, total chapters/characters stats, create book,
  import `.creator` backup
- Book form: title, genres with popular-genre shortcuts, description,
  cover upload/preview/remove
- Manage view: book header, 14 tabs, per-tab content area with fade transitions
- State persisted locally; always reopens on dashboard
- Backup/restore via `.creator` ZIP

### Content tabs

- Chapters: list, word-count stats, arcs/parts/volumes, timeline,
  outline, drag-to-reorder, chapter CRUD
- Items / Item sets, Characters, Factions, Realms, Locations:
  search, cards, drag-to-reorder, generic entity forms
- Abilities / Skill sets: grouped navigation, ability forms with stat bindings
- Definitions, Rules: cards, scope/faction links, punishment,
  establishment info
- Relations: list + interactive canvas diagram, drag nodes, draw edges,
  filter by arc/chapter, node detail panel, relation history snapshots
- Systems / Stats: overview, stats, resources, currencies,
  effects/statuses, quests/missions, combat stats; formula DSL editor
  with live calculation
- Display settings: show/hide each tab and each system sub-section
- Export: EPUB 3 (metadata + cover + chapters + Appendix), TXT,
  Kindle-optimized EPUB

### Wiki Appendix generation

- Wiki-style Appendix XHTML pages with semantic headings, infoboxes, tags,
  descriptions, lists, tables, formulas, references, relations, and optional
  change history
- Reference links resolved from stored entity IDs to entity names and
  relative XHTML paths
- Icon and portrait figures with localized alternative text
- Safe escaping of stored text and paragraph-aware description rendering
- Preserved `appendix-toc.xhtml`, custom TOC mappings, back-links,
  relative paths, and `configuration.json`

Appendix generation reads the existing IndexedDB book data without changing the
database schema. Entity creation/update timestamps are kept for storage and
application behavior but are not printed inside Appendix entity pages.

See [wiki.md](wiki.md) for the complete usage guide and workflow.

---

# 🚀 Platform Support

Supported platforms:

- Windows
- Linux
- macOS
- Android
- iOS (WebOnly)
- Web Browser

Works completely offline.

For WebOnly version, localhost mode is required.

---

# 🌐 Offline Support

- Fully Offline
- No Internet required
- LocalStorage support
- Localhost mode recommended for WebOnly version

---

# ⚙️ Version Architecture

## Version 1 (MDT Core)

- Integrated engine
- Single processing pipeline
- Regex rendering
- Reader + Editor workflow
- Tight UI integration

---

## Version 2 (Extended Engine)

- Modular architecture
- Chapter Detection System
- Splitter-based parser
- Better formatting system

Supports:

- Title
- Description
- Metadata
- Border rendering

Designed for future expansion.

---

# 🧠 MDT Rendering Engine

Novel Tools uses the custom **MDT (Máy Đọc Truyện)** rendering engine.

Current capabilities:

- Regex rendering
- Custom formatting rules
- Multiple conversion layouts
- Modular parser
- Future rule expansion

Workflow:

```
Load
 ↓
Convert
 ↓
Edit
 ↓
Export
```

---

# 🌍 Language Support

Supported UI languages:

- English
- Vietnamese
- Chinese
- Japanese
- Korean
- Russian
- Dutch
- Turkish
- Hindi

> CJK rendering continues to be improved.

---

# 📱 Mobile Features

Android version includes:

- Native interface
- EPUB Reader
- Swipe page navigation
- Mobile Action Button
- Reading Progress Sync
- Bookmark
- Highlight
- Search

---

# 💻 Desktop Features

Desktop version supports:

- Reader
- Editor
- Converter
- EPUB Creation Tool
- Info Editor
- Image Viewer

---

# 📂 File Support

Input:

- EPUB
- TXT

Output:

- EPUB
- TXT

Since **v1.0.1**, external script files have been removed.

Removed:

- .bat
- .ps1
- .sh

The application now uses a universal implementation with LocalStorage.

---

# 📖 Reading Features

Current EReader supports:

- EPUB Reader
- Search
- Highlight
- Bookmark
- ToC
- SubToC
- Progress Export
- Progress Import
- Book Library
- Book Filter
- TTS
- Single Page
- Double Page
- Theme
- Responsive Layout

---

# 🔧 Editor Features

Current MDT Editor supports:

- Theme
- Find
- Replace
- Regex Replace
- Layout
- Improved UI
- Better performance

Shortcut:

```
ALT + H
```

---

# 🔄 Converter Features

- Multiple converter versions
- Regex parser
- Chapter parser
- Delimiter support
- Better EPUB export
- Metadata support

EPUB metadata:

- Title
- Author
- Genre
- Category

---

# 🖼️ Image Support

Added in **v1.1.3**

Supports viewing images inside supported content.

---

# 📑 Library System

EReader Library includes:

- Import books
- Search books
- Filter books
- Reading history
- Reading progress

---

# 📚 EPUB Module

Starting from **v1.1.5**

EPUB creation is separated from MDT Editor.

Advantages:

- Cleaner architecture
- Easier maintenance
- Independent configuration
- Better EPUB compatibility

More information:

https://github.com/TzhouSensei/Novel-Tools/wiki/Edior-in-v1.1.5

---

# 📱 WebOnly Setup

Requirements

- Chrome
- Edge
- Firefox
- Safari
- SHTTPS / KSWEB / similar
- Termux (optional)
- Bluetooth Keyboard (optional)

Steps

1. Install SHTTPS
2. Extract Novel Tools
3. Set Root Directory
4. Enable localhost
5. Open index.html
6. Start reading

# 🤝 Contribution

Suggestions, bug reports, feature requests, and pull requests are welcome.

Novel Tools is still actively under development.

---

# 📄 License

Please refer to the LICENSE file included in this repository.

---

Developed with ❤️ by **TzhouSensei**
