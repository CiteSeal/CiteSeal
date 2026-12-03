# Documents saved with a password to open

Real files that Word, Excel and LibreOffice saved with a password to open, for `tests/offcrypto.test.ts`. They are
copied unchanged from the test data of two open-source readers, and they hold nothing but placeholder text.

| File | What it records as its maker | How it is encrypted | Password |
|---|---|---|---|
| `standard.docx` | LibreOffice 6.0 | Standard encryption: AES-128 with SHA-1 | `Password1234_` |
| `agile.xlsx` | Microsoft Excel 16.0 | Agile encryption: AES-256 with SHA-512 | `Password1234_` |
| `agile-sha1.xlsx` | Microsoft Excel 16.0 | Agile encryption with SHA-1 | `Password1234_` |
| `rc4-cryptoapi.doc` | Microsoft Office Word | RC4 through the CryptoAPI | `password` |
| `rc4-cryptoapi.xls` | Microsoft Excel | RC4 through the CryptoAPI | `Password1234_` |
| `rc4-binary.doc` | Microsoft Office Word | RC4, the first way Office encrypted whole documents | `tika` |
| `xor.xls` | (not recorded) | XOR obfuscation, "weak encryption" | `abc` |

Each one's SHA-256:

```
b804cba40c27ea88f2ea994b6b7d75145661532f9356e7246d2499f63d58abfe  rc4-cryptoapi.xls
c61c8714ae9cb77251235606cbfc84e5d289c7ce6bef940da57dd2518f3c90fa  xor.xls
d265dcf02f7d552486229b8c67a627ef3752fe6802b02fd2d2d485fcfbbac5de  standard.docx
f2d0dc59ad7ec2356695ad5dc550057052a4017d5f1eb46e887297f5089896fb  rc4-cryptoapi.doc
9231e724bb17a2e5f74815728d90b06e15684cf5fb2443a6fa24deebd33be952  rc4-binary.doc
3f792e3902a615bf0e91771f3f3016b80d59098b8e492efcdc0752748e15b997  agile.xlsx
4d6437ede946382c471b681c7721e2874de569f829238c5a6b25321b172f104b  agile-sha1.xlsx
```

One method has no real file here: a Word 97–2003 document saved with XOR obfuscation. It is covered only by a test
that obfuscates a document's streams by the same rules the reader undoes them by, so a Word document saved that way
has not been read here against a real one.

## Where they come from

`standard.docx`, `agile.xlsx`, `agile-sha1.xlsx` and `rc4-cryptoapi.xls` are the `ecma376standard_password.docx`,
`example_password.xlsx`, `ecma376agile_sha1_password.xlsx` and `rc4cryptoapi_password.xls` in the `tests/inputs`
folder of [msoffcrypto-tool](https://github.com/nolze/msoffcrypto-tool), which is distributed under the MIT
License:

```
MIT License

Copyright (c) 2015 nolze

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

`rc4-cryptoapi.doc`, `rc4-binary.doc` and `xor.xls` are the `password_password_cryptoapi.doc`,
`password_tika_binaryrc4.doc` and `xor-encryption-abc.xls` in the `test-data` folder of
[Apache POI](https://github.com/apache/poi/tree/trunk/test-data), which is distributed under the Apache License,
Version 2.0 (<http://www.apache.org/licenses/LICENSE-2.0>).
