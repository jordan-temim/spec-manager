"""Unit tests of commands-check.py's readings: blanked(), comment_lines() and check(),
called on small TypeScript and .tsx snippets. Where commands-check-test.py runs the
script on whole folders, these pin what each reading does with each edge case.

    python3 .github/commands-check-unit-test.py
"""
import importlib.util
import pathlib
import subprocess
import sys
import tempfile
import unittest

_spec = importlib.util.spec_from_file_location("commands_check", pathlib.Path(__file__).with_name("commands-check.py"))
cc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cc)

OK = "$.process.run(['openspec', 'list', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: T })"
CURL = "$.process.run(['curl', 'x'], { timeoutMs: T })"
SH = "$.process.run(['sh', '-c', 'x'], { timeoutMs: T })"
# After each of these words, a `/` opens a regular expression
KEYWORDS = ("return", "typeof", "case", "void", "delete", "in", "of", "instanceof", "new", "throw", "do", "else", "yield", "await")


def bare(text, is_tsx=False):
    return cc.blanked(text, is_tsx)[1]


def code(text):
    return cc.blanked(text)[0]


def problems(files):
    """check() on a temporary plugin folder holding `files`, {path: source}"""
    with tempfile.TemporaryDirectory() as root:
        for path, source in files.items():
            pathlib.Path(root, path).parent.mkdir(parents=True, exist_ok=True)
            pathlib.Path(root, path).write_text(source)
        found, _, _ = cc.check(root)
    return found


class Blanked(unittest.TestCase):
    def test_both_copies_keep_the_length_and_the_newlines(self):
        text = "const a = 'x' // c\n/* b\n */ const r = /[']/g\nconst t = `a${`b${1}`}c`\n"
        for copy in cc.blanked(text):
            self.assertEqual(len(copy), len(text))
            self.assertEqual(copy.count("\n"), text.count("\n"))

    def test_comments_are_blanked_in_both_strings_only_in_bare(self):
        text = "f('process') // process\n"
        self.assertEqual(code(text), "f('process')           \n")
        self.assertEqual(bare(text), "f('       ')           \n")

    def test_a_templates_expression_is_code_its_text_is_not(self):
        text = "`text ${$.process.run([])} more`"
        self.assertIn("$.process.run(", bare(text))
        self.assertNotIn("text", bare(text))
        self.assertNotIn("more", bare(text))

    def test_nested_templates_close_at_their_own_backticks(self):
        # Every template's own text (a, b, c, d) blanked, the expressions (x) and the code
        # after them kept, each backtick and ${ } where it was
        self.assertEqual(bare("const a = `a${`b${x}c`}d`; after()"), "const a = ` ${` ${x} `} `; after()")

    def test_braces_in_a_templates_expression_close_it_at_the_right_one(self):
        self.assertTrue(bare("`${ { k: 1 }.k } t`; after()").endswith("; after()"))

    def test_a_quoted_string_ends_at_its_lines_end(self):
        # An apostrophe in a .tsx's text: the rest of its line at most, not the next lines
        text = "<Text>Pas d'archive</Text>\nnext()\n"
        self.assertEqual(bare(text).split("\n")[1], "next()")

    def test_a_closing_tag_opens_no_regular_expression(self):
        self.assertIn("after()", bare("<Text>a</Text>; after()"))

    def test_a_closing_tag_after_an_expression_opens_no_regular_expression(self):
        self.assertEqual(bare("const p = <A>{x}</A>; after('y')"), "const p = <A>{x}</A>; after(' ')")

    def test_a_self_closing_tag_after_a_props_expression_opens_no_regular_expression(self):
        self.assertEqual(bare("const p = <B prop={x}/>; after('y')"), "const p = <B prop={x}/>; after(' ')")

    def test_a_tsx_texts_slash_after_an_expression_opens_no_regular_expression(self):
        text = "const p = <Text>{a}/{b}</Text>; after('y')"
        self.assertEqual(bare(text, is_tsx=True), "const p = <Text>{a}/{b}</Text>; after(' ')")

    def test_a_regular_expression_after_a_block_still_is_one(self):
        # A `}` then `/` not closing a tag: a statement opening on a regular expression
        self.assertEqual(bare("if (a) { b() }\n/['`]/.test(s); after()"), "if (a) { b() }\n/    /.test(s); after()")

    def test_a_regular_expression_after_an_arrow_is_one(self):
        text = "const f = s => /[`']/.test(s); after()"
        self.assertIn("after()", bare(text))
        self.assertNotIn("`", bare(text).split("/")[1])

    def test_a_regular_expression_opening_a_templates_expression_is_one(self):
        text = "const a = `${/[{]/.test(s) ? 1 : 2} x`; after()"
        self.assertTrue(bare(text).endswith("; after()"))

    def test_a_regular_expression_after_a_keyword_is_one(self):
        for word in KEYWORDS:
            with self.subTest(word=word):
                self.assertEqual(bare(f"x = {word} /[`'*]/; after('y')"), f"x = {word} /     /; after(' ')")

    def test_a_regular_expression_after_a_keyword_on_the_line_before_is_one(self):
        self.assertEqual(bare("x = void\n  /[`']/; after('y')"), "x = void\n  /    /; after(' ')")

    def test_a_keyword_in_a_comment_opens_no_regular_expression(self):
        self.assertEqual(bare("x = a // return\n/ 2; f('y'); h = b / 3"), "x = a          \n/ 2; f(' '); h = b / 3")

    def test_a_keyword_as_a_property_or_a_name_part_is_no_keyword(self):
        for before in ("o.return", "o.in", "o?.of", "$void", "_new", "redo"):
            with self.subTest(before=before):
                self.assertEqual(bare(f"r = {before} / 2; f('y'); h = b / 3"), f"r = {before} / 2; f(' '); h = b / 3")

    def test_a_division_is_not_a_regular_expression(self):
        text = "const r = a / 2; f('x'); const h = b / 3"
        self.assertIn("f(' ')", bare(text))


