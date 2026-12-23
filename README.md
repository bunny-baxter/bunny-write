# Bunny Write

<img src="icons/128x128@2x.png" width="128" alt="The Bunny Write icon: a rabbit writing in a notebook">

A personal markdown note-taking app for macOS. It has a sidebar of documents
and journals, and an editor that styles markdown as you type while keeping
most of the control characters visible but dimmed.

Notes are plain `.md` files in a folder you choose. The app is built with
[Tauri 2](https://tauri.app) and [CodeMirror 6](https://codemirror.net).

## Before you use it

I made this for myself, and it's vibecoded: Claude wrote the code. There's no
support and no promise that anything stays the same.

**Back up your notes before pointing it at an existing folder.** It saves
automatically, adds a frontmatter block to the top of files you edit, and
renames a file when you change its title.

## Building

You need Rust 1.91 or newer, Node 22.13 or newer, and Xcode's command line
tools (`xcode-select --install`). Only macOS is set up for now.

```sh
npm install
npx tauri dev      # run it
npx tauri build    # make target/release/bundle/macos/Bunny Write.app
tools/install.sh   # build it, install it in /Applications, and open it
```

To run the tests:

```sh
cargo test --lib
npm test
```

## Finding your way around

- [`AGENTS.md`](AGENTS.md) covers the code layout, how it fits together, and
  the gotchas. It's written for coding agents but works for people too.
- [`SPEC_V1.md`](SPEC_V1.md) to [`SPEC_V4.md`](SPEC_V4.md) say what the app
  should do. Each one adds to the ones before it.

## License

[0BSD](LICENSE). Do whatever you like with it, no attribution needed.
