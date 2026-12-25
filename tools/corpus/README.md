# Corpus

Real documents from public repositories and research collections, on server1 in `~/tenoffice/corpus/<source>/`, with what each one is
in `~/tenoffice/corpus/index.json`. They are untrusted: only parse them.

```
./dev node tools/corpus/fetch.ts                    # fetch every source of sources.json; what is done is skipped
./dev node tools/corpus/fetch.ts poi libreoffice    # only these
./dev node tools/corpus/index.ts                    # write index.json again, after fetching
./dev node --test tools/corpus/corpus.test.ts       # tests of these tools (Node's own runner)
```

A long fetch should not hang on the connection:

```
ssh server1 systemd-run --user --unit=tenoffice-fetch --collect --setenv=PATH=/usr/local/bin:/usr/bin:/bin \
  -p StandardOutput=append:/home/tw/tenoffice/logs/fetch.log -p StandardError=append:/home/tw/tenoffice/logs/fetch.log \
  node /home/tw/tenoffice/repo/tools/corpus/fetch.ts
ssh server1 tail -f tenoffice/logs/fetch.log
```

- `sources.json`: every source with its URL, commit, globs, license, and what it says about its own files (corrupt, encrypted,
  passwords). To add one, add a line and run both commands. The fields are documented on `Source` in `source.ts`.
- `source.ts`: fetches a git repository (only the matching files of one commit), archives, single files, a Debian package or a local
  directory. The fonts and specifications of `tools/reference` come through it too.
- `sniff.ts`: what a file is, from its content. It shares no code with the library, so that the library can be checked against it.
- `index.ts`: writes the index. `readIndex()` reads it.

Downloads and git directories are kept in `~/tenoffice/cache`; deleting them only costs time.

## index.json

`documents[]`, each different file once (`CorpusDocument` in `index.ts`):

| Field | |
|---|---|
| `path` | below `~/tenoffice/corpus` |
| `sha256`, `size` | the hash is also the name of its reference rendering |
| `format` | by content, whatever the name says: `docx` `docm` `dotx` `dotm` `doc` `dot` `rtf` `odt` `ott` `fodt` `xml-word2003` `flat-docx`, `xlsx` `xlsm` `xltx` `xltm` `xlsb` `xlam` `xls` `xlt` `ods` `ots` `fods` `csv` `tsv` `slk` `dif` `xml-excel2003`, `pptx` `pptm` `potx` `potm` `ppsx` `ppsm` `ppt` `pot` `pps` `odp` `otp` `fodp` |
| `app` | `word`, `sheets`, `slides` |
| `source`, `license` | the license of the repository; files gathered from the web have their own |
| `flags` | `encrypted`, `macro`, `strict` (ISO 29500 strict), `legacy` (before Office 97), `corrupt` (damaged, mostly on purpose), `expected-fail` (its own project expects it not to load) |
| `password` | opens it, where known |
| `copies` | the same bytes elsewhere |

`unrecognized[]` has files with an office extension and something else inside: text, broken signatures, and LibreOffice's
`CVE-*` samples, which its repository keeps scrambled so that virus scanners leave them alone. `counts` sums everything up.

```
ssh server1 "jq .counts tenoffice/corpus/index.json"
ssh server1 "jq -r '.documents[] | select(.format == \"doc\" and (.flags | index(\"legacy\"))) | .path' tenoffice/corpus/index.json"
```