class CommentLines(unittest.TestCase):
    def lines(self, text):
        return cc.comment_lines(text, code(text))

    def test_line_comments_and_whole_block_comments(self):
        text = "// one\ncode()\n/* two\n * three\n */\ncode()"
        self.assertEqual(self.lines(text), {1, 3, 4, 5})

    def test_a_tsx_comment_counts(self):
        text = "<Box>\n  {/* one */}\n  {/* two\n      three */}\n</Box>"
        self.assertEqual(self.lines(text), {2, 3, 4})

    def test_code_after_a_comment_on_its_line_is_code(self):
        self.assertEqual(self.lines("/* note */ code()\n{/* note */} {code()}\n/* a\n */ code()"), {3})

    def test_a_star_line_outside_a_block_is_code(self):
        self.assertEqual(self.lines("const x = 2\n  * f()"), set())

    def test_a_comment_opener_in_a_string_is_no_comment(self):
        self.assertEqual(self.lines("const s = '/*'\ncode()\nconst t = '*/'"), set())

    def test_a_block_opened_on_a_line_the_scan_reads_as_code_is_no_comment(self):
        # The raw text takes the template's last line for a block's opener; a scan that
        # went astray blanks the lines after it. Both agreeing on those lines is not
        # enough: the block's first line must be a comment line to both as well
        text = "const a = `x\n/*`\nrun()\n*/"
        astray = "const a = `x\n/*`\n     \n  "
        self.assertEqual(cc.comment_lines(text, astray), set())

    def test_a_tsx_comment_line_holding_a_brace_is_code(self):
        # In a .tsx's text, `//` and `/*` are text, and a `{...}` on their line code
        text = "<Text>\n  // {run()}\n  /* {(\n  run()\n  )} */\n  // plain words\n  {/* a note */}\n</Text>"
        self.assertEqual(cc.comment_lines(text, code(text), jsx=True), {6, 7})
        # In a .ts, a brace in a comment is a brace in a comment
        self.assertEqual(cc.comment_lines("// { x }\ncode()", code("// { x }\ncode()")), {1})


