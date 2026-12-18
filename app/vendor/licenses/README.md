# Third-party notices

Folio bundles open-source libraries. This folder keeps their license texts so
they ship with every copy of the app. Most files are the upstream license text
for the exact version Folio ships; `katex-fonts.txt` is a notice assembled
from the KaTeX distribution's font metadata and the SIL Open Font License.

## Direct renderer licenses

These files license libraries loaded by the reader at run time:

| File | Library | Version | License | Upstream source |
| --- | --- | --- | --- | --- |
| `marked.txt` | marked | 15.0.12 | MIT (with Markdown attribution text) | https://raw.githubusercontent.com/markedjs/marked/v15.0.12/LICENSE.md |
| `highlight-js.txt` | highlight.js | 11.11.1 | BSD-3-Clause | https://raw.githubusercontent.com/highlightjs/highlight.js/11.11.1/LICENSE |
| [dompurify.txt](dompurify.txt), [dompurify-mpl.txt](dompurify-mpl.txt) | DOMPurify | 3.4.18 | Apache-2.0 OR MPL-2.0 | [Upstream licenses](https://github.com/cure53/DOMPurify/tree/3.4.18) |
| `katex.txt` | KaTeX | 0.16.22 | MIT | https://raw.githubusercontent.com/KaTeX/KaTeX/v0.16.22/LICENSE |
| [mermaid.txt](mermaid.txt) | mermaid | 12.3.0 | MIT | [Upstream license](https://github.com/mermaid-js/mermaid/tree/mermaid%4012.3.0) |

The Mermaid 12.3.0 bundle also contains DOMPurify 3.4.17.

KaTeX code uses the MIT License. Its bundled fonts use the SIL Open Font
License 1.1. See [katex-fonts.txt](katex-fonts.txt) for the copyright notices,
reserved names, and terms.

## Embedded editor dependencies

[editor.txt](editor.txt) collects the license texts of the npm packages bundled
into `folio-editor.js` by `npm run build:editor`. The packages share a small
set of license texts, so each text appears once with the list of packages and
installed versions it covers.

The license headers inside the minified bundles are kept as shipped. Keep the
notices embedded in third-party bundles when you update them.
