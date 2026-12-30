# Third-party notices

## DeepSeek Harness (dsh) — MIT License

The following theme token / base stylesheet files are copied from
[`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness):

- `src/styles/dsh/design-platform.css`
- `src/styles/dsh/base.css`
- `src/styles/dsh/scrollbar.css`
- `src/styles/dsh/corner-shape.css`
- `src/styles/dsh/focus.css`

The rest of this directory (application code, layout, ccweb-aligned theme in
`src/styles/app.css`, `public/hero-paw.svg`) is original work.

```
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime dependencies

See `package-lock.json` for the exact versions. Direct dependencies:

| Package | License |
| --- | --- |
| `react`, `react-dom` | MIT |
| `marked` | MIT |
| `dompurify` | Apache-2.0 OR MPL-2.0 |
| `highlight.js` | BSD-3-Clause |
| `@xterm/xterm`, `@xterm/addon-fit` | MIT |

QwenPaw itself is Apache-2.0 and is consumed only through its public HTTP API
and the documented `QWENPAW_CONSOLE_STATIC_DIR` console hosting mechanism.