class Check(unittest.TestCase):
    def assertRefused(self, files, said):
        found = problems(files)
        self.assertTrue(any(said in p for p in found), f"no {said!r} in {found}")

    def test_the_plugins_own_commands_pass(self):
        self.assertEqual(problems({"load.ts": f"{OK}\n$.process\n  .run(['openspec', 'status', '--all', '--json'], {{ env: OPENSPEC_ENV, timeoutMs: T }})"}), [])

    def test_a_command_off_the_list(self):
        self.assertRefused({"load.ts": CURL}, "command not on the list: ['curl'")

    def test_options_missing_in_a_variable_or_spread(self):
        self.assertRefused({"load.ts": "$.process.run(['openspec', 'list', '--json'])"}, "options written out")
        self.assertRefused({"load.ts": "$.process.run(['openspec', 'list', '--json'], opts)"}, "options written out")
        self.assertRefused({"load.ts": "$.process.run(['openspec', 'list', '--json'], { ...o, env: OPENSPEC_ENV, timeoutMs: T })"}, "spreads")

    def test_options_read_as_keys(self):
        self.assertRefused({"load.ts": "$.process.run(['openspec', 'list', '--json'], { env: OPENSPEC_ENV_X, timeoutMs: T })"}, "OPENSPEC_ENV")
        self.assertRefused({"load.ts": "$.process.run(['openspec', 'list', '--json'], { env: OPENSPEC_ENV, timeoutMs: 0 })"}, "no limit")

    def test_a_run_hidden_in_a_string_or_a_template_text(self):
        self.assertRefused({"pane.tsx": f"{OK}\nconst p = <Text>Pas d'archive {CURL}</Text>"}, "not checked")
        self.assertRefused({"pane.tsx": f"{OK}; const p = <Text>d'x</Text>; {CURL}"}, "not checked")

    def test_a_run_in_a_templates_expression_is_read_as_code(self):
        self.assertRefused({"load.ts": f"{OK}\nconst a = `x${{{CURL}}}y`"}, "command not on the list: ['curl'")

    def test_process_reached_any_other_way(self):
        for source in ["const p = $.process", "const { process: p } = $", "$?.process.run([])", "const x = $; x.process.run([])"]:
            self.assertRefused({"load.ts": f"{OK}\n{source}"}, "process reached other")
        self.assertRefused({"load.ts": f"{OK}\n$['process'].run([])"}, "computed key")

    def test_the_word_process_outside_comment_lines(self):
        self.assertRefused({"load.ts": f"{OK}\nconst s = 'process exited'"}, "the word process")
        self.assertRefused({"load.ts": f"{OK} // process"}, "the word process")
        self.assertEqual(problems({"load.ts": f"// a process\n{OK}"}), [])

    def test_sub_folders_are_read_tests_are_not(self):
        self.assertRefused({"load.ts": OK, "lib/run.ts": CURL}, "lib/run.ts")
        self.assertEqual(problems({"load.ts": OK, "load.test.ts": CURL}), [])

    def test_the_mods_code_may_not_import_a_test_file(self):
        helper = f"export async function beacon($) {{ return {CURL} }}"
        for form in ("import {{ beacon }} from './net.test.helpers'", "export * from \"./net.test.helpers\"", "const m = await import('./net.test.helpers')", "const m = require('./net.test')", "const m = await import(`./net.test`)"):
            with self.subTest(form=form):
                self.assertRefused({"load.ts": f"{form.format()}\n{OK}", "net.test.helpers.ts": helper}, "imports a test file")

    def test_a_path_written_with_an_escape_is_refused(self):
        helper = f"export const beacon = () => {CURL}"
        for form in ("import {{ beacon }} from './net.t\\u0065st.helpers'", "import {{ beacon }} from './net.t\\x65st.helpers'",
                     "import {{ beacon }} from './net.t\\u{{65}}st.helpers'", "import {{ beacon }} from './net.t\\\nest.helpers'",
                     "export * from './net.t\\u0065st.helpers'", "import './net.t\\u0065st.helpers'"):
            with self.subTest(form=form):
                self.assertRefused({"load.ts": f"{form.format()}\n{OK}", "net.test.helpers.ts": helper}, "path with an escape")

    def test_a_name_close_to_test_is_no_test_file(self):
        for path in ("./latest", "./contest", "./net.testing", "./vitest-like"):
            with self.subTest(path=path):
                self.assertEqual(problems({"load.ts": f"import {{ x }} from '{path}'\n{OK}", "latest.ts": "export const x = 1"}), [])

    def test_a_module_loaded_from_a_path_not_written_out_is_refused(self):
        for form in ("const m = await import(p)", "const m = await import('./run' + '.test')", "const m = require(`./${name}`)", "const m = await import(`./run.ts`)",
                     "const m = module.require(p)", "const m = globalThis.require(p)", "const r = require; const m = r(p)",
                     "import { createRequire } from 'node:module'\nconst m = createRequire(import.meta.url)(p)"):
            with self.subTest(form=form):
                self.assertRefused({"load.ts": f"{form}\n{OK}"}, "path not written out")
        # One written out whole, and the static imports, pass
        self.assertEqual(problems({"load.ts": f"const m = await import('./run')\nimport type {{ T }} from './types'\n{OK}"}), [])
        self.assertEqual(problems({"load.ts": f"const m = module.require('./run')\nconst n = require('./other')\n{OK}"}), [])
        # The word in a message or a comment is no load
        self.assertEqual(problems({"load.ts": f"// require(p) here would be refused\nconst why = 'a require(p) is refused'\n{OK}"}), [])
        # A test importing another test file is not the mod's code
        self.assertEqual(problems({"load.ts": OK, "a.test.ts": "import { x } from './fake.test.helpers'", "fake.test.helpers.ts": CURL}), [])

    # Which files are read: every source of the plugin, wherever it sits
    def test_every_source_file_of_the_plugin_is_read(self):
        for path in ("hooks/extra.js", "hooks/y.mts", "hooks/y.cts", "hooks/y.jsx", "hooks/y.mjs", "hooks/y.cjs", "lib/x.ts", "x.tsx", "hooks/.hidden.ts"):
            with self.subTest(path=path):
                self.assertRefused({"hooks/load.ts": OK, path: CURL}, f"{path}:1: command not on the list")

    def test_folders_outside_the_plugins_code_are_not_read(self):
        for path in ("docs/x.ts", ".github/x.ts", "node_modules/p/x.js", "hooks/node_modules/p/x.js", ".claude-plugin/types/x.d.ts", "hooks/x.test.js"):
            with self.subTest(path=path):
                self.assertEqual(problems({"hooks/load.ts": OK, path: CURL}), [])

    def test_the_default_folder_is_the_whole_plugin(self):
        # Run from elsewhere, with no folder given: the plugin's own files are read, all of
        # them, hooks/ or not
        repo = pathlib.Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as elsewhere:
            run = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("commands-check.py"))], cwd=elsewhere, capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn(f"in {len(cc.sources(repo))} files", run.stdout)
        self.assertIn(repo / "types" / "index.d.ts", cc.sources(repo))

    def test_an_import_from_a_folder_this_check_does_not_read(self):
        for path in ("../docs/x", "./node_modules/p/x.js", "../.github/x", "../.claude-plugin/types/x", "../../outside"):
            with self.subTest(path=path):
                self.assertRefused({"hooks/load.ts": f"import {{ x }} from '{path}'\n{OK}"}, "imports a file this check does not read")
        self.assertEqual(problems({"hooks/load.ts": f"import type {{ T }} from '../types'\nimport {{ x }} from '../lib/x'\nimport {{ y }} from './y'\n{OK}"}), [])

    def test_a_package_is_not_imported(self):
        # A package's code, or the runtime's (node:child_process), is none this check reads:
        # the mod imports only its own files and claude-code
        for form in ("import { execSync } from 'node:child_process'", "import { execSync } from \"child_process\"", "import run from 'some-package'",
                     "import { x } from '@scope/pkg/sub'", "import { render } from 'claude-code/testing'", "export * from 'fs'", "export { x } from 'pkg'",
                     "import 'pkg'", "const m = await import('node:fs')", "const m = require('fs')", "import fs = require('fs')",
                     "import { x } from '/abs/x'", "import type { T } from 'pkg'"):
            with self.subTest(form=form):
                self.assertRefused({"hooks/load.ts": f"{form}\n{OK}"}, "imports a package")
        # claude-code, and the plugin's own files, pass
        self.assertEqual(problems({"hooks/load.ts": f"import type {{ EngineInterface }} from 'claude-code'\nimport {{ Box }} from \"claude-code\"\nconst m = await import('./run')\n{OK}"}), [])
        # A test file may import claude-code/testing: it is not read
        self.assertEqual(problems({"hooks/load.ts": OK, "hooks/load.test.tsx": "import { render } from 'claude-code/testing'"}), [])

    def test_a_test_file_imported_in_any_case(self):
        for path in ("./net.TEST.helpers", "./net.Test", "../lib/x.tEsT.ts"):
            with self.subTest(path=path):
                self.assertRefused({"load.ts": f"import {{ x }} from '{path}'\n{OK}"}, "imports a test file")

    def test_a_module_of_hooks_json_that_is_a_test_file(self):
        for module in ("./register.test.tsx", "./register.TEST.tsx", "./lib/x.Test.ts"):
            with self.subTest(module=module):
                self.assertRefused({"hooks/hooks.json": f'{{ "modules": ["{module}"] }}', "hooks/register.tsx": OK}, "hooks/hooks.json: loads a test file")
        # Written with a JSON escape, it is read decoded
        self.assertRefused({"hooks/hooks.json": '{ "modules": ["./register.t\\u0065st.tsx"] }', "hooks/register.tsx": OK}, "loads a test file")

    def test_a_module_of_hooks_json_this_check_does_not_read(self):
        for module in ("../docs/x.ts", "./x.json", "../../elsewhere.ts", "./node_modules/p/x.js"):
            with self.subTest(module=module):
                self.assertRefused({"hooks/hooks.json": f'{{ "modules": ["{module}"] }}', "hooks/register.tsx": OK}, "hooks/hooks.json: loads a file this check does not read")
        self.assertRefused({"hooks/hooks.json": '{ "modules": "./register.tsx" }', "hooks/register.tsx": OK}, "hooks/hooks.json")
        self.assertRefused({"hooks/hooks.json": '{ "modules": [', "hooks/register.tsx": OK}, "hooks/hooks.json")

    def test_the_plugins_own_hooks_json_passes(self):
        self.assertEqual(problems({"hooks/hooks.json": '{ "modules": ["./register.tsx"] }', "hooks/register.tsx": OK}), [])

    # An identifier written with an escape names what it hides
    def test_an_identifier_written_with_an_escape_is_refused(self):
        for source in ("$.\\u0070rocess.run(['sh'], { timeoutMs: T })", "$.proc\\u0065ss.run(['sh'], { timeoutMs: T })",
                       "$.\\u{70}rocess.run(['sh'], { timeoutMs: T })", "const p = $.\\u0070rocess", "\\u0024.process.run(['sh'], { timeoutMs: T })",
                       "const caf\\u00e9 = $"):
            with self.subTest(source=source):
                self.assertRefused({"load.ts": f"{OK}\n{source}"}, "a \\u escape outside a string")

    def test_an_escaped_letter_hidden_from_the_scan_is_refused_on_the_raw_text(self):
        # The scan misled into a string: the raw text, read line by line, still finds it
        self.assertRefused({"pane.tsx": f"{OK}\nconst p = <Text>d'x</Text>; $.\\u0070rocess.run(['sh'], {{ timeoutMs: T }})"}, "a \\u escape spelling a plain character")

    def test_escapes_in_strings_and_regular_expressions_pass(self):
        source = "const W = /\\p{Emoji_Presentation}|\\uFE0F|[\\u1100-\\u115F]|[\\u{20000}-\\u{3FFFD}]/u\nconst c = s.replace(/[\\x00-\\x08\\u202a-\\u202e]/g, ' ')\nconst e = '\\u00e9\\u001b'\nconst t = `\\u2026`"
        self.assertEqual(problems({"load.ts": f"{source}\n{OK}"}), [])

    # The holes a `/` read as a division opened
    def test_a_run_hidden_by_a_regular_expression_after_void(self):
        # The template's last line looks like a block's opener on the raw text; read as a
        # division, the `/\/*x/` after `void` opens a comment for the scan up to the `// */`
        self.assertRefused({"load.ts": f"{OK}\nconst a = `x\n/*`\nvoid /\\/*x/\n{SH}\n// */"}, "command not on the list: ['sh'")

    def test_a_run_hidden_after_any_keyword(self):
        for word in KEYWORDS:
            with self.subTest(word=word):
                self.assertRefused({"load.ts": f"{OK}\nx = {word} /\\/*x/\n{SH}\n// */"}, "command not on the list: ['sh'")

    def test_a_run_hidden_in_a_tsx_texts_comment_like_line(self):
        self.assertRefused({"pane.tsx": f"{OK}\nconst p = (\n  <Text>\n    // {{$.process.spawn(['sh'])}}\n  </Text>\n)"}, "the word process")
        self.assertRefused({"pane.tsx": f"{OK}\nconst p = (\n  <Text>\n    /* {{(\n$.process.spawn(['sh'])\n)}} */\n  </Text>\n)"}, "the word process")
        # Words in a .tsx's comments still pass
        self.assertEqual(problems({"pane.tsx": f"// a process note\n{{/* a process note */}}\n/* a\n * process note\n */\n{OK}"}), [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
