# Third-party notices

ShibaTerm is licensed under GPL-3.0-or-later. A build also contains the software
below.

## Front end

Bundled into `gui/dist`. `gui/package-lock.json` has the exact versions.

| Package | Licence | Copyright |
|---|---|---|
| react | MIT | Facebook, Inc. and its affiliates. |
| react-dom | MIT | Facebook, Inc. and its affiliates. |
| scheduler | MIT | Facebook, Inc. and its affiliates. |
| zustand | MIT | 2019 Paul Henschel |
| immer | MIT | 2017 Michel Weststrate |
| @xterm/xterm | MIT | 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js); 2014-2016, SourceLair Private Company (https://www.sourcelair.com); 2012-2013, Christopher Jeffrey (https://github.com/chjj/) |
| @xterm/addon-fit | MIT | 2019, The xterm.js authors (https://github.com/xtermjs/xterm.js) |
| @xterm/addon-search | MIT | 2017, The xterm.js authors (https://github.com/xtermjs/xterm.js) |
| @xterm/addon-unicode11 | MIT | 2019, The xterm.js authors (https://github.com/xtermjs/xterm.js) |
| @xterm/addon-web-links | MIT | 2017, The xterm.js authors (https://github.com/xtermjs/xterm.js) |
| @xterm/addon-webgl | MIT | 2018, The xterm.js authors (https://github.com/xtermjs/xterm.js) |
| @dnd-kit/core | MIT | 2021, Claudéric Demers |
| @dnd-kit/sortable | MIT | 2021, Claudéric Demers |
| @dnd-kit/utilities | MIT | 2021, Claudéric Demers |
| @dnd-kit/accessibility | MIT | 2021, Claudéric Demers |
| tslib | 0BSD | Microsoft Corporation. |

Text of the MIT licence:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

Text of the 0BSD licence (tslib):

> Permission to use, copy, modify, and/or distribute this software for any
> purpose with or without fee is hereby granted.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
> REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
> AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
> INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
> LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
> OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
> PERFORMANCE OF THIS SOFTWARE.

## Programs

- **shiba runtime, standard library and packages** (`digest`, `flate`, `fonts`, `http`,
  `image`, `regex`, `sqlite`, `tls`, `toml`, `unicode_width`, `usernotify`, `vt`,
  `webview`): GPL-3.0-or-later with the shibalang runtime exception. See
  https://github.com/pafera/shibalang. They contain work translated from other
  projects. The `NOTICE` file of each package has the copyright and licence texts:

  | Package | Contains work from | Licence |
  |---|---|---|
  | standard library | Rust standard library, siphasher | MIT |
  | standard library, `regex`, `unicode_width` | Unicode data | Unicode-3.0, Unicode-DFS-2016 |
  | `digest` | siphasher | MIT |
  | `flate` | miniz_oxide, zlib | MIT, Zlib |
  | `http` | hyper-util | MIT |
  | `image` | image, png, fdeflate, gif, weezl, zune-jpeg, image-webp | MIT |
  | `regex` | regex-syntax | MIT |
  | `toml` | toml, toml_edit | MIT |
  | `unicode_width` | unicode-width | MIT |
  | `vt` | vt100, vte | MIT |
- **OpenSSL 3**: Apache-2.0, https://openssl-library.org. Release builds link it
  statically.
- **SQLite**: public domain. The copy that comes with macOS is used.

## Data

- The model prices in `gui/shared/model-prices.json` come from the public price pages
  of the vendors.
- Claude, Codex, GitHub Copilot, OpenCode and pi are names of their owners' products.
  ShibaTerm is not affiliated with them.
